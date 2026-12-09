// Load test: how much database a number of people with Clayware open costs.
//
// It runs only against a local Supabase (`supabase start`, see
// scripts/loadtest/stack.sh), never a hosted project: every URL it is given
// must be localhost. It makes a Space with Objects and Elements, signs in N
// people, has each of them hold the realtime subscriptions the app holds and do
// what the app does when they work (edit an Element, then read the tree again),
// lets an AI-like writer add Elements in bursts, and measures:
//   - database and Realtime CPU (docker stats), in cores
//   - how long reads and writes take (p50 / p95) and how many fail
//   - how many realtime messages arrive, and how late
//   - which statements cost the database the most (pg_stat_statements)
//
//   node scripts/loadtest/run.mjs --users 10 --seconds 120 --realtime current
//   node scripts/loadtest/run.mjs --users 10 --db-cpus 0.5   # the database held to half a core
//
// Once anything has used postgres_changes, Realtime keeps polling the database
// for changes (realtime.list_changes) with no subscriber left, until it
// restarts. To measure without it: docker restart supabase_realtime_<project>.
//
// --realtime: current (one postgres_changes subscription per table the app
// followed: LIVE_TABLES or WORKSPACE_TABLES in Function/sync/deltaStream.ts of
// --tables-ref), broadcast (one private channel u:<user id>
// that carries pings with ids, each answered by reading those rows through
// row-level security, as the client does) or none. --tables-ref <git ref>
// reads the table list from another commit, to measure a before and an after
// on one stack.
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const web = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---------- options ----------
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']);
  return acc;
}, []));
const opt = {
  stack: args.stack ?? process.env.LOADTEST_STACK,
  users: Number(args.users ?? 5),
  seconds: Number(args.seconds ?? 90),
  realtime: args.realtime ?? 'current',
  objects: Number(args.objects ?? 25),
  elementsPerObject: Number(args['elements-per-object'] ?? 16),
  writeEvery: Number(args['write-every'] ?? 20),        // seconds between one person's edits
  refetchAfterWrite: (args['refetch-after-write'] ?? 'true') === 'true',
  burstEvery: Number(args['burst-every'] ?? 30),        // seconds between AI bursts (0 = none)
  burstSize: Number(args['burst-size'] ?? 20),
  dbCpus: args['db-cpus'] ? Number(args['db-cpus']) : null,
  out: args.out,
  tablesRef: args['tables-ref'],
};
if (!opt.stack) throw new Error('--stack <dir of the local supabase project> (or LOADTEST_STACK) is required');

// ---------- the local stack ----------
const status = JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { cwd: opt.stack, encoding: 'utf8' }));
const API = status.API_URL;
const DB = status.DB_URL;
const ANON = status.ANON_KEY;
const SERVICE = status.SERVICE_ROLE_KEY;
for (const url of [API, DB]) {
  const host = new URL(url.replace(/^postgres(ql)?:/, 'http:')).hostname;
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`refusing a non-local target: ${host}`);
}
const projectId = readFileSync(join(opt.stack, 'supabase', 'config.toml'), 'utf8').match(/^project_id\s*=\s*"([^"]+)"/m)[1];
const DB_CONTAINER = `supabase_db_${projectId}`;
const REALTIME_CONTAINER = `supabase_realtime_${projectId}`;

const sql = (text) => execFileSync('psql', [DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', text], { encoding: 'utf8' }).trim();

// The tables the app follows live: read from deltaStream.ts so the two never drift.
const deltaSource = opt.tablesRef
  ? execFileSync('git', ['show', `${opt.tablesRef}:web/src/Function/sync/deltaStream.ts`], { cwd: web, encoding: 'utf8' })
  : readFileSync(join(web, 'src', 'Function', 'sync', 'deltaStream.ts'), 'utf8');
const listed = deltaSource.match(/const LIVE_TABLES = \[([\s\S]*?)\] as const/) ?? deltaSource.match(/const WORKSPACE_TABLES = \[([\s\S]*?)\] as const/);
const FOLLOWED_TABLES = listed ? [...listed[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) : [];
if (opt.realtime === 'current' && !FOLLOWED_TABLES.length) {
  throw new Error('this deltaStream.ts follows no table by postgres_changes; pass --tables-ref <a commit that did> or --realtime broadcast');
}

const admin = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const must = async (p, what) => { const { data, error } = await p; if (error) throw new Error(`${what}: ${error.message}`); return data; };

// ---------- seed ----------
const run = randomUUID().slice(0, 8);
async function seed() {
  const people = [];
  for (let i = 0; i < opt.users; i++) {
    const email = `lt-${run}-${i}@example.test`;
    const password = randomUUID();
    const user = await must(admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: `Load ${i}` } }), 'createUser');
    people.push({ id: user.user.id, email, password });
  }
  const space = await must(admin.from('activity_spaces').insert({ name: `Load test ${run}`, created_by: people[0].id }).select('id').single(), 'space');
  await must(admin.from('activity_space_members').upsert(people.map((p, i) => ({ activity_space_id: space.id, user_id: p.id, role: i === 0 ? 'owner' : 'member' })), { onConflict: 'activity_space_id,user_id' }), 'members');
  const objects = await must(admin.from('objects').insert(Array.from({ length: opt.objects }, (_, i) => ({ name: `Object ${i}`, activity_space_id: space.id, user_id: people[0].id, order_index: i }))).select('id'), 'objects');
  const elements = [];
  for (const o of objects) {
    const rows = await must(admin.from('elements').insert(Array.from({ length: opt.elementsPerObject }, (_, i) => ({ title: `Element ${i}`, description: 'x'.repeat(600), object_id: o.id, status: 'todo', order_index: i }))).select('id, object_id'), 'elements');
    elements.push(...rows);
  }
  return { people, space: space.id, objects: objects.map((o) => o.id), elements };
}

// ---------- measuring ----------
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
const stats = { reads: [], writes: [], errors: 0, delivered: 0, lag: [], cpu: { db: [], realtime: [] } };

// Asynchronous: `docker stats --no-stream` takes about two seconds, and a
// synchronous call would stall every request being timed.
const execFileAsync = promisify(execFile);
async function sampleCpu() {
  const { stdout } = await execFileAsync('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.CPUPerc}}', DB_CONTAINER, REALTIME_CONTAINER]);
  const lines = stdout.trim().split('\n');
  for (const line of lines) {
    const [name, perc] = line.split(' ');
    const cores = Number(perc.replace('%', '')) / 100;
    if (name === DB_CONTAINER) stats.cpu.db.push(cores);
    if (name === REALTIME_CONTAINER) stats.cpu.realtime.push(cores);
  }
}

// Never past the end of the run, however long the pause asked for.
const sleepUntil = (at) => new Promise((r) => setTimeout(r, Math.max(0, at - Date.now())));

async function timed(bucket, p) {
  const t0 = performance.now();
  const { error } = await p;
  bucket.push(performance.now() - t0);
  if (error) stats.errors += 1;
}

// ---------- one person ----------
async function person(p, world, stopAt) {
  const client = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  await must(client.auth.signInWithPassword({ email: p.email, password: p.password }), 'signIn');
  const channels = [];
  if (opt.realtime === 'current') {
    for (const table of FOLLOWED_TABLES) {
      const ch = client.channel(`workspace:${table}`).on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
        stats.delivered += 1;
        if (payload.commit_timestamp) stats.lag.push(Date.now() - Date.parse(payload.commit_timestamp));
      });
      channels.push(ch.subscribe());
    }
  }
  if (opt.realtime === 'broadcast') {
    await client.realtime.setAuth((await client.auth.getSession()).data.session.access_token);
    const ch = client.channel(`u:${p.id}`, { config: { private: true } }).on('broadcast', { event: 'd' }, ({ payload }) => {
      stats.delivered += 1;
      if (payload?.at) stats.lag.push(Date.now() - payload.at);
      if (payload?.k === 'el' && payload.ids?.length) void timed(stats.reads, client.from('elements').select('*').in('id', payload.ids));
    });
    channels.push(ch.subscribe());
  }
  // The first paint: the tree.
  await timed(stats.reads, client.rpc('get_explorer_data'));
  while (Date.now() < stopAt) {
    await sleepUntil(Math.min(stopAt, Date.now() + opt.writeEvery * 1000 * (0.5 + Math.random())));
    if (Date.now() >= stopAt) break;
    const el = world.elements[Math.floor(Math.random() * world.elements.length)];
    await timed(stats.writes, client.from('elements').update({ status: Math.random() < 0.5 ? 'in_progress' : 'todo', updated_at: new Date().toISOString() }).eq('id', el.id));
    if (opt.refetchAfterWrite) await timed(stats.reads, client.rpc('get_explorer_data'));
  }
  for (const ch of channels) await client.removeChannel(ch);
}

// ---------- the AI writer ----------
async function aiWriter(world, stopAt) {
  if (!opt.burstEvery) return;
  while (Date.now() < stopAt) {
    await sleepUntil(Math.min(stopAt, Date.now() + opt.burstEvery * 1000));
    if (Date.now() >= stopAt) break;
    const object = world.objects[Math.floor(Math.random() * world.objects.length)];
    await timed(stats.writes, admin.from('elements').insert(Array.from({ length: opt.burstSize }, (_, i) => ({ title: `AI ${i}`, object_id: object, status: 'todo', order_index: 1000 + i }))));
  }
}

// ---------- run ----------
if (opt.dbCpus) execFileSync('docker', ['update', '--cpus', String(opt.dbCpus), DB_CONTAINER]);
console.log(`seeding ${opt.users} people, ${opt.objects}×${opt.elementsPerObject} Elements…`);
const world = await seed();
sql(`select extensions.pg_stat_statements_reset()`);
const stopAt = Date.now() + opt.seconds * 1000;
let sampling = true;
const sampler = (async () => { while (sampling) { await sampleCpu().catch(() => { /* a sample may fail under load */ }); } })();
console.log(`running ${opt.seconds}s, realtime=${opt.realtime} (${FOLLOWED_TABLES.length} tables)${opt.dbCpus ? `, db cpus=${opt.dbCpus}` : ''}…`);
await Promise.all([...world.people.map((p) => person(p, world, stopAt)), aiWriter(world, stopAt)]);
sampling = false;
await sampler;

const top = sql(`select coalesce(json_agg(t), '[]') from (select left(regexp_replace(query, '\\s+', ' ', 'g'), 100) as query, calls, round(total_exec_time)::int as total_ms, round(mean_exec_time::numeric, 1) as mean_ms from extensions.pg_stat_statements order by total_exec_time desc limit 8) t`);
const avg = (xs) => xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000 : null;
const result = {
  options: { ...opt, followedTables: FOLLOWED_TABLES.length },
  dbCores: { avg: avg(stats.cpu.db), p95: pct(stats.cpu.db.map((x) => x * 1000), 0.95) / 1000 },
  realtimeCores: { avg: avg(stats.cpu.realtime), p95: pct(stats.cpu.realtime.map((x) => x * 1000), 0.95) / 1000 },
  dbCoresPerPerson: avg(stats.cpu.db) != null ? Math.round((avg(stats.cpu.db) / opt.users) * 10000) / 10000 : null,
  readMs: { n: stats.reads.length, p50: pct(stats.reads, 0.5), p95: pct(stats.reads, 0.95) },
  writeMs: { n: stats.writes.length, p50: pct(stats.writes, 0.5), p95: pct(stats.writes, 0.95) },
  errors: stats.errors,
  realtime: { delivered: stats.delivered, lagMs: { p50: pct(stats.lag, 0.5), p95: pct(stats.lag, 0.95) } },
  topStatements: JSON.parse(top),
};
console.log(JSON.stringify(result, null, 2));
if (opt.out) { mkdirSync(dirname(opt.out), { recursive: true }); writeFileSync(opt.out, JSON.stringify(result, null, 2)); }
if (opt.dbCpus) execFileSync('docker', ['update', '--cpus', '0', DB_CONTAINER]);
process.exit(0);
