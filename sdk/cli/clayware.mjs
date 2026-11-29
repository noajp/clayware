#!/usr/bin/env node
// clayware — the Clayware REST API (clayware-api) from a terminal.
//
// No dependencies, Node 18+. Every command is one route of the API, read from
// routes.json beside this file; routes.json is built from the API's own route
// table (supabase/functions/clayware-api/routes.ts) and a test keeps the two
// equal, so the CLI offers exactly what the API and MCP offer, nothing more.
// It never asks for input: stdin is read only when a value is given as `-`.
// Usage: docs/cli.md.

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLIENT_NAME = 'clayware-cli';

/** Exit codes (docs/cli.md). */
export const EXIT = Object.freeze({
  ok: 0,
  failure: 1, // network, server error, anything unexpected
  usage: 2, // the command or its input is wrong (locally, or 400 / 405 / 422 invalid_request)
  auth: 3, // no token, or the token was refused (401)
  refused: 4, // Clayware refused it: no permission (403) or the board rejected it (422 rejected)
  notFound: 5, // 404 (also what something outside your boundary looks like)
});

export function loadManifest() {
  return JSON.parse(readFileSync(new URL('./routes.json', import.meta.url), 'utf8'));
}

class UsageError extends Error {}

/** Pure. "listSustainments" → "list-sustainments". */
export function commandName(tool) {
  return tool.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Pure. "dueDate" / "due_date" → "due-date", the flag a field is given with. */
export function flagName(field) {
  return field.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/_/g, '-').toLowerCase();
}

/** Pure. The route for a command name (or the tool's own name). */
export function findRoute(manifest, name) {
  return manifest.routes.find((r) => commandName(r.tool) === name || r.tool === name) ?? null;
}

const GLOBAL_FLAGS = new Set(['api', 'token', 'dry-run', 'json', 'help', 'profile']);

/** Pure. KEY=value lines of an env file (an `export ` before the key and quotes around the value dropped). */
export function parseEnvText(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    // A quoted value ends at its closing quote; an unquoted one at " #".
    const q = m[2].match(/^(["'])(.*?)\1(?:\s+#.*)?$/);
    out[m[1]] = q ? q[2] : m[2].replace(/\s+#.*$/, '');
  }
  return out;
}

/**
 * The profiles of the vessel loop (vessel/README.md), each bound to one Space.
 * `sim`: the simulations build a company's apps as an FDE, with the vessel's
 * own commands (area sustainment) alone, in the simulation Space. `dev`: the
 * loop's roles keep their work on the board (Elements, Notes, Portfolios) in
 * the dev Space, and never touch a company's apps from there.
 */
export const PROFILES = {
  sim: { api: ['CLAYWARE_SIM_API'], token: ['CLAYWARE_SIM_TOKEN'], space: 'CLAYWARE_SIM_SPACE_ID', areas: ['sustainment'] },
  dev: { api: ['CLAYWARE_DEV_API', 'CLAYWARE_SIM_API'], token: ['CLAYWARE_DEV_TOKEN', 'CLAYWARE_SIM_TOKEN'], space: 'CLAYWARE_DEV_SPACE_ID', exceptAreas: ['sustainment'] },
};

/**
 * Pure. A profile's API, token and Space, from the environment, else from
 * the repository's web/.env.local, so a session that may only run `node …`
 * needs no shell to set them. The first name that has a value wins.
 */
export function profileSettings(name, env, envFileText) {
  const p = PROFILES[name];
  const file = parseEnvText(envFileText);
  const pick = (k) => env[k] || file[k] || null;
  const first = (ks) => ks.map(pick).find(Boolean) ?? null;
  return { api: first(p.api), token: first(p.token), spaceId: pick(p.space), names: { api: p.api[0], token: p.token[0], space: p.space } };
}

/** Pure. Whether a profile runs a command of this area. */
export function profileAllows(name, area) {
  const p = PROFILES[name];
  if (p.areas && !p.areas.includes(area)) return false;
  if (p.exceptAreas && p.exceptAreas.includes(area)) return false;
  return true;
}

/** Pure. `--profile <name>` (or `--profile=<name>`) written before the
 *  command moves after it, so `clayware --profile dev claim-element X` and
 *  `clayware claim-element X --profile dev` are the same line. */
export function leadingProfileLast(argv) {
  const a = [...argv];
  const moved = [];
  while (a.length && (a[0] === '--profile' || a[0].startsWith('--profile='))) {
    const takesNext = a[0] === '--profile' && a.length > 1 && !a[1].startsWith('--');
    moved.push(...a.splice(0, takesNext ? 2 : 1));
  }
  return moved.length && a.length ? [a[0], ...a.slice(1), ...moved] : argv;
}

/** Pure. The sim profile's settings (kept for callers of the first version). */
export function simProfile(env, envFileText) {
  const { api, token, spaceId } = profileSettings('sim', env, envFileText);
  return { api, token, spaceId };
}

/**
 * Pure. argv (after the command name) → positional values and flags in the
 * order given: `--a b`, `--a=b`. A flag `isBare` names (a boolean field,
 * `--no-…`, `--dry-run`, `--help`) takes no following word: `--a` alone is
 * true, `--a=false` is false.
 */
export function splitArgs(argv, isBare = () => false) {
  const positional = [];
  const flags = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!word.startsWith('--')) {
      positional.push(word);
      continue;
    }
    const body = word.slice(2);
    const eq = body.indexOf('=');
    if (eq >= 0) {
      flags.push({ name: body.slice(0, eq), value: body.slice(eq + 1) });
    } else if (!isBare(body) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags.push({ name: body, value: argv[++i] });
    } else {
      flags.push({ name: body, value: null });
    }
  }
  return { positional, flags };
}

const BARE_GLOBALS = ['dry-run', 'help'];

/** Pure. Which flags of a route take no following word. */
export function bareFlags(route) {
  const bare = new Set(BARE_GLOBALS);
  for (const [field, prop] of Object.entries(route?.params ?? {})) {
    if (prop.type !== 'boolean') continue;
    bare.add(field);
    bare.add(flagName(field));
    bare.add(`no-${flagName(field)}`);
  }
  return (name) => bare.has(name);
}

/**
 * A value that names a file: `@path` is the file's text, `@-` is stdin,
 * `@@…` is the literal text starting with one `@`.
 */
function resolveText(raw, io) {
  if (raw.startsWith('@@')) return raw.slice(1);
  if (raw === '@-') return io.readStdin();
  if (raw.startsWith('@')) return io.readFile(raw.slice(1));
  return raw;
}

function parseJson(text, what) {
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`${what} is not valid JSON`);
  }
}

/**
 * One flag's value typed by the field's schema. `append` is true for an
 * array given one item at a time (`--tag a --tag b`), not as a JSON array.
 */
function typedValue(field, prop, raw, io) {
  const flag = `--${flagName(field)}`;
  const type = prop?.type;
  if (type === 'boolean') {
    if (raw === null || raw === 'true') return { value: true };
    if (raw === 'false') return { value: false };
    throw new UsageError(`${flag} must be true or false`);
  }
  if (raw === null) throw new UsageError(`${flag} needs a value`);
  if (raw === 'null') return { value: null };
  if (type === 'number') {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) throw new UsageError(`${flag} must be a number`);
    return { value: n };
  }
  const text = resolveText(raw, io);
  if (type === 'object') return { value: parseJson(text, flag) };
  if (type === 'array') {
    if (text.trimStart().startsWith('[')) return { value: parseJson(text, flag) };
    const item = prop.items?.type;
    if (item === 'object') return { value: [parseJson(text, flag)], append: true };
    if (item === 'number') return { value: [typedValue(field, { type: 'number' }, text, io).value], append: true };
    return { value: [text], append: true };
  }
  return { value: text };
}

/**
 * Pure (io only touches files and stdin when a value asks for them). A
 * command's words → the HTTP request it stands for, or a UsageError.
 * Returns { method, path, query, body } with the `{id}` filled.
 */
export function buildRequest(route, argv, io = NO_IO) {
  const { positional, flags } = splitArgs(argv, bareFlags(route));
  const params = route.params;
  const byFlag = new Map(Object.keys(params).map((f) => [flagName(f), f]));
  const args = {};
  const itemFlags = new Set();
  let id = null;

  for (const { name, value } of flags) {
    if (name === 'json') {
      if (value === null) throw new UsageError('--json needs a value');
      const parsed = parseJson(value === '-' ? io.readStdin() : resolveText(value, io), '--json');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new UsageError('--json must be a JSON object');
      Object.assign(args, parsed);
      for (const k of Object.keys(parsed)) itemFlags.delete(k);
      continue;
    }
    if (GLOBAL_FLAGS.has(name)) continue;
    if (name === 'id' && route.idArg) {
      if (value === null) throw new UsageError('--id needs a value');
      id = value;
      continue;
    }
    let field = byFlag.get(name) ?? (Object.hasOwn(params, name) ? name : undefined);
    let raw = value;
    if (field === undefined && name.startsWith('no-')) {
      const base = byFlag.get(name.slice(3));
      if (base !== undefined && params[base].type === 'boolean' && value === null) {
        field = base;
        raw = 'false';
      }
    }
    if (field === undefined) throw new UsageError(`Unknown option --${name} for ${commandName(route.tool)}`);
    const { value: v, append } = typedValue(field, params[field], raw, io);
    // Items given one at a time add up; anything else (including an array
    // from --json before it) is replaced.
    args[field] = append && itemFlags.has(field) ? [...args[field], ...v] : v;
    if (append) itemFlags.add(field);
    else itemFlags.delete(field);
  }

  if (route.idArg) {
    if (id === null && positional.length) id = positional.shift();
    if (id === null && args[route.idArg] !== undefined) {
      id = String(args[route.idArg]);
    }
    delete args[route.idArg];
    if (id === null || id.trim() === '') {
      throw new UsageError(`${commandName(route.tool)} needs the ${route.idArg} (as the first word or --id)`);
    }
  }
  if (positional.length) throw new UsageError(`Unexpected word "${positional[0]}"`);

  for (const field of route.required) {
    if (field === route.idArg) continue;
    if (args[field] === undefined || args[field] === null || args[field] === '') {
      throw new UsageError(`--${flagName(field)} is required for ${commandName(route.tool)}`);
    }
  }

  const path = route.idArg ? route.path.replace('{id}', encodeURIComponent(id.trim())) : route.path;
  if (route.method === 'GET') {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined || v === null) continue;
      query.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    return { method: 'GET', path, query: query.toString(), body: null };
  }
  return { method: route.method, path, query: '', body: JSON.stringify(args) };
}

/** Pure. The spaceId a built request carries (query or body), or null. */
export function requestSpaceId(req) {
  if (req.method === 'GET') return new URLSearchParams(req.query).get('spaceId');
  const body = req.body ? JSON.parse(req.body) : {};
  return body.spaceId === undefined || body.spaceId === null ? null : String(body.spaceId);
}

const NO_IO = {
  readFile: () => { throw new UsageError('Reading files is not available here'); },
  readStdin: () => { throw new UsageError('Reading stdin is not available here'); },
};

/** Pure. The exit code for an HTTP answer. */
export function exitCodeFor(status, code) {
  if (status >= 200 && status < 300) return EXIT.ok;
  if (status === 401) return EXIT.auth;
  if (status === 403) return EXIT.refused;
  if (status === 404) return EXIT.notFound;
  if (status === 422 && code === 'rejected') return EXIT.refused;
  if (status === 400 || status === 405 || status === 422) return EXIT.usage;
  return EXIT.failure;
}

/** Pure. The full URL and headers for a built request. The token is never echoed by --dry-run. */
export function httpRequest(apiBase, token, req) {
  const base = apiBase.replace(/\/+$/, '');
  const url = `${base}${req.path}${req.query ? `?${req.query}` : ''}`;
  const headers = { Accept: 'application/json', 'X-Clayware-Client': CLIENT_NAME };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (req.body !== null) headers['Content-Type'] = 'application/json';
  return { url, method: req.method, headers, body: req.body };
}

// ---- help ------------------------------------------------------------------

function typeLabel(prop) {
  if (prop.enum) return prop.enum.join('|');
  if (prop.type === 'array') return `${prop.items?.type ?? 'value'}[]`;
  return prop.type ?? 'value';
}

/** Pure. The list of commands, optionally only one area's. */
export function commandsText(manifest, area) {
  const routes = area ? manifest.routes.filter((r) => r.area === area) : manifest.routes;
  const width = Math.max(...routes.map((r) => commandName(r.tool).length + (r.idArg ? 5 : 0)));
  const lines = [];
  for (const a of [...new Set(routes.map((r) => r.area))]) {
    lines.push(`${a}:`);
    for (const r of routes.filter((x) => x.area === a)) {
      const name = commandName(r.tool) + (r.idArg ? ' <id>' : '');
      lines.push(`  ${name.padEnd(width)}  ${r.summary}`);
    }
  }
  return lines.join('\n');
}

/** Pure. One command's help. */
export function commandHelp(route) {
  const lines = [
    `clayware ${commandName(route.tool)}${route.idArg ? ` <${route.idArg}>` : ''} [options]`,
    '',
    route.summary,
    `${route.method} ${route.path}   (area: ${route.area}, tool: ${route.tool})`,
    '',
  ];
  const fields = Object.entries(route.params).filter(([f]) => f !== route.idArg);
  if (fields.length) {
    lines.push('Options:');
    for (const [field, prop] of fields) {
      const req = route.required.includes(field) ? ' (required)' : '';
      lines.push(`  --${flagName(field)} <${typeLabel(prop)}>${req}`);
      if (prop.description) lines.push(`      ${prop.description}`);
    }
    lines.push('');
  }
  lines.push('  --json <object|@file|->   all fields as one JSON object; options given after it win');
  lines.push('  --dry-run                 print the request instead of sending it');
  return lines.join('\n');
}

const USAGE = `clayware <command> [<id>] [--field value …] [--json <object|@file|->] [--dry-run]

  clayware commands [--area <area>]   list the commands (one per API route)
  clayware help <command>             a command's options
  clayware --version

Environment: CLAYWARE_API (the API's base URL), CLAYWARE_TOKEN (a personal access token, clw_pat_…; alc_pat_… issued before still works).
--profile sim: the vessel loop's simulations. Reads CLAYWARE_SIM_API, CLAYWARE_SIM_TOKEN and CLAYWARE_SIM_SPACE_ID from the
environment or web/.env.local, runs only the sustainment commands, fills in --space-id with that Space and refuses any other Space.
--profile dev: the loop's board work in the dev Space (CLAYWARE_DEV_SPACE_ID; API and token from CLAYWARE_DEV_API / CLAYWARE_DEV_TOKEN,
else the sim ones). Runs every command but the sustainment ones, bound to that Space the same way.
A value given as @path is that file's text, @- is stdin (also --json -). Output is the API's JSON answer.
Exit codes: 0 ok, 1 failure, 2 wrong input, 3 token missing or refused, 4 refused by Clayware, 5 not found.`;

// ---- run -------------------------------------------------------------------

/**
 * Runs one command line. `env`, `io` and `fetch` are passed in so the whole
 * path can be tested without a network. Returns the exit code.
 */
export async function run(argv, { env, io, fetchImpl, stdout, stderr }) {
  const manifest = loadManifest();
  const out = (s) => stdout.write(s.endsWith('\n') ? s : `${s}\n`);
  const fail = (code, s) => {
    stderr.write(s.endsWith('\n') ? s : `${s}\n`);
    return code;
  };
  const [name, ...rest] = leadingProfileLast(argv);

  if (!name || name === '--help' || name === '-h' || name === 'help' && rest.length === 0) {
    out(USAGE);
    return name ? EXIT.ok : EXIT.usage;
  }
  if (name === '--version') {
    out(`${CLIENT_NAME} (${manifest.routes.length} routes)`);
    return EXIT.ok;
  }
  if (name === 'commands') {
    const { flags } = splitArgs(rest);
    const area = flags.find((f) => f.name === 'area')?.value ?? null;
    if (area && !manifest.routes.some((r) => r.area === area)) {
      return fail(EXIT.usage, `No area "${area}". Areas: ${[...new Set(manifest.routes.map((r) => r.area))].join(', ')}`);
    }
    out(commandsText(manifest, area));
    return EXIT.ok;
  }
  if (name === 'help') {
    const route = findRoute(manifest, rest[0]);
    if (!route) return fail(EXIT.usage, `No command "${rest[0]}". See: clayware commands`);
    out(commandHelp(route));
    return EXIT.ok;
  }

  const route = findRoute(manifest, name);
  if (!route) return fail(EXIT.usage, `No command "${name}". See: clayware commands`);
  const { flags } = splitArgs(rest, bareFlags(route));
  if (flags.some((f) => f.name === 'help')) {
    out(commandHelp(route));
    return EXIT.ok;
  }
  const flagValue = (n) => flags.find((f) => f.name === n)?.value ?? undefined;

  // A profile (PROFILES): its API, token and Space. A command that takes a
  // Space acts only in the profile's Space: it is filled in when not given,
  // and another Space (by any flag or --json) is refused. A command outside
  // the profile's areas is refused.
  const profileFlag = flags.find((f) => f.name === 'profile');
  let sim = null;
  if (profileFlag) {
    const pname = profileFlag.value ?? '';
    if (!Object.hasOwn(PROFILES, pname)) return fail(EXIT.usage, `No profile "${pname}". The profiles are: ${Object.keys(PROFILES).join(', ')}`);
    if (!profileAllows(pname, route.area)) {
      return fail(EXIT.usage, pname === 'sim'
        ? `The sim profile runs only the sustainment commands, not ${commandName(route.tool)}`
        : `The ${pname} profile does not run ${route.area} commands (${commandName(route.tool)})`);
    }
    sim = { ...profileSettings(pname, env, io.readEnvFile ? io.readEnvFile() : ''), profile: pname };
  }

  let req;
  try {
    if (sim && Object.hasOwn(route.params, 'spaceId')) {
      if (!sim.spaceId) return fail(EXIT.usage, `Set ${sim.names.space} (web/.env.local) to the Space the ${sim.profile} profile works in`);
      // The sim Space goes first, so a Space given later on the line (or in
      // --json) wins and shows up as a different one.
      req = buildRequest(route, ['--space-id', sim.spaceId, ...rest], io);
      const used = requestSpaceId(req);
      if (used !== sim.spaceId) {
        return fail(EXIT.usage, `The ${sim.profile} profile acts only in its own Space (${sim.spaceId}), not in ${used}`);
      }
    } else {
      req = buildRequest(route, rest, io);
    }
  } catch (e) {
    if (e instanceof UsageError) return fail(EXIT.usage, `${e.message}\n\n${commandHelp(route)}`);
    return fail(EXIT.usage, e instanceof Error ? e.message : String(e));
  }

  const apiBase = flagValue('api') ?? (sim ? sim.api : env.CLAYWARE_API);
  const token = flagValue('token') ?? (sim ? sim.token : env.CLAYWARE_TOKEN);
  const dryRun = flags.some((f) => f.name === 'dry-run' && f.value !== 'false');

  if (dryRun) {
    const http = httpRequest(apiBase || '$CLAYWARE_API', null, req);
    if (token) http.headers.Authorization = 'Bearer ***';
    out(JSON.stringify({ ...http, body: http.body === null ? null : JSON.parse(http.body) }, null, 2));
    return EXIT.ok;
  }
  if (!apiBase) return fail(EXIT.usage, sim ? `Set ${sim.names.api} (web/.env.local)` : 'Set CLAYWARE_API to the API base URL (docs/cli.md)');
  if (!token) return fail(EXIT.auth, sim ? `Set ${sim.names.token} (web/.env.local)` : 'Set CLAYWARE_TOKEN to a personal access token (Settings › API)');

  const http = httpRequest(apiBase, token, req);
  let res;
  try {
    res = await fetchImpl(http.url, { method: http.method, headers: http.headers, body: http.body ?? undefined });
  } catch (e) {
    return fail(EXIT.failure, `Could not reach ${apiBase}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const code = exitCodeFor(res.status, body?.error?.code);
  const shown = body === null ? text : JSON.stringify(body, null, 2);
  if (code === EXIT.ok) {
    out(shown);
    return code;
  }
  return fail(code, shown || `HTTP ${res.status}`);
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const io = {
    readFile: (p) => {
      try {
        return readFileSync(p, 'utf8');
      } catch (e) {
        throw new UsageError(`Cannot read ${p}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    readStdin: () => readFileSync(0, 'utf8'),
    // The repository's web/.env.local, two levels up from sdk/cli/.
    readEnvFile: () => {
      try {
        return readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', '.env.local'), 'utf8');
      } catch {
        return '';
      }
    },
  };
  run(process.argv.slice(2), { env: process.env, io, fetchImpl: fetch, stdout: process.stdout, stderr: process.stderr })
    .then((code) => { process.exitCode = code; })
    .catch((e) => {
      process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
      process.exitCode = EXIT.failure;
    });
}
