#!/usr/bin/env node
//
// The board, as an event stream.
//
// The database broadcasts every change to elements, element_comments,
// strategy_comments, dev_events and dev_control on the private channel
// ops:board (supabase/migrations/20270312100000_board_listen_broadcast.sql), as
// the row. This listener joins that channel and prints one line per change
// worth waking the loop for. Run it under the Monitor tool and each line becomes
// a notification, which is what makes moving a card on the board a way of giving
// an instruction.
//
// strategy_comments is the downward direction. Everything else here reports what
// execution did; a Initiative comment is where the intent is written, and one that
// names the agent is an order. See ADR 0012.
//
// element_comments carries a second board's worth of traffic once another
// team's is on the same database, and the same naming rule decides what of it
// is ours: COMMENT for the Elements the loop works on in the dev Space, FEEDBACK
// for a comment that names the agent on any other, a person's own work
// included. See elementScope.mjs.
//
// Deliberately dependency-free — it speaks the Phoenix wire protocol over node's
// built-in WebSocket rather than pulling @supabase/supabase-js into an ops
// script that has no other reason to depend on the web app's node_modules.
//
// Usage:
//   node ops/board-listen.mjs
//
// Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment, or
// from web/.env.local if they are not set. The service role is deliberate: the
// listener is not a user and has no session, so RLS would otherwise hand it an
// empty stream. Keep it local — nothing here should ever run in CI.
//
// Safe to start unconditionally. Every session's SessionStart hook runs this,
// and the lease settles which one actually listens.

import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFaultReporter } from './faultReporter.mjs'
import { AGENT_MENTION, classifyElementComment, isLoopElement, isOurElement, resolveElementName, SCOPE_COLUMNS } from './elementScope.mjs'
import { attachLog, claimLease, noteLease } from './singleLease.mjs'
import { devSpaceId, readAll } from './devSpace.mjs'

// Before anything else — before reading a key, before opening a socket. A
// second listener that got as far as connecting would deliver every board
// change twice even if it exited a moment later.
if (!claimLease('board-listen')) process.exit(0)

// Started by a hook rather than by a person. A person who runs this and gets
// nothing deserves to be told why; a hook that fires on every session start
// has no reader for the explanation and would only be adding a line of noise
// to a machine that happens not to have the key.
const HOOK = process.env.LOOP_HOOK === '1'

// Started by a hook there is no terminal to print to, so the holder writes to a
// log file it owns and removes on the way out. Run by hand, stdout is the point
// and nothing is written to disk.
if (HOOK) attachLog('board-listen')

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

// The dev Space, read from dev_control at start. Everything the self-build loop
// cares about hangs off it. What in it is the loop's, and what is a person's own
// work, is isLoopElement's to say.
let DEV_SPACE = null

// Our own comments echo back off the stream. Waking the loop for its own
// writes is how you build a machine that talks to itself forever.
const SELF_AUTHOR = 'Claude'

// What turns a Initiative comment into an order, or an Element comment on a
// foreign board into feedback worth seeing: it names the agent. `AGENT_MENTION`
// is imported from elementScope.mjs — see that file for why plain text, not
// the `mentions` uuid[] column, is the only route that actually works — and is
// shared by both formatStrategyComment (ADR 0012's ORDER) and formatComment
// (el_OPS-030's FEEDBACK) below. One regex, two tables, the same rule.
//
// The mirror of ADR 0010 — an agent's comment reaches only the people it names,
// and a person reaches the agent only by naming it. Without a rule of this
// shape every remark on a Initiative becomes work, and the Initiative stops being
// somewhere you can write "this assumption no longer holds" without that
// sentence turning into a task. A question converted into a to-do is always
// answered "yes, do it".

// ── Config ───────────────────────────────────────────────────────────────────

function loadEnv() {
  let url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!url || !key) {
    for (const candidate of [join(REPO, 'web/.env.local'), join(REPO, '../../../web/.env.local')]) {
      let text
      try {
        text = readFileSync(candidate, 'utf8')
      } catch {
        continue
      }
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
    if (HOOK) process.exit(0)
    console.log('FATAL listener cannot start — SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not found in env or web/.env.local')
    process.exit(1)
  }
  return { url: url.replace(/\/$/, ''), key }
}

const { url: SUPABASE_URL, key: SERVICE_KEY } = loadEnv()
const WS_URL = `${SUPABASE_URL.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${SERVICE_KEY}&vsn=1.0.0`

// ── REST helpers ─────────────────────────────────────────────────────────────

async function rest(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    // Events wait for each other (see `queue`): one answer that never comes
    // must not hold back all that follow.
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`REST ${res.status} ${path}: ${await res.text()}`)
  return res.json()
}

// The last known state of every Element that is the loop's (isLoopElement).
//
// The state cache is not an optimisation, it is the only way to know what
// actually changed. `old_record` carries nothing but the key (the ops:board
// trigger sends no more, to keep each message small) — so comparing against
// it would report every field as having changed on every update, and a status
// edit would announce itself as a status change *and* a priority change *and*
// the element leaving the sprint. Diffing against what we last saw is correct.
const elementState = new Map() // id -> { label, status, priority, phase_id, approval_state }

// approval_state is how a decision reaches the loop: a person answers a
// Decisions Element through the approval workflow, the element_approvals
// trigger copies the verdict onto the row, and that column moving is the
// event (ADR 0015). Without it here, a judgment the loop is waiting for
// arrives on the board and never on the stream.
const TRACKED = ['status', 'priority', 'phase_id', 'approval_state']

function snapshot(row) {
  return {
    label: `${row.display_id} ${truncate(row.title, 60)}`,
    status: row.status,
    priority: row.priority,
    phase_id: row.phase_id ?? null,
    approval_state: row.approval_state ?? null,
  }
}

// Startup only. Re-seeding mid-stream would overwrite the snapshots we diff
// against with the values we are in the middle of being told about, and the
// change would vanish instead of being reported.
async function seedElements() {
  const rows = await readAll(rest, `elements?object.activity_space_id=eq.${DEV_SPACE}`
    + `&select=id,display_id,title,status,priority,phase_id,approval_state,${SCOPE_COLUMNS}`)
  for (const e of rows) {
    if (!isLoopElement(e, DEV_SPACE)) continue
    elementState.set(e.id, snapshot(e))
    loopObjectIds.add(e.object.id)
    foreignElementState.set(e.id, { label: snapshot(e).label, inScope: true, at: Date.now() })
  }
}

// The Objects that hold an Element of the loop: how a Portfolio is its business.
const loopObjectIds = new Set()

// Whether an Element is the loop's, as its row last said, and its label — for
// any Element an event is about, on whatever board. Without the label, `nameOf`
// falls back to a bare uuid prefix: a comment on another team's element read as
// `COMMENT   element:3bced448 — Capt. Hale: …`, which is worse than not
// reporting it — it passed through *and* couldn't be read.
//
// The answer changes while we listen: an AI is assigned, a lease is taken, a
// person takes their work back. Neither shows in the event, so it is asked
// again after a while. An Element that is not ours is asked about sooner, so a
// new one given to an AI a moment later is heard.
//
// An Element that is genuinely gone, or whose row the service role cannot read,
// should not cost one round trip per comment, forever. These grow instead of
// resetting: unbounded in principle, but bounded in practice by how many
// Elements a single long-running process actually sees events on.
const foreignElementState = new Map() // id -> { label, inScope, at }
const unknownElementIds = new Set()
const OURS_FOR_MS = 60_000
const NOT_OURS_FOR_MS = 5_000

async function refreshElementFor(elementId) {
  if (unknownElementIds.has(elementId)) return
  const known = foreignElementState.get(elementId)
  if (known && Date.now() - known.at < (known.inScope ? OURS_FOR_MS : NOT_OURS_FOR_MS)) return
  // Not only those in an Object: a comment naming the agent is read from any.
  const [row] = await rest(`elements?id=eq.${elementId}&select=id,display_id,title,${SCOPE_COLUMNS.replace('!inner', '')}`)
  const inScope = isLoopElement(row, DEV_SPACE)
  if (!row) unknownElementIds.add(elementId)
  else {
    foreignElementState.set(elementId, { label: `${row.display_id} ${truncate(row.title, 60)}`, inScope, at: Date.now() })
    if (inScope) loopObjectIds.add(row.object.id)
  }
  // Not ours any more: its snapshot must not keep answering isOurElement.
  if (!inScope) elementState.delete(elementId)
}

// The decision logic itself — which board a comment is ours to report, and
// what to call it when it is — lives in elementScope.mjs, tested there
// without a socket. `isOurElement` is imported and called directly at its one
// use site in formatComment; `nameOf` wraps `resolveElementName` because it
// has several call sites that read better as a bare name lookup.
function nameOf(elementId) {
  return resolveElementName(elementId, { elementState, foreignElementState })
}

// Initiatives, by id: their name, and whether they are the loop's business.
//
// A Portfolio reaches Execution through strategy_objects, so scope is "holds at
// least one Object with work of the loop's in it".
// Unlike elementState this may be re-read at any time: nothing is diffed
// against it, it only resolves an id to something a person can read.
//
// The scope flags go stale if an Object is attached to a Portfolio mid-session —
// that Portfolio's chatter stays unreported until a restart. Left alone because
// orders are unaffected: an order is reported whatever the scope says, so the
// stale half is the half that only ever costs a line of context.
const strategyState = new Map() // id -> { name, inScope }

async function refreshStrategies() {
  const [strategies, links] = await Promise.all([
    readAll(rest, 'strategies?select=id,name'),
    readAll(rest, `strategy_objects?select=strategy_id,object_id,object:objects!inner(activity_space_id)`
      + `&object.activity_space_id=eq.${DEV_SPACE}`),
  ])
  const inScope = new Set(links.filter((l) => loopObjectIds.has(l.object_id)).map((l) => l.strategy_id))
  strategyState.clear()
  for (const s of strategies) strategyState.set(s.id, { name: s.name, inScope: inScope.has(s.id) })
  unknownStrategyIds.clear()
}

// Same convergence problem as unknownElementIds: a Initiative that is genuinely
// gone (deleted between the write and our read) would otherwise re-read the
// whole table on every comment that mentions it, forever.
const unknownStrategyIds = new Set()

async function refreshStrategiesFor(strategyId) {
  if (unknownStrategyIds.has(strategyId)) return
  await refreshStrategies()
  if (!strategyState.has(strategyId)) unknownStrategyIds.add(strategyId)
}

// ── Event formatting ─────────────────────────────────────────────────────────
//
// One line per event, and only for changes that would alter what the loop does
// next. Title edits and progress ticks are real changes to the row but they are
// not instructions, so they stay off the stream.

function truncate(s, n) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

function formatElement(type, rec) {
  if (type === 'DELETE') {
    const line = elementState.has(rec?.id) ? `DELETED   ${nameOf(rec.id)}` : null
    elementState.delete(rec?.id)
    return line
  }

  // Somebody else's, or a person's own work in the dev Space.
  if (!rec || !isOurElement(rec.id, { elementState, foreignElementState })) return null

  const next = snapshot(rec)
  const prev = elementState.get(rec.id)
  // A new Element told of a moment late (SETTLE_MS) may have moved on since.
  if (type !== 'INSERT' || !prev) elementState.set(rec.id, next)

  if (type === 'INSERT') return `FILED     ${next.label} [${rec.status}/${rec.priority}]`

  // An element we have never seen updating is a gap in our own cache, not news
  // about the board. Now that it is cached the next change reports properly.
  if (!prev) return null

  const lines = []
  for (const field of TRACKED) {
    if (prev[field] === next[field]) continue
    if (field === 'phase_id') {
      lines.push(`SPRINT    ${next.label} ${next.phase_id ? 'pulled into sprint' : 'removed from sprint'}`)
    } else if (field === 'approval_state') {
      // null → pending is the workflow being switched on, not a verdict; it is
      // the loop's own write when it files a decision, so it stays silent.
      // Everything else is an answer, and the answer is the news.
      if (next.approval_state && next.approval_state !== 'pending') {
        lines.push(`DECISION  ${next.label} ${prev.approval_state ?? 'none'} → ${next.approval_state}`)
      }
    } else {
      lines.push(`${field === 'status' ? 'STATUS   ' : 'PRIORITY '} ${next.label} ${prev[field]} → ${next[field]}`)
    }
  }
  return lines.length ? lines.join('\n') : null
}

// An Element comment. The same split as strategy_comments (ADR 0012), applied
// to a second table — COMMENT for the loop's own work, FEEDBACK for a named
// mention on anyone else's, silence otherwise. The decision itself, and why it is
// shaped this way, lives in elementScope.mjs's classifyElementComment, tested
// there without a socket; this is just the wiring, and the label widths.
function formatComment(type, rec) {
  if (type !== 'INSERT' || !rec) return null
  const isOurs = isOurElement(rec.element_id, { elementState, foreignElementState })
  const kind = classifyElementComment({
    authorName: rec.author_name,
    content: rec.content,
    selfAuthor: SELF_AUTHOR,
    isOurs,
  })
  if (!kind) return null
  const who = rec.author_name || 'someone'
  const label = nameOf(rec.element_id)
  // Literal branches, matching formatStrategyComment's ORDER/INITIATIVE style
  // right below — two known values don't need a width lookup and a padEnd.
  if (kind === 'FEEDBACK') return `FEEDBACK  ${label} — ${who}: ${truncate(rec.content, 200)}`
  return `COMMENT   ${label} — ${who}: ${truncate(rec.content, 160)}`
}

// A Initiative comment. Two lines exist here, and the difference between them is
// the whole point of ADR 0012:
//
//   ORDER      — names the agent. Something is being asked for.
//   INITIATIVE — does not. Context; the intent being kept true. Not work.
//
// An order is reported from any Initiative, in scope or not. Scope filtering is
// right for chatter, because chatter on the user's real Initiatives is none of
// our business — but a protocol whose failure mode is silence is a broken
// protocol. Someone who typed the agent's name and got nothing has no way to
// tell a dropped line from an agent that decided not to act. The listener
// reports; what to do with an order aimed at somebody else's board is a
// judgement, and dropping the line removes the chance to make it.
function formatStrategyComment(type, rec) {
  if (type !== 'INSERT' || !rec) return null
  // Our own proposals and reports coming back round. Not news, and the one
  // loop that would never terminate: a proposal quoting an order that named
  // us would otherwise read as a fresh order.
  if (rec.author_name === SELF_AUTHOR) return null

  const initiative = strategyState.get(rec.strategy_id)
  const label = initiative?.name || `initiative:${String(rec.strategy_id).slice(0, 8)}`
  const who = rec.author_name || 'someone'
  const content = rec.content || ''

  if (AGENT_MENTION.test(content)) return `ORDER      ${label} — ${who}: ${truncate(content, 200)}`
  if (!initiative?.inScope) return null
  return `INITIATIVE ${label} — ${who}: ${truncate(content, 160)}`
}

function formatDevEvent(type, rec) {
  if (type !== 'INSERT' || !rec) return null
  const kind = String(rec.kind || 'event').toUpperCase().padEnd(9).slice(0, 9)
  return `${kind} ${truncate(rec.title, 120)}${rec.url ? ` ${rec.url}` : ''}`
}

// As with elements, `old_record` carries only the key,
// so the previous value has to come from what we last saw. Seeded at startup
// from the real row — leaving it null would make the first dev_control write of
// any kind look like a flip, and a write that only touched `note` would then
// announce `RESUMED`, claiming the brake was released when nobody touched it.
let lastPaused = null

function formatControl(type, rec) {
  if (!rec) return null
  const was = lastPaused
  lastPaused = rec.paused
  if (was === rec.paused) return null
  return rec.paused
    ? `PAUSED    loop stopped${rec.note ? ` — ${truncate(rec.note, 100)}` : ''}`
    : `RESUMED   loop released`
}

const HANDLERS = {
  elements: formatElement,
  element_comments: (t, rec) => formatComment(t, rec),
  strategy_comments: formatStrategyComment,
  dev_events: (t, rec) => formatDevEvent(t, rec),
  dev_control: formatControl,
}

// ── Wire ─────────────────────────────────────────────────────────────────────

let ws
let heartbeat
let refCounter = 0
let backoff = 1000
// Open is not subscribed. Until the join is acknowledged the socket carries
// nothing, and that produces exactly the same silence as a board where nobody
// is working — the ambiguity this whole change exists to remove.
let joined = false
// The join's own reply decides; a heartbeat's 'ok' says nothing about it.
let joinRef = null

// Two failure modes, two reporters. A socket that drops and a join the server
// refuses are different problems with different fixes — a refused join is
// usually a key, a dropped socket is usually the network — and they alternate,
// because a refused join is followed by a close which is followed by another
// refused join. One reporter would treat every alternation as a new fault and
// announce it, which is the noise this exists to remove wearing a new hat.
//
// The socket gets a grace window: reconnecting inside the backoff is the
// normal behaviour of a laptop lid, not an outage, and announcing a fault
// nobody needed to know about costs a recovery line too.
const socketFault = createFaultReporter({
  subject: 'ERROR     realtime disconnected',
  restored: 'RECOVERED realtime listening again',
  graceMs: 15_000,
})
const joinFault = createFaultReporter({
  subject: 'FATAL     realtime join refused',
  restored: 'RECOVERED realtime join accepted',
})

// One event at a time, in the order they came: each may have to look something
// up first, and a state compared against the wrong `before` is a wrong line.
let queue = Promise.resolve()
const SETTLE_MS = 3_000

async function report(data, handler, rec, settled = false) {
  // A Portfolio created since startup. Worth one round trip: without the name
  // an order arrives addressed to a uuid, and without the scope every comment
  // on a new Portfolio is silently dropped.
  if (data.table === 'strategy_comments' && rec?.strategy_id && !strategyState.has(rec.strategy_id)) {
    try {
      await refreshStrategiesFor(rec.strategy_id)
    } catch { /* keep the stream alive; the next event retries */ }
  }

  // Whose the Element is, and what it is called. formatComment ignores every
  // type but INSERT, so a lookup for another would be spent on nothing. When
  // it cannot be asked, what was known stands; what was not known is not ours.
  const elementId = data.table === 'elements' && data.type !== 'DELETE' ? rec?.id
    : data.table === 'element_comments' && data.type === 'INSERT' ? rec?.element_id
    : null
  if (elementId) {
    try {
      await refreshElementFor(elementId)
    } catch { /* keep the stream alive; the next event retries */ }
  }

  // A new Element's row comes before who does it. Asked once more, shortly,
  // without keeping the events behind it waiting.
  if (data.table === 'elements' && data.type === 'INSERT' && !settled
      && !isOurElement(elementId, { elementState, foreignElementState })) {
    setTimeout(() => {
      foreignElementState.delete(elementId)
      unknownElementIds.delete(elementId)
      queue = queue.then(() => report(data, handler, rec, true)).catch(() => {})
    }, SETTLE_MS).unref()
    return
  }

  let line
  try {
    line = handler(data.type, rec)
  } catch (err) {
    line = `ERROR     formatting ${data.table} event: ${err.message}`
  }
  if (line) console.log(line)
}

function connect() {
  ws = new WebSocket(WS_URL)

  ws.addEventListener('open', () => {
    // A private channel: Realtime asks the token whether it may join. The
    // service role may; nobody signed in may.
    joinRef = String(++refCounter)
    ws.send(JSON.stringify({
      topic: 'realtime:ops:board',
      event: 'phx_join',
      ref: joinRef,
      payload: {
        config: { broadcast: { self: false }, private: true },
        access_token: SERVICE_KEY,
      },
    }))
    // Phoenix drops a socket that stops talking.
    clearInterval(heartbeat)
    heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', ref: String(++refCounter), payload: {} }))
      }
    }, 25_000)
  })

  ws.addEventListener('message', async (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.data)
    } catch {
      return
    }

    const joinReply = msg.event === 'phx_reply' && msg.topic === 'realtime:ops:board' && msg.ref === joinRef
    if (joinReply && msg.payload?.status === 'ok' && !joined) {
      joined = true
      // Only a join that is accepted resets the wait: a refused one keeps
      // doubling it, so a listener that may not join does not knock every
      // two seconds.
      backoff = 1000
      for (const line of [socketFault.ok(), joinFault.ok()]) if (line) console.log(line)
      noteLease('board-listen', { joinedAt: new Date().toISOString(), state: 'listening', faultSince: null })
    }

    if (joinReply && msg.payload?.status === 'error') {
      // A failed join is silent otherwise — the socket stays open and nothing
      // ever arrives, which is indistinguishable from a quiet board. Said once
      // per episode: a key that has expired refuses every retry, and repeating
      // it per retry is how the watch gets muted.
      const line = joinFault.fault(truncate(JSON.stringify(msg.payload.response), 200))
      if (line) console.log(line)
      noteState()
      // Realtime keeps the socket open after refusing the join; closing it
      // makes the reconnect (with its backoff) ask again.
      ws.close()
      return
    }
    if (msg.event !== 'broadcast' || msg.payload?.event !== 'change') return

    // One message per statement: {table, operation, rows: [{record, old_record}]}.
    const sent = msg.payload?.payload
    if (!sent?.table || !Array.isArray(sent.rows)) return
    const handler = HANDLERS[sent.table]
    if (!handler) return
    for (const row of sent.rows) {
      const data = { table: sent.table, type: sent.operation, record: row.record ?? {}, old_record: row.old_record ?? {} }
      // On DELETE the new record is empty and the key lives in old_record.
      const rec = data.record && Object.keys(data.record).length ? data.record : data.old_record
      queue = queue.then(() => report(data, handler, rec)).catch(() => {})
    }
  })

  // The close event that follows carries the code, which is the part worth
  // reporting; this one carries `undefined` on node and would only ever add a
  // second line saying `unknown` beside the first.
  ws.addEventListener('error', () => {})

  ws.addEventListener('close', (e) => {
    clearInterval(heartbeat)
    joined = false
    // Reconnect quietly, but never silently give up — a listener that has
    // stopped listening looks exactly like a board where nothing is happening.
    // The retry delay stays out of the reported text: it changes on every
    // attempt, and a message that changes is a fault that never repeats.
    backoff = Math.min(backoff * 2, 60_000)
    const line = socketFault.fault(`code ${e.code}`)
    if (line) console.log(line)
    noteState()
    setTimeout(connect, backoff)
  })
}

// What this holder is doing, for `loop-report.mjs` to read back. Written on
// every transition including the suppressed ones: a listener that has gone
// quiet because it cannot connect must not read as a listener watching a quiet
// board, or the silence has just moved somewhere harder to see.
function noteState() {
  const down = socketFault.status() || joinFault.status()
  if (down) {
    noteLease('board-listen', { state: `down for ${down.for} — ${truncate(down.message, 100)}`, faultSince: down.since })
    return
  }
  noteLease('board-listen', { state: joined ? 'listening' : 'connecting', faultSince: null })
}

// ── Start ────────────────────────────────────────────────────────────────────

try {
  DEV_SPACE = await devSpaceId(SUPABASE_URL, SERVICE_KEY)
  await seedElements()
  await refreshStrategies()
  const [control] = await rest('dev_control?id=eq.1&select=paused')
  lastPaused = control?.paused ?? null
} catch (err) {
  console.log(`FATAL     cannot read the board: ${err.message}`)
  process.exit(1)
}

// Refreshed on a timer as well as on state changes: a holder that is alive but
// wedged still moves `seenAt`, one that has died stops moving it. The lock it
// already owns is where that goes, so nothing new has to exist to be asked.
setInterval(noteState, 60_000).unref()

connect()
