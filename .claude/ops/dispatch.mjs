#!/usr/bin/env node
//
// The dispatcher: Clayware hands work to Claude Code.
//
// A person hands an Element to Claude Code by labelling it 'dispatch' (the
// Initiative's Plan tab does it when an approved draft goes to Claude Code,
// the Execute tab's "Hand to Claude Code" does it for one Element). This
// script, running on the developer's Mac, finds those Elements and starts one
// headless Claude Code session per Element, each in a fresh worktree off
// origin/main, which then follows the clayware skill: claim the lease, branch,
// PR, review, merge, report. Only labelled Elements move — the Space
// carries a long backlog assigned to Claude that nobody has handed over.
//
// What it will start, in order (pickDispatchable):
//   - in the dev Space (dev_control.activity_space_id): a session on this Mac
//     writes to this repository, so another Space's Elements never start one
//   - labelled 'dispatch', status todo or in_progress
//   - assigned to a Worker whose ai_config.runner is 'claude-code'
//   - nobody holds its lease (or the lease has lapsed)
//   - no session this dispatcher started is still on it
// and never more than dev_control.max_concurrent at once, nothing at all
// while dev_control.paused.
//
// An Element that waits on another (an Element dependency, element_edges
// depends_on) starts only once every Element it waits on is in review or
// done: the work it needs has been handed over.
//
// The vessel loop (vessel/README.md) splits one simulation into three roles,
// each its own Element and its own prompt, chained by dependencies:
// 'simulate' (prompts/simulate.md: write the scenario), 'sim-review'
// (sim-review.md: check it) and 'build' (build.md: build it in the vessel and
// file the gaps). A 'vessel' Element is a gap (implement.md). A new
// simulation waits while a 'vessel' gap is handed over and todo or
// in_progress, so it meets the vessel with the last round's gaps worked
// through; a gap that went blocked (waiting on a person) or was filed held
// does not hold the loop, and neither does one waiting on an Element that
// has stopped (blocked, cancelled, backlog). Only one Element of the chain
// runs at a time.
//
// It polls once a minute: an assignment or a label change has no realtime
// event board-listen hears, and a minute is nothing next to a session that
// runs for half an hour. One dispatcher per machine (singleLease).
//
// Usage (from the primary checkout):
//   node .claude/ops/dispatch.mjs            run until stopped
//   node .claude/ops/dispatch.mjs --once     one pass, then wait for the sessions it started
//   node .claude/ops/dispatch.mjs --dry-run  say what it would start, start nothing
//
// Each session's output goes to $TMPDIR/dev-loop-<key>-agent-<display id>.log.
// Its worktree is .claude/worktrees/agent-<display id>; `npm run sync` removes
// it once its branch has landed.

import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, createWriteStream, existsSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claimLease } from './singleLease.mjs'
import { devSpace } from './devSpace.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export const DISPATCH_LABEL = 'dispatch'
export const RUNNER = 'claude-code'
/** One simulation of a company's work, run against the vessel. */
export const SIMULATE_LABEL = 'simulate'
/** Checking a simulation's scenario before it is built. */
export const SIM_REVIEW_LABEL = 'sim-review'
/** Building a reviewed simulation in the vessel. */
export const BUILD_LABEL = 'build'
/** A gap in the vessel that a simulation found. */
export const VESSEL_LABEL = 'vessel'

// What a session may do without asking. Edits are accepted; shell commands
// are limited to the tools the clayware skill's protocol uses. Anything else is
// refused in a headless session, and the skill tells it to stop and file a
// decision instead of working around a refusal.
export const ALLOWED_TOOLS = [
  'Read', 'Edit', 'Write', 'Grep', 'Glob', 'TodoWrite', 'Task',
  'Bash(git:*)', 'Bash(gh:*)', 'Bash(npm:*)', 'Bash(npx:*)', 'Bash(node:*)',
  'Bash(cp:*)', 'Bash(ls:*)', 'Bash(cat:*)', 'Bash(mkdir:*)', 'Bash(rm -rf web/.next:*)',
]

// ── Pure ─────────────────────────────────────────────────────────────────────

/** How long to wait before the next poll, by consecutive failures: a
 *  minute while healthy, then doubling to a half hour. A database that
 *  is down (or a query this checkout gets wrong) is not hit every
 *  minute forever. Pure. */
export function pollDelayMs(failures) {
  return Math.min(60_000 * 2 ** Math.max(0, failures), 30 * 60_000)
}

/**
 * The Elements to start now, in order: sprint work first, then oldest. Pure.
 *
 * @param {Array<{ id: string, display_id: string|null, status: string|null, labels: string[]|null,
 *   claimed_by: string|null, claim_expires_at: string|null, phase_id: string|null, created_at: string|null,
 *   runners: string[], waitsOn?: (string|null|{ id: string, status: string|null })[] }>} rows  Elements in the dev
 *   Space, each with the runners of its assignees and the Elements it waits on (their status, or id and status)
 * @param {{ running: Set<string>, slots: number, now: number }} ctx
 */
export function pickDispatchable(rows, { running, slots, now }) {
  if (slots <= 0) return []
  const has = (r, label) => (r.labels ?? []).includes(label)
  const open = (r) => r.status === 'todo' || r.status === 'in_progress'
  const handed = rows.filter((r) => has(r, DISPATCH_LABEL) && open(r) && r.runners.includes(RUNNER))
  // A simulation waits for handed-over gaps still to be worked (todo or
  // in_progress; a blocked one waits on a person and does not hold the loop),
  // and for any other simulation being worked on (held or started here).
  // A gap stuck behind work that has stopped does not hold a new scenario
  // back: it would hold the loop for good. One whose blocker is moving still
  // holds it. Moving is followed down the chain (moving()).
  const byId = new Map(handed.map((r) => [r.id, r]))
  const memo = new Map()
  const gapsOpen = handed.some((r) => has(r, VESSEL_LABEL) && (r.waitsOn ?? []).every((w) => moving(w, byId, memo)))
  const held = (r) => !!r.claimed_by && !!r.claim_expires_at && Date.parse(r.claim_expires_at) > now
  const inChain = (r) => CHAIN_LABELS.some((l) => has(r, l))
  let simulating = handed.some((r) => inChain(r) && (held(r) || running.has(r.id)))
  const picked = []
  const ordered = handed
    .filter((r) => !held(r))
    .filter((r) => !running.has(r.id))
    .filter((r) => (r.waitsOn ?? []).every((w) => handedOver(statusOf(w))))
    .sort((a, b) =>
      (a.phase_id ? 0 : 1) - (b.phase_id ? 0 : 1)
      || String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))
  for (const r of ordered) {
    if (picked.length >= slots) break
    if (inChain(r)) {
      if (simulating || (has(r, SIMULATE_LABEL) && gapsOpen)) continue
      simulating = true
    }
    picked.push(r)
  }
  return picked
}

/** The labels of one simulation's chain of roles. */
export const CHAIN_LABELS = [SIMULATE_LABEL, SIM_REVIEW_LABEL, BUILD_LABEL]

/** The status of an Element waited on, written as a status or as { id, status }. Pure. */
export function statusOf(w) {
  return w && typeof w === 'object' ? w.status ?? null : w ?? null
}

/**
 * Whether the work an Element waits on is moving towards handing over, so
 * the waiting Element will start: it is handed over (review, done) or being
 * worked on (in progress); or it is to do and handed to this dispatcher,
 * and what it waits on is moving in turn, followed down the chain. Anything
 * else — blocked, cancelled, backlog, unknown, or to do but handed to no one
 * here — has stopped. A cycle counts as stopped. Pure.
 * @param {string|null|{ id: string, status: string|null }} w
 * @param {Map<string, { waitsOn?: unknown[] }>} handed  the Elements this dispatcher starts, by id
 * @param {Map<string, boolean>} memo
 */
export function moving(w, handed, memo = new Map()) {
  const status = statusOf(w)
  if (handedOver(status) || status === 'in_progress') return true
  if (status !== 'todo') return false
  const id = w && typeof w === 'object' ? w.id : null
  const next = id ? handed.get(id) : undefined
  if (!next) return false
  if (memo.has(id)) return memo.get(id)
  memo.set(id, false) // a cycle reads as stopped
  const ok = (next.waitsOn ?? []).every((x) => moving(x, handed, memo))
  memo.set(id, ok)
  return ok
}

/** Whether an Element that is waited on has handed its work over. Pure. */
export function handedOver(status) {
  return status === 'review' || status === 'done'
}

/** The prompt file an Element's session starts with. Pure. */
export function promptFileFor(el) {
  const labels = el.labels ?? []
  if (labels.includes(SIMULATE_LABEL)) return 'simulate.md'
  if (labels.includes(SIM_REVIEW_LABEL)) return 'sim-review.md'
  if (labels.includes(BUILD_LABEL)) return 'build.md'
  return 'implement.md'
}

/**
 * Whether a worktree an earlier session left for this Element can be moved
 * to today's origin/main: nothing in it is that session's own work (no
 * uncommitted change, no commit origin/main lacks). A reopened Element then
 * runs on the code that reopened it, not on the code of its first attempt.
 * Pure.
 * @param {{ dirty: boolean, ahead: number }} state
 */
export function canRefreshWorktree({ dirty, ahead }) {
  return !dirty && ahead === 0
}

/** The worktree directory and lease holder for an Element. `agent-` is the
 *  prefix `npm run sync` cleans up. Pure. */
export function sessionName(el) {
  const id = String(el.display_id || el.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return `agent-${id}`
}

/** The instruction a session starts with. Pure. */
export function implementPrompt(el, template) {
  return template
    .replaceAll('{{display_id}}', el.display_id || el.id)
    .replaceAll('{{element_id}}', el.id)
    .replaceAll('{{title}}', el.title ?? '')
}

// ── Board ────────────────────────────────────────────────────────────────────

function loadEnv() {
  let url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    for (const candidate of [join(REPO, 'web/.env.local'), join(REPO, '../../../web/.env.local')]) {
      let text
      try { text = readFileSync(candidate, 'utf8') } catch { continue }
      for (const line of text.split('\n')) {
        const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/)
        if (!m) continue
        if (!url && (m[1] === 'SUPABASE_URL' || m[1] === 'NEXT_PUBLIC_SUPABASE_URL')) url = m[2]
        if (!key && m[1] === 'SUPABASE_SERVICE_ROLE_KEY') key = m[2]
      }
      if (url && key) break
    }
  }
  if (!url || !key) {
    console.error('FATAL     dispatch cannot reach the board — SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found')
    process.exit(2)
  }
  return { url: url.replace(/\/$/, ''), key }
}

function board({ url, key }) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  return {
    async get(path) {
      const res = await fetch(`${url}/rest/v1/${path}`, { headers })
      if (!res.ok) throw new Error(`${path.split('?')[0]}: ${res.status} ${await res.text()}`)
      return res.json()
    },
    async insert(table, row) {
      const res = await fetch(`${url}/rest/v1/${table}`, { method: 'POST', headers, body: JSON.stringify(row) })
      if (!res.ok) throw new Error(`${table}: ${res.status} ${await res.text()}`)
    },
  }
}

async function control(db) {
  const { control: row, space } = await devSpace(db.get)
  return { paused: !!row?.paused, max: Number(row?.max_concurrent ?? 3), space }
}

async function candidates(db, space) {
  const rows = await db.get(
    'elements?select=id,display_id,title,status,labels,claimed_by,claim_expires_at,phase_id,created_at,'
    + 'objects!elements_object_id_fkey!inner(activity_space_id),element_assignees(role,workers(ai_config)),'
    + 'waits:element_edges!element_edges_to_element_fkey(edge_type,blocker:elements!element_edges_from_element_fkey(id,status))'
    + `&objects.activity_space_id=eq.${space}&labels=cs.${encodeURIComponent(JSON.stringify([DISPATCH_LABEL]))}&status=in.(todo,in_progress)`,
  )
  return rows.map((r) => ({
    ...r,
    runners: (r.element_assignees ?? [])
      .filter((a) => a.role !== 'reviewer')
      .map((a) => a.workers?.ai_config?.runner)
      .filter(Boolean),
    waitsOn: (r.waits ?? []).filter((w) => w.edge_type === 'depends_on').map((w) => ({ id: w.blocker?.id ?? null, status: w.blocker?.status ?? null })),
  }))
}

// ── Sessions ─────────────────────────────────────────────────────────────────

const running = new Map() // element id → { name, child }

function lockKey() {
  // The same key singleLease uses, so the session logs sit with the loop's.
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: REPO, encoding: 'utf8' }).trim()
  return createHash('sha256').update(common).digest('hex').slice(0, 16)
}

function prepareWorktree(name) {
  const dir = join(REPO, '.claude/worktrees', name)
  execFileSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: REPO })
  if (!existsSync(dir)) execFileSync('git', ['worktree', 'add', '-q', '--detach', dir, 'origin/main'], { cwd: REPO })
  else {
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
    // A directory whose .git is gone would let git walk up to the primary
    // checkout; never move that one.
    if (realpathOr(git('rev-parse', '--show-toplevel')) !== realpathOr(dir)) {
      // A session there would run its git commands on the primary checkout.
      console.log(`SKIPPED   ${name} — ${dir} is not a worktree of its own; remove it and the Element starts next pass`)
      return null
    } else {
      const state = { dirty: git('status', '--porcelain') !== '', ahead: Number(git('rev-list', '--count', 'origin/main..HEAD')) }
      if (canRefreshWorktree(state)) {
        let branch = ''
        try { branch = git('symbolic-ref', '-q', '--short', 'HEAD') } catch { /* detached */ }
        git('checkout', '-q', '--detach', 'origin/main')
        // The earlier attempt's branch holds no commit of its own; drop it so
        // the retry can cut the same name from today's main (-d refuses if it
        // somehow does hold one).
        // Only a branch a dispatched session cut (claude/…), never main or a person's.
        if (branch.startsWith('claude/')) { try { git('branch', '-q', '-d', branch) } catch { /* kept */ } }
      } else console.log(`KEPT      ${name} — it holds work of its own (${state.dirty ? 'uncommitted changes' : `${state.ahead} commits`}), started as it is`)
    }
  }
  // Copies, not symlinks: turbopack refuses a symlinked node_modules.
  if (!existsSync(join(dir, 'web/node_modules')) && existsSync(join(REPO, 'web/node_modules'))) {
    execFileSync('cp', ['-c', '-R', join(REPO, 'web/node_modules'), join(dir, 'web/node_modules')])
  }
  if (existsSync(join(REPO, 'web/.env.local'))) cpSync(join(REPO, 'web/.env.local'), join(dir, 'web/.env.local'))
  return dir
}

function start(el, db, logKey, dryRun) {
  const name = sessionName(el)
  console.log(`START     ${el.display_id ?? el.id} ${el.title} → ${name}${dryRun ? ' (dry run)' : ''}`)
  if (dryRun) return
  const dir = prepareWorktree(name)
  if (!dir) return
  const prompt = implementPrompt(el, readFileSync(join(REPO, '.claude/ops/prompts', promptFileFor(el)), 'utf8'))
  const log = createWriteStream(join(tmpdir(), `dev-loop-${logKey}-${name}.log`), { flags: 'a' })
  const child = spawn('claude', [
    '-p', prompt,
    '--permission-mode', 'acceptEdits',
    '--allowedTools', ALLOWED_TOOLS.join(','),
    '--output-format', 'stream-json', '--verbose',
  ], { cwd: dir, env: { ...process.env, LOOP_HOLDER: name, LOOP_AGENT: 'Claude' }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.pipe(log)
  child.stderr.pipe(log)
  running.set(el.id, { name, child })
  child.on('exit', (code) => {
    running.delete(el.id)
    console.log(`EXITED    ${el.display_id ?? el.id} → ${name} code ${code}`)
    db.insert('dev_events', {
      source: 'agent', kind: 'agent_exited', ref: el.display_id ?? el.id, title: `${name} exited with ${code}`,
      payload: { element_id: el.id, code },
    }).catch((err) => console.log(`ERROR     could not record the exit: ${err.message}`))
  })
}

async function pass(db, logKey, dryRun) {
  const { paused, max, space } = await control(db)
  if (paused) return
  if (!space) throw new Error('dev_control.activity_space_id is not set')
  const rows = await candidates(db, space)
  const picked = pickDispatchable(rows, { running: new Set(running.keys()), slots: max - running.size, now: Date.now() })
  for (const el of picked) start(el, db, logKey, dryRun)
}

// ── Main ─────────────────────────────────────────────────────────────────────

function realpathOr(p) { try { return realpathSync(p) } catch { return p } }

const isMain = !!process.argv[1] && realpathOr(fileURLToPath(import.meta.url)) === realpathOr(process.argv[1])
if (isMain) {
  const once = process.argv.includes('--once')
  const dryRun = process.argv.includes('--dry-run')
  if (!dryRun && !claimLease('dispatch')) {
    console.log('dispatch is already running on this machine')
    process.exit(0)
  }
  const db = board(loadEnv())
  const logKey = lockKey()
  let failures = 0
  const tick = async () => {
    try { await pass(db, logKey, dryRun); failures = 0 } catch (err) {
      failures += 1
      console.log(`ERROR     ${err.message}`)
    }
  }
  await tick()
  if (!once && !dryRun) {
    const again = () => setTimeout(async () => { await tick(); again() }, pollDelayMs(failures))
    again()
  }
}
