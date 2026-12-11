import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The CLI (sdk/cli/clayware.mjs, ELE_VES-011): a thin client over the REST API.
// Its commands come from sdk/cli/routes.json, which must be what the API's own
// route table says. Regenerate it with: CLI_ROUTES_WRITE=1 npx vitest run tests/claywareCli.test.ts
const routesMod = await import(new URL('../../supabase/functions/clayware-api/routes.ts', import.meta.url).pathname);
const catalogMod = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const cli = await import(new URL('../../sdk/cli/clayware.mjs', import.meta.url).pathname);

const { ROUTES, toolDef, planRequest } = routesMod;
const { CATALOG } = catalogMod;
const { buildRequest, commandName, findRoute, loadManifest, run, exitCodeFor, EXIT, httpRequest, splitArgs, simProfile, parseEnvText, leadingProfileLast } = cli;

type Prop = { type?: string; enum?: unknown[]; items?: { type?: string }; description?: string };
type RouteSrc = { method: string; path: string; tool: string; idArg?: string; summary: string };
type CliRoute = {
  tool: string; method: string; path: string; idArg?: string; summary: string; area: string;
  required: string[]; params: Record<string, Prop>;
};

const MANIFEST_URL = new URL('../../sdk/cli/routes.json', import.meta.url);
const UUID = '93fb2fb0-a7a1-434e-9211-af4db709a247';

function expectedManifest() {
  const areaOf = new Map((CATALOG as { name: string; area: string }[]).map((t) => [t.name, t.area]));
  const routes = (ROUTES as RouteSrc[]).map((r) => {
    const schema = toolDef(r.tool).input_schema as { properties?: Record<string, Prop>; required?: string[] };
    const params: Record<string, Prop> = {};
    for (const [name, p] of Object.entries(schema.properties ?? {})) {
      params[name] = {
        ...(p.type ? { type: p.type } : {}),
        ...(p.enum ? { enum: p.enum } : {}),
        ...(p.items?.type ? { items: { type: p.items.type } } : {}),
        ...(p.description ? { description: p.description } : {}),
      };
    }
    return {
      tool: r.tool, method: r.method, path: r.path, ...(r.idArg ? { idArg: r.idArg } : {}),
      summary: r.summary, area: areaOf.get(r.tool) ?? 'other', required: schema.required ?? [], params,
    };
  });
  return {
    $comment: 'Generated from supabase/functions/clayware-api/routes.ts by web/tests/claywareCli.test.ts. Do not edit.',
    routes,
  };
}

const manifest = loadManifest() as { routes: CliRoute[] };

describe('routes.json', () => {
  it('is what the API route table says', () => {
    const expected = JSON.stringify(expectedManifest(), null, 2) + '\n';
    if (process.env.CLI_ROUTES_WRITE === '1') writeFileSync(MANIFEST_URL, expected);
    expect(readFileSync(MANIFEST_URL, 'utf8'), 'routes.json is stale: CLI_ROUTES_WRITE=1 npx vitest run tests/claywareCli.test.ts').toBe(expected);
  });

  it('offers every sustainment route of the catalog', () => {
    const sustainment = (CATALOG as { name: string; area: string }[]).filter((t) => t.area === 'sustainment').map((t) => t.name);
    const routed = (ROUTES as RouteSrc[]).map((r) => r.tool).filter((t) => sustainment.includes(t));
    expect(routed.length).toBeGreaterThan(0);
    for (const tool of routed) expect(findRoute(manifest, commandName(tool))?.area).toBe('sustainment');
  });

  it('names each command once', () => {
    const names = manifest.routes.map((r) => commandName(r.tool));
    expect(new Set(names).size).toBe(names.length);
  });
});

// One sample value per field type, so every route can be built from flags alone.
function sampleFlags(route: CliRoute): { argv: string[]; args: Record<string, unknown> } {
  const argv: string[] = [];
  const args: Record<string, unknown> = {};
  if (route.idArg) {
    argv.push(UUID);
    args[route.idArg] = UUID;
  }
  for (const field of route.required) {
    if (field === route.idArg) continue;
    const p = route.params[field];
    const flag = `--${cli.flagName(field)}`;
    if (p.enum) {
      argv.push(flag, String(p.enum[0]));
      args[field] = p.enum[0];
    } else if (p.type === 'number') {
      argv.push(flag, '3');
      args[field] = 3;
    } else if (p.type === 'boolean') {
      argv.push(flag);
      args[field] = true;
    } else if (p.type === 'object') {
      argv.push(flag, '{"a":1}');
      args[field] = { a: 1 };
    } else if (p.type === 'array') {
      const v = p.items?.type === 'object' ? [{ a: 1 }] : p.items?.type === 'number' ? [1] : ['x'];
      argv.push(flag, JSON.stringify(v));
      args[field] = v;
    } else {
      const v = /id$/i.test(field) ? UUID : 'x';
      argv.push(flag, v);
      args[field] = v;
    }
  }
  return { argv, args };
}

function throughApi(req: { method: string; path: string; query: string; body: string | null }) {
  return planRequest({
    method: req.method, path: req.path, query: new URLSearchParams(req.query), body: req.body ?? '', access: 'read_write',
  });
}

describe('every route, built by the CLI, is what the API runs', () => {
  for (const route of manifest.routes) {
    it(`${commandName(route.tool)} → ${route.method} ${route.path}`, () => {
      const { argv, args } = sampleFlags(route);
      const req = buildRequest(route, argv);
      expect(req.method).toBe(route.method);
      const planned = throughApi(req);
      expect(planned, JSON.stringify(planned)).toMatchObject({ ok: true, call: { tool: route.tool } });
      expect(planned.call.args).toEqual(args);
    });
  }
});

describe('building a request', () => {
  const route = (name: string) => findRoute(manifest, name) as CliRoute;

  it('takes the id as the first word or --id, and refuses it missing', () => {
    expect(buildRequest(route('get-sustainment-function'), [UUID]).path).toBe(`/sustainment-functions/${UUID}`);
    expect(buildRequest(route('get-sustainment-function'), ['--id', UUID]).path).toBe(`/sustainment-functions/${UUID}`);
    expect(() => buildRequest(route('get-sustainment-function'), [])).toThrow(/needs the id/);
  });

  it('refuses an unknown option and a missing required field before sending', () => {
    expect(() => buildRequest(route('list-sustainments'), ['--nope', '1'])).toThrow(/Unknown option --nope/);
    const create = route('create-sustainment');
    const required = create.required[0];
    expect(required).toBeTruthy();
    expect(() => buildRequest(create, [])).toThrow(new RegExp(`--${cli.flagName(required)} is required`));
  });

  it('merges --json with the options after it, and reads a file with @', () => {
    const fn = route('update-sustainment-function');
    const files: Record<string, string> = { 'sections.json': '{"facts":["x"]}' };
    const io = { readFile: (p: string) => files[p], readStdin: () => '{"name":"from stdin","intent":"old"}' };
    const req = buildRequest(fn, [UUID, '--json', '-', '--sections', '@sections.json', '--intent', 'new'], io);
    const body = JSON.parse(req.body);
    expect(body).toEqual({ name: 'from stdin', intent: 'new', sections: { facts: ['x'] } });
    expect(throughApi(req)).toMatchObject({ ok: true, call: { tool: 'updateSustainmentFunction' } });
  });

  it('adds up items given one at a time, but replaces an array from --json', () => {
    const create = route('create-element');
    const base = ['--json', '{"objectId":"o","title":"t","labels":["a"]}'];
    expect(JSON.parse(buildRequest(create, [...base, '--labels', 'b']).body).labels).toEqual(['b']);
    expect(JSON.parse(buildRequest(create, [...base, '--labels', 'b', '--labels', 'c']).body).labels).toEqual(['b', 'c']);
    expect(JSON.parse(buildRequest(create, ['--labels', 'b', ...base]).body).labels).toEqual(['a']);
    expect(JSON.parse(buildRequest(create, [...base, '--labels', '["x"]', '--labels', 'y']).body).labels).toEqual(['y']);
  });

  it('sends intake CSV from a file as text', () => {
    const intake = route('ingest-sustainment-records');
    expect(intake.params.csv?.type).toBe('string');
    const io = { readFile: () => 'date,amount\n2026-11-01,1200\n', readStdin: () => '' };
    const { argv } = sampleFlags(intake);
    const req = buildRequest(intake, [...argv, '--csv', '@rows.csv'], io);
    expect(JSON.parse(req.body).csv).toBe('date,amount\n2026-11-01,1200\n');
  });

  it('reads a boolean flag without eating the next word', () => {
    const r = { tool: 'x', method: 'GET', path: '/x/{id}', idArg: 'id', summary: '', area: 'a', required: [],
      params: { id: { type: 'string' }, all: { type: 'boolean' } } };
    expect(buildRequest(r, ['--all', 'abc'])).toMatchObject({ path: '/x/abc', query: 'all=true' });
    expect(buildRequest(r, ['abc', '--no-all'])).toMatchObject({ query: 'all=false' });
    expect(splitArgs(['--a', 'b', '--c=d', '--', '--e'])).toEqual({
      positional: ['--e'], flags: [{ name: 'a', value: 'b' }, { name: 'c', value: 'd' }],
    });
  });
});

describe('the answer', () => {
  it('maps HTTP answers to exit codes', () => {
    expect(exitCodeFor(200)).toBe(EXIT.ok);
    expect(exitCodeFor(201)).toBe(EXIT.ok);
    expect(exitCodeFor(401, 'unauthorized')).toBe(EXIT.auth);
    expect(exitCodeFor(403, 'forbidden')).toBe(EXIT.refused);
    expect(exitCodeFor(422, 'rejected')).toBe(EXIT.refused);
    expect(exitCodeFor(422, 'invalid_request')).toBe(EXIT.usage);
    expect(exitCodeFor(400, 'bad_request')).toBe(EXIT.usage);
    expect(exitCodeFor(404, 'not_found')).toBe(EXIT.notFound);
    expect(exitCodeFor(500, 'server_error')).toBe(EXIT.failure);
  });

  it('names itself and sends the token', () => {
    const h = httpRequest('https://api.example/x/', 'alc_pat_1', { method: 'POST', path: '/sustainments', query: '', body: '{}' });
    expect(h.url).toBe('https://api.example/x/sustainments');
    expect(h.headers).toMatchObject({ Authorization: 'Bearer alc_pat_1', 'X-Clayware-Client': 'clayware-cli', 'Content-Type': 'application/json' });
  });
});

describe('running a command line', () => {
  function sink() {
    let text = '';
    return { write: (s: string) => { text += s; return true; }, get text() { return text; } };
  }
  const io = { readFile: () => '', readStdin: () => '' };

  it('sends the request and prints the answer', async () => {
    const stdout = sink();
    const stderr = sink();
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ data: [{ id: UUID }] }), { status: 200 });
    };
    const code = await run(['list-sustainments', '--space-id', UUID], {
      env: { CLAYWARE_API: 'https://api.example', CLAYWARE_TOKEN: 'alc_pat_1' }, io, fetchImpl, stdout, stderr,
    });
    expect(code).toBe(EXIT.ok);
    expect(calls[0].url).toBe(`https://api.example/sustainments?spaceId=${UUID}`);
    expect(JSON.parse(stdout.text)).toEqual({ data: [{ id: UUID }] });
  });

  it('prints a refusal on stderr with its exit code', async () => {
    const stdout = sink();
    const stderr = sink();
    const fetchImpl = async () => new Response(JSON.stringify({ error: { code: 'forbidden', message: 'no' } }), { status: 403 });
    const code = await run(['get-sustainment-function', UUID], {
      env: { CLAYWARE_API: 'https://api.example', CLAYWARE_TOKEN: 'alc_pat_1' }, io, fetchImpl, stdout, stderr,
    });
    expect(code).toBe(EXIT.refused);
    expect(stdout.text).toBe('');
    expect(JSON.parse(stderr.text).error.code).toBe('forbidden');
  });

  it('builds without a token on --dry-run, and never prints the token', async () => {
    const stdout = sink();
    const stderr = sink();
    const fetchImpl = async () => { throw new Error('no network expected'); };
    let code = await run(['create-sustainment', '--space-id', UUID, '--name', 'x', '--request', 'x', '--dry-run'], { env: {}, io, fetchImpl, stdout, stderr });
    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(stdout.text)).toMatchObject({ method: 'POST', url: '$CLAYWARE_API/sustainments' });

    const out2 = sink();
    code = await run(['list-sustainments', '--space-id', UUID, '--dry-run'], { env: { CLAYWARE_API: 'https://a', CLAYWARE_TOKEN: 'alc_pat_secret' }, io, fetchImpl, stdout: out2, stderr });
    expect(code).toBe(EXIT.ok);
    expect(out2.text).not.toContain('alc_pat_secret');
  });

  it('stops with exit 3 when the token is missing, without asking', async () => {
    const stderr = sink();
    const fetchImpl = async () => { throw new Error('no network expected'); };
    const code = await run(['list-sustainments', '--space-id', UUID], { env: { CLAYWARE_API: 'https://a' }, io, fetchImpl, stdout: sink(), stderr });
    expect(code).toBe(EXIT.auth);
    expect(stderr.text).toMatch(/CLAYWARE_TOKEN/);
  });

  it('answers wrong input with exit 2 and the command help', async () => {
    const stderr = sink();
    const code = await run(['create-sustainment'], { env: {}, io, fetchImpl: fetch, stdout: sink(), stderr });
    expect(code).toBe(EXIT.usage);
    expect(stderr.text).toMatch(/clayware create-sustainment/);
    expect(await run(['no-such-command'], { env: {}, io, fetchImpl: fetch, stdout: sink(), stderr: sink() })).toBe(EXIT.usage);
  });

  it('lists the commands of one area', async () => {
    const stdout = sink();
    expect(await run(['commands', '--area', 'sustainment'], { env: {}, io, fetchImpl: fetch, stdout, stderr: sink() })).toBe(EXIT.ok);
    expect(stdout.text).toMatch(/list-sustainments/);
    expect(stdout.text).not.toMatch(/list-elements/);
  });
});

describe('the sim profile', () => {
  function sink() {
    let text = '';
    return { write: (s: string) => { text += s; return true; }, get text() { return text; } };
  }
  const SIM = '11111111-2222-4333-8444-555555555555';
  const envFile = `# local\nCLAYWARE_SIM_API=https://sim.example\nCLAYWARE_SIM_TOKEN="clw_pat_sim"\nCLAYWARE_SIM_SPACE_ID=${SIM}\n`;
  const io = { readFile: () => '', readStdin: () => '', readEnvFile: () => envFile };
  const capture = () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"data":[]}', { status: 200 });
    };
    return { calls, fetchImpl };
  };

  it('reads the env file, the environment first', () => {
    expect(parseEnvText(envFile).CLAYWARE_SIM_TOKEN).toBe('clw_pat_sim');
    expect(parseEnvText(`export A='x'\r\nB=y\r\n`)).toEqual({ A: 'x', B: 'y' });
    expect(parseEnvText(`A="x" # sim\nB=y # note`)).toEqual({ A: 'x', B: 'y' });
    expect(simProfile({ CLAYWARE_SIM_API: 'https://env' }, envFile)).toEqual({ api: 'https://env', token: 'clw_pat_sim', spaceId: SIM });
    expect(simProfile({}, '')).toEqual({ api: null, token: null, spaceId: null });
  });

  it('uses the sim API, token and Space, ignoring CLAYWARE_API/TOKEN', async () => {
    const { calls, fetchImpl } = capture();
    const code = await run(['list-sustainments', '--profile', 'sim'], {
      env: { CLAYWARE_API: 'https://prod', CLAYWARE_TOKEN: 'clw_pat_prod' }, io, fetchImpl, stdout: sink(), stderr: sink(),
    });
    expect(code).toBe(EXIT.ok);
    expect(calls[0].url).toBe(`https://sim.example/sustainments?spaceId=${SIM}`);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer clw_pat_sim');
  });

  it('fills in the Space on a write that requires it', async () => {
    const { calls, fetchImpl } = capture();
    const code = await run(['create-sustainment', '--name', 'x', '--request', 'x', '--profile', 'sim'], { env: {}, io, fetchImpl, stdout: sink(), stderr: sink() });
    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(String(calls[0].init.body)).spaceId).toBe(SIM);
  });

  it('refuses any other Space, by flag or by --json', async () => {
    const fetchImpl = async () => { throw new Error('no network expected'); };
    for (const argv of [
      ['list-sustainments', '--space-id', UUID, '--profile', 'sim'],
      ['create-sustainment', '--profile', 'sim', '--json', JSON.stringify({ spaceId: UUID, name: 'x', request: 'x' })],
    ]) {
      const stderr = sink();
      expect(await run(argv, { env: {}, io, fetchImpl, stdout: sink(), stderr })).toBe(EXIT.usage);
      expect(stderr.text).toMatch(/only in its own Space/);
    }
    const { calls, fetchImpl: ok } = capture();
    expect(await run(['list-sustainments', '--space-id', SIM, '--profile', 'sim'], { env: {}, io, fetchImpl: ok, stdout: sink(), stderr: sink() })).toBe(EXIT.ok);
    expect(calls).toHaveLength(1);
  });

  it('stops without the settings, and knows only the sim profile', async () => {
    const fetchImpl = async () => { throw new Error('no network expected'); };
    const bare = { readFile: () => '', readStdin: () => '', readEnvFile: () => '' };
    let stderr = sink();
    expect(await run(['list-sustainments', '--profile', 'sim'], { env: {}, io: bare, fetchImpl, stdout: sink(), stderr })).toBe(EXIT.usage);
    expect(stderr.text).toMatch(/CLAYWARE_SIM_SPACE_ID/);
    stderr = sink();
    const noToken = { ...bare, readEnvFile: () => `CLAYWARE_SIM_API=https://a\nCLAYWARE_SIM_SPACE_ID=${SIM}` };
    expect(await run(['list-sustainments', '--profile', 'sim'], { env: {}, io: noToken, fetchImpl, stdout: sink(), stderr })).toBe(EXIT.auth);
    expect(stderr.text).toMatch(/CLAYWARE_SIM_TOKEN/);
    expect(await run(['list-sustainments', '--profile', 'prod'], { env: {}, io, fetchImpl, stdout: sink(), stderr: sink() })).toBe(EXIT.usage);
  });

  it('a bare --profile is refused, never read as no profile', async () => {
    const fetchImpl = async () => { throw new Error('no network expected'); };
    const env = { CLAYWARE_API: 'https://prod', CLAYWARE_TOKEN: 'clw_pat_prod' };
    for (const argv of [
      ['create-sustainment', '--name', 'x', '--space-id', UUID, '--profile'],
      ['create-sustainment', '--profile', '--name', 'x', '--space-id', UUID],
    ]) {
      expect(await run(argv, { env, io, fetchImpl, stdout: sink(), stderr: sink() })).toBe(EXIT.usage);
    }
  });

  it('runs only the sustainment commands', async () => {
    const fetchImpl = async () => { throw new Error('no network expected'); };
    for (const argv of [
      ['create-element', '--profile', 'sim', '--object-id', UUID, '--title', 'x'],
      ['get-me', '--profile', 'sim'],
    ]) {
      const stderr = sink();
      expect(await run(argv, { env: {}, io, fetchImpl, stdout: sink(), stderr })).toBe(EXIT.usage);
      expect(stderr.text).toMatch(/only the sustainment commands/);
    }
  });
});

describe('the dev profile', () => {
  function sink() {
    let text = '';
    return { write: (s: string) => { text += s; return true; }, get text() { return text; } };
  }
  const DEV = '66666666-7777-4888-8999-000000000000';
  const envFile = `CLAYWARE_SIM_API=https://sim.example\nCLAYWARE_SIM_TOKEN=clw_pat_sim\nCLAYWARE_DEV_SPACE_ID=${DEV}\n`;
  const io = { readFile: () => '', readStdin: () => '', readEnvFile: () => envFile };

  it('works on the board with the sim API and token when no dev ones are set', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{"data":[]}', { status: 200 }); };
    expect(await run(['list-elements', '--profile', 'dev'], { env: {}, io, fetchImpl, stdout: sink(), stderr: sink() })).toBe(EXIT.ok);
    expect(calls[0].url).toMatch(/^https:\/\/sim\.example\/elements/);
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer clw_pat_sim');
  });

  it('never runs the sustainment commands', async () => {
    const fetchImpl = async () => { throw new Error('no network expected'); };
    const stderr = sink();
    expect(await run(['list-sustainments', '--profile', 'dev'], { env: {}, io, fetchImpl, stdout: sink(), stderr })).toBe(EXIT.usage);
    expect(stderr.text).toMatch(/does not run sustainment/);
  });
});

describe('a profile written before the command', () => {
  it('moves after it', () => {
    expect(leadingProfileLast(['--profile', 'dev', 'claim-element', 'X'])).toEqual(['claim-element', 'X', '--profile', 'dev']);
    expect(leadingProfileLast(['--profile=sim', 'list-sustainments'])).toEqual(['list-sustainments', '--profile=sim']);
    expect(leadingProfileLast(['claim-element', 'X'])).toEqual(['claim-element', 'X']);
    expect(leadingProfileLast(['--profile', '--json', '{}'])).toEqual(['--json', '{}', '--profile']);
  });
});
