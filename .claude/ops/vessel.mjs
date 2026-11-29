#!/usr/bin/env node
//
// The vessel loop's own writes to the board (vessel/README.md).
//
// A simulation session files what it found, and the next simulation, as
// Elements in the Object 'Sustainment — 器' of the dev Domain. A headless
// session has no SQL connector, so this is the one place the loop creates
// Elements; it writes them the way the clayware skill says an Element is
// written (the row, element_objects, element_assignees).
//
//   gap       labels vessel + dispatch, high, assigned to the Claude Code runner
//   sim       labels simulate + dispatch, low, assigned to the Claude Code runner
//   decision  label decision, an approval for the Space's owner (reviewer,
//             notified); never dispatched, and not counted as loop work
//   console   label console, a console screen for a session with a person and
//             a browser to build; never dispatched (vessel/README.md「コンソール」)
//
// A dispatched session ends its Element here too: lease.mjs release only
// drops the lease, and an Element left in_progress with 'dispatch' would be
// started again. Every command acts only on Elements of this Object, so a
// display_id shared with another Space never reaches it.
//
// Usage (from anywhere in the repo):
//   node .claude/ops/vessel.mjs open
//   node .claude/ops/vessel.mjs show <display_id>
//   node .claude/ops/vessel.mjs recheck
//   node .claude/ops/vessel.mjs file --kind gap|sim|decision|console --title "…" --file body.md [--hold]
//   node .claude/ops/vessel.mjs go|done|block|reopen|checked <display_id>
//
// `show` prints an Element's title, state, description and comments: the
// one way a headless session reads what it was handed (the MCP tools it may
// be offered are named after whichever server is connected, so a permission
// list cannot be relied on to match). `open` lists what is not done or
// cancelled; `recheck` the closed gaps the
// next simulation still has to try again. `--hold` files without the
// dispatch label; `go` adds it. `done` and `block` take the dispatch label
// off (closing a gap marks it for re-check); `reopen` puts the Element back to
// todo with it; `checked` takes the re-check mark off. None of them touches a
// decision.

import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, readBody } from './lease.mjs'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The Object the gaps and decisions live in: objects.gaps of vessel/loop.json. */
export const VESSEL_OBJECT = '器の欠け'

/** Pure. The gap Object's id from vessel/loop.json's text, or null. */
export function gapObjectId(loopJsonText) {
  try {
    const id = JSON.parse(loopJsonText)?.objects?.gaps
    return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null
  } catch {
    return null
  }
}
export const KINDS = ['gap', 'sim', 'decision', 'console']

// ── Pure ─────────────────────────────────────────────────────────────────────

/**
 * The row an Element of this kind starts as, without its ids. Pure.
 * @param {'gap'|'sim'|'decision'|'console'} kind
 * @param {{ title: string, description: string, hold?: boolean }} input
 */
export function elementFor(kind, { title, description, hold = false }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`)
  const t = title.trim()
  if (!t) throw new Error('a title is required')
  if (kind === 'decision') {
    return {
      title: t, description, status: 'todo', priority: 'high',
      labels: ['decision'], is_approval: true, approval_state: 'pending',
    }
  }
  if (kind === 'console') return { title: t, description, status: 'todo', priority: 'medium', labels: ['console'] }
  const label = kind === 'gap' ? 'vessel' : 'simulate'
  return {
    title: t, description, status: 'todo', priority: kind === 'gap' ? 'high' : 'low',
    labels: hold ? [label] : [label, 'dispatch'],
  }
}

export const MOVES = ['go', 'done', 'block', 'reopen', 'checked']

/** A closed gap the next simulation has not re-checked yet. */
export const RECHECK_LABEL = 'recheck'

/**
 * What a move writes to an Element with these labels. Pure.
 *
 * Closing a gap marks it 'recheck', and the next simulation takes the mark
 * off once it has tried the gap's condition again (`checked`, or `reopen`
 * for a △). The mark is on the work itself, so which gaps are still to be
 * re-checked does not depend on timestamps or on the order things closed.
 *
 * @param {'go'|'done'|'block'|'reopen'|'checked'} move
 * @param {string[] | null} labels
 */
export function moveFor(move, labels) {
  const current = labels ?? []
  // A decision is a person's to make: the loop never dispatches or closes one.
  if (current.includes('decision')) throw new Error('a decision is decided by a person, not moved by the loop')
  if (current.includes('console') && (move === 'go' || move === 'reopen')) throw new Error('a console screen is built in a session with a person, not dispatched')
  const base = current.filter((l) => l !== 'dispatch' && l !== RECHECK_LABEL)
  const keepRecheck = current.includes(RECHECK_LABEL) ? [RECHECK_LABEL] : []
  if (move === 'go') return { labels: [...base, ...keepRecheck, 'dispatch'] }
  if (move === 'done') return { status: 'done', progress: 100, labels: base.includes('vessel') ? [...base, RECHECK_LABEL] : base }
  if (move === 'block') return { status: 'blocked', labels: base }
  if (move === 'reopen') return { status: 'todo', labels: [...base, 'dispatch'] }
  if (move === 'checked') return { labels: base }
  throw new Error(`unknown move: ${move}`)
}

/**
 * An Element and its comments as text, oldest comment first. Pure.
 * @param {{ display_id: string|null, title: string, status: string, priority: string|null, labels: string[]|null,
 *   description: string|null }} el
 * @param {Array<{ created_at: string, author_name: string|null, content: string }>} comments
 */
export function showText(el, comments) {
  const head = [
    `# ${el.display_id ?? ''} ${el.title}`.trim(),
    `status: ${el.status} / priority: ${el.priority ?? '-'} / labels: ${(el.labels ?? []).join(', ') || '-'}`,
    '',
    el.description?.trim() || '(no description)',
  ]
  const body = comments.length === 0 ? ['', '## Comments', '', '(none)'] : ['', '## Comments', ...comments.flatMap((c) => [
    '', `### ${c.created_at} — ${c.author_name ?? 'unknown'}`, '', c.content.trim(),
  ])]
  return [...head, ...body].join('\n')
}

/** One line for `open`. Pure. */
export function openLine(r) {
  const labels = (r.labels ?? []).join(',')
  const held = r.claimed_by ? ` held:${r.claimed_by}` : ''
  return `${r.display_id ?? r.id}\t${r.status}\t[${labels}]${held}\t${r.title}`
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
    console.error('FATAL     vessel cannot reach the board — SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found')
    process.exit(2)
  }
  return { url: url.replace(/\/$/, ''), key }
}

function board() {
  const { url, key } = loadEnv()
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  const call = async (method, path, body, prefer) => {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      method, headers: prefer ? { ...headers, Prefer: prefer } : headers, body: body ? JSON.stringify(body) : undefined,
    })
    if (!res.ok) throw new Error(`${method} ${path.split('?')[0]}: ${res.status} ${await res.text()}`)
    return res.status === 204 ? null : res.json()
  }
  return {
    get: (path) => call('GET', path),
    insert: (table, row) => call('POST', table, row, 'return=representation'),
    patch: (table, query, row) => call('PATCH', `${table}?${query}`, row, 'return=minimal'),
    remove: (table, query) => call('DELETE', `${table}?${query}`, undefined, 'return=minimal'),
  }
}

/** The vessel Object, the Claude Code runner and the Space's owner. */
async function context(db) {
  const [control] = await db.get('dev_control?id=eq.1&select=domain_id,domain:domains(activity_space_id)')
  if (!control?.domain_id) throw new Error('dev_control.domain_id is not set')
  const space = control.domain.activity_space_id
  let loopText = ''
  try { loopText = readFileSync(join(REPO, 'vessel/loop.json'), 'utf8') } catch { /* checked below */ }
  const gapsId = gapObjectId(loopText)
  if (!gapsId) throw new Error('vessel/loop.json has no objects.gaps (the gap Object\'s id)')
  const [object] = await db.get(`objects?id=eq.${gapsId}&select=id,domain:domains!objects_domain_id_fkey(activity_space_id)`)
  if (!object || object.domain?.activity_space_id !== space) throw new Error(`the gap Object ${gapsId} is not in the dev Space`)
  const workers = await db.get(`workers?activity_space_id=eq.${space}&type=eq.ai_agent&select=id,ai_config`)
  // The loop's builder fixes the gaps (vessel/README.md); any Claude Code runner otherwise.
  const runner = workers.find((w) => w.ai_config?.runner === 'claude-code' && w.ai_config?.role === 'builder')
    ?? workers.find((w) => w.ai_config?.runner === 'claude-code')
  if (!runner) throw new Error('no Worker with ai_config.runner = claude-code in the dev Space')
  const [owner] = await db.get(`activity_space_members?activity_space_id=eq.${space}&role=eq.owner&select=user_id`)
  const [human] = owner ? await db.get(`workers?user_id=eq.${owner.user_id}&type=eq.human&select=id`) : []
  return { objectId: object.id, runnerId: runner.id, ownerUserId: owner?.user_id ?? null, ownerWorkerId: human?.id ?? null }
}

/** An Element of the vessel Object by display_id. */
async function vesselElement(db, objectId, ref) {
  const [el] = await db.get(`elements?object_id=eq.${objectId}&display_id=eq.${encodeURIComponent(ref)}&select=id,display_id,labels,status`)
  if (!el) throw new Error(`not found in '${VESSEL_OBJECT}': ${ref}`)
  return el
}

async function cmdOpen(db) {
  const { objectId } = await context(db)
  const rows = await db.get(`elements?object_id=eq.${objectId}&status=not.in.(done,cancelled)`
    + '&select=id,display_id,title,status,labels,claimed_by&order=created_at.asc')
  for (const r of rows) console.log(openLine(r))
  if (rows.length === 0) console.log('(nothing open)')
}

async function cmdShow(db, ref) {
  const { objectId } = await context(db)
  const [el] = await db.get(`elements?object_id=eq.${objectId}&display_id=eq.${encodeURIComponent(ref)}`
    + '&select=id,display_id,title,status,priority,labels,description')
  if (!el) throw new Error(`not found in '${VESSEL_OBJECT}': ${ref}`)
  const comments = await db.get(`element_comments?element_id=eq.${el.id}&select=created_at,author_name,content&order=created_at.asc`)
  console.log(showText(el, comments))
}

async function cmdRecheck(db) {
  const { objectId } = await context(db)
  const rows = await db.get(`elements?object_id=eq.${objectId}&status=eq.done`
    + `&labels=cs.${encodeURIComponent(JSON.stringify([RECHECK_LABEL]))}`
    + '&select=id,display_id,title,status,labels,claimed_by&order=created_at.asc')
  for (const r of rows) console.log(openLine(r))
  if (rows.length === 0) console.log('(nothing to re-check)')
}

async function cmdFile(db, args) {
  const kind = String(args.kind ?? '')
  const title = typeof args.title === 'string' ? args.title : ''
  const description = readBody(args) ?? ''
  const row = elementFor(kind, { title, description, hold: args.hold === true })
  const ctx = await context(db)
  // Everything that can fail before the row exists is checked first, and a
  // failure after it takes the row back: a half-filed gap with no assignee
  // would sit in `open` and never be picked up.
  // A console screen gets no assignee: without the Claude Code runner the
  // dispatcher never picks it, even if someone adds a dispatch label by hand.
  const assignee = kind === 'decision' ? { worker_id: ctx.ownerWorkerId, role: 'reviewer' }
    : kind === 'console' ? null
    : { worker_id: ctx.runnerId, role: 'assignee' }
  if (assignee && !assignee.worker_id) throw new Error('the Space owner has no human Worker to decide this')
  const [el] = await db.insert('elements', { ...row, object_id: ctx.objectId })
  try {
    await db.insert('element_objects', { element_id: el.id, object_id: ctx.objectId, is_primary: true })
      .catch((err) => { if (!/duplicate|23505/.test(err.message)) throw err })
    if (assignee) await db.insert('element_assignees', { element_id: el.id, ...assignee })
  } catch (err) {
    await db.remove('elements', `id=eq.${el.id}`).catch(() => {})
    throw err
  }
  const [filed] = await db.get(`elements?id=eq.${el.id}&select=display_id`)
  const ref = filed?.display_id ?? el.id
  if (kind === 'decision' && ctx.ownerUserId) {
    await db.insert('notifications', {
      recipient_id: ctx.ownerUserId, kind: 'approval_requested', actor_name: 'Claude',
      element_id: el.id, object_id: ctx.objectId, title: `判断が必要です: ${row.title}`,
    }).catch((err) => console.error(`WARN      the decision is filed but not notified: ${err.message}`))
  }
  console.log(`FILED     ${ref}\t${kind}\t${row.title}`)
}

async function cmdMove(db, move, ref) {
  const { objectId } = await context(db)
  const el = await vesselElement(db, objectId, ref)
  await db.patch('elements', `id=eq.${el.id}`, { ...moveFor(move, el.labels), updated_at: new Date().toISOString() })
  console.log(`${move.toUpperCase().padEnd(10)}${el.display_id}`)
}

// ── Main ─────────────────────────────────────────────────────────────────────

function realpathOr(p) { try { return realpathSync(p) } catch { return p } }

const isMain = !!process.argv[1] && realpathOr(fileURLToPath(import.meta.url)) === realpathOr(process.argv[1])
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const cmd = args._[0]
  const run = cmd === 'open' ? (db) => cmdOpen(db)
    : cmd === 'show' && args._[1] ? (db) => cmdShow(db, args._[1])
    : cmd === 'recheck' ? (db) => cmdRecheck(db)
    : cmd === 'file' ? (db) => cmdFile(db, args)
    : MOVES.includes(cmd) && args._[1] ? (db) => cmdMove(db, cmd, args._[1])
    : null
  if (!run) {
    console.error('usage: vessel.mjs open | show <display_id> | recheck | file --kind gap|sim|decision|console --title "…" --file body.md [--hold] | go|done|block|reopen|checked <display_id>')
    process.exit(2)
  }
  run(board()).catch((err) => {
    console.error(`ERROR     ${err.message}`)
    process.exit(1)
  })
}
