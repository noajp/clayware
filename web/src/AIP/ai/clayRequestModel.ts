import { createdOf } from './copilotSteps';
import { toolVerb } from './copilotFiles';
import type { CreatedEntity } from './useClaywareCopilot';

// What a person asked the Agent, and how far it got — the Inbox's reading of a
// run. A Copilot session is one run holding many turns: each 'message'
// step opens a request and the steps after it, up to the next message,
// are its work. Any other run is one request whose words are its prompt.
// The work is told the way a person would tell it: every look-up between
// two writes is one "looked up" line, each write is its own line with
// what it made, and a call that failed is a line only when no later call
// of the same tool went through. Approvals and questions the run is still
// waiting on are the request's "waiting on you". Pure.

export interface ClayRunRow {
  id: string;
  mode: string;
  status: string;
  prompt: string | null;
  summary: string | null;
  error: string | null;
  element_id: string | null;
  ai_session_id: string | null;
  created_at: string;
}

export interface ClayStepRow {
  run_id: string;
  idx: number;
  type: string;
  title: string;
  detail: string | null;
  created_at: string;
}

/** An approval or a question the run still waits on. */
export interface ClayAsk {
  kind: 'approval' | 'question';
  id: string;
  run_id: string;
  text: string;
  created_at: string;
}

export type ClayLine =
  | { kind: 'looked'; tools: string[]; count: number }
  | { kind: 'wrote'; tool: string; count: number; created: CreatedEntity[] }
  | { kind: 'failed'; tool: string };

export type ClayRequestState = 'working' | 'waiting' | 'done' | 'failed';

export interface ClayRequest {
  /** `${runId}:${idx of the opening step}` — stable while the run grows. */
  key: string;
  runId: string;
  sessionId: string | null;
  elementId: string | null;
  asked: string;
  at: string;
  lines: ClayLine[];
  /** The Agent's last words for this request, when it answered. */
  reply: string | null;
  waiting: ClayAsk[];
  state: ClayRequestState;
  /** When anything last happened on it — the list's order. */
  updatedAt: string;
}

const WORKING = new Set(['queued', 'running']);
const FAILED = new Set(['failed', 'paused']);
const TOOL_TYPES = new Set(['action', 'write', 'error', 'pull_request']);
/** The engine's own server-side steps, recorded under their display line
 *  (copilotToolCards.ts): all of them read. */
const SERVER_READS = ['Web 検索', 'Web ページ', '検索結果を絞り込み', '道具を探す'];
/** Names that change something even where the shared verb reads them as a
 *  read (it falls back to Reading for any name it does not know). */
const WRITES = /^(write|remember|log|report|claim|release|ingest|assert|confirm|correct|reverse|propose|start|bulk|toggle|set|update|create|add|delete|remove|move|link|unlink)/i;

/** Whether a call only read: those fold into one "looked up" line. */
export function isReadTool(tool: string, input?: Record<string, unknown>): boolean {
  if (SERVER_READS.some((p) => tool.startsWith(p))) return true;
  if (WRITES.test(tool)) return false;
  return toolVerb(tool, input) === 'Reading';
}

/** The step detail's call input and what it created, when it is the
 *  engine's JSON; anything else is a bare row. */
function parsed(step: ClayStepRow): { input?: Record<string, unknown>; created: CreatedEntity[] } {
  try {
    const value = JSON.parse(step.detail ?? '') as { input?: Record<string, unknown> } | null;
    if (!value || typeof value !== 'object') return { created: [] };
    return { input: value.input && typeof value.input === 'object' ? value.input : undefined, created: createdOf(value) ?? [] };
  } catch {
    return { created: [] };
  }
}

/** The lines a request's tool steps tell, in order. */
export function linesOf(steps: readonly ClayStepRow[]): ClayLine[] {
  const tools = steps.filter((s) => TOOL_TYPES.has(s.type));
  const lines: ClayLine[] = [];
  tools.forEach((step, i) => {
    const tool = step.title;
    if (step.type === 'error') {
      // A retry that went through tells the story; the failure does not,
      // and the same failure twice is one line.
      const recovered = tools.slice(i + 1).some((later) => later.type !== 'error' && later.title === tool);
      const told = lines.some((l) => l.kind === 'failed' && l.tool === tool);
      if (!recovered && !told) lines.push({ kind: 'failed', tool });
      return;
    }
    const last = lines[lines.length - 1];
    const { input, created } = parsed(step);
    if (step.type === 'action' && isReadTool(tool, input)) {
      if (last?.kind === 'looked') {
        last.count += 1;
        if (!last.tools.includes(tool)) last.tools.push(tool);
      } else lines.push({ kind: 'looked', tools: [tool], count: 1 });
      return;
    }
    if (last?.kind === 'wrote' && last.tool === tool) {
      last.count += 1;
      for (const c of created) if (!last.created.some((x) => x.kind === c.kind && x.id === c.id)) last.created.push(c);
    } else lines.push({ kind: 'wrote', tool, count: 1, created });
  });
  return lines;
}

function replyOf(steps: readonly ClayStepRow[]): string | null {
  const replies = steps.filter((s) => s.type === 'reply' || s.type === 'result');
  const last = replies[replies.length - 1];
  const text = (last?.detail ?? last?.title ?? '').trim();
  return text || null;
}

/** The requests one run holds, oldest first. */
export function requestsOfRun(run: ClayRunRow, steps: readonly ClayStepRow[], asks: readonly ClayAsk[]): ClayRequest[] {
  const ordered = [...steps].filter((s) => s.run_id === run.id).sort((a, b) => a.idx - b.idx);
  const mine = asks.filter((a) => a.run_id === run.id);
  const opens = ordered.filter((s) => s.type === 'message');
  // A run with no message step is one request: its prompt is what was asked.
  const turns: { open: ClayStepRow | null; steps: ClayStepRow[] }[] = opens.length === 0
    ? [{ open: null, steps: ordered }]
    : opens.map((open, i) => {
      const next = opens[i + 1];
      return { open, steps: ordered.filter((s) => s.idx > open.idx && (!next || s.idx < next.idx)) };
    });
  return turns.map((turn, i) => {
    const latest = i === turns.length - 1;
    const start = turn.open?.created_at ?? run.created_at;
    const end = turns[i + 1]?.open?.created_at ?? null;
    const waiting = mine.filter((a) => a.created_at >= start && (end === null || a.created_at < end));
    const lines = linesOf(turn.steps);
    const reply = replyOf(turn.steps);
    const state: ClayRequestState = waiting.length > 0 ? 'waiting'
      : latest && WORKING.has(run.status) ? 'working'
      : (latest && FAILED.has(run.status) && !reply) || (!reply && lines[lines.length - 1]?.kind === 'failed') ? 'failed'
      : 'done';
    const times = [start, ...turn.steps.map((s) => s.created_at), ...waiting.map((a) => a.created_at)];
    return {
      key: `${run.id}:${turn.open?.idx ?? 0}`,
      runId: run.id,
      sessionId: run.ai_session_id,
      elementId: run.element_id,
      asked: (turn.open?.detail ?? turn.open?.title ?? run.prompt ?? run.summary ?? '').trim(),
      at: start,
      lines,
      reply: reply ?? (latest && opens.length === 0 ? run.summary : null),
      waiting,
      state,
      updatedAt: times.reduce((a, b) => (b > a ? b : a)),
    };
  });
}

/** Whether a request belongs in the Inbox: it made something, waits on a
 *  person, is still working, or failed. A conversation that only read and
 *  answered stays in the Agent screen. */
export function worthListing(request: ClayRequest): boolean {
  if (!request.asked) return false;
  if (request.state !== 'done') return true;
  return request.lines.some((l) => l.kind === 'wrote');
}

/** Every listed request across runs, the most recently active first, and
 *  those waiting on the person ahead of the rest. */
export function inboxRequests(runs: readonly ClayRunRow[], steps: readonly ClayStepRow[], asks: readonly ClayAsk[]): ClayRequest[] {
  const all = runs.flatMap((run) => requestsOfRun(run, steps, asks)).filter(worthListing);
  return all.sort((a, b) => {
    const wa = a.state === 'waiting' ? 0 : 1;
    const wb = b.state === 'waiting' ? 0 : 1;
    if (wa !== wb) return wa - wb;
    return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  });
}

const SERVICES: Record<string, string> = {
  gmail: 'Gmail', gdrive: 'Google Drive', googledrive: 'Google Drive', github: 'GitHub', slack: 'Slack',
  linear: 'Linear', asana: 'Asana', notion: 'Notion', microsoft: 'Microsoft 365', outlook: 'Outlook',
};

/** The Agent's answer as plain reading text: Markdown's marks dropped, its
 *  lines kept. */
export function plainReply(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[ \t]*[-*][ \t]+/gm, '・')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A translatable message and its values (I18nProvider's t). */
export interface ClayText { message: string; values?: Record<string, string | number> }

/** What a tool works on, for the line that tells it; null when the name
 *  says nothing a person would recognise. */
export function thingOf(tool: string): string | null {
  // A connected service's tool: "<service>_<connection>_<operation>".
  const service = /^([a-z][a-z0-9]*)_[0-9a-f]{3,}_/.exec(tool)?.[1];
  if (service) return SERVICES[service] ?? service.charAt(0).toUpperCase() + service.slice(1);
  const rules: [RegExp, string][] = [
    [/Subelement/, 'Sub-elements'], [/Element/, 'Elements'], [/Object/, 'Objects'],
    [/Initiative|Strategy|Intent|Portfolio|Vision/, 'Portfolios'], [/Note/, 'Notes'], [/File/, 'Files'],
    [/Harness/, 'Harnesses'], [/^tableData|Table/, 'Tables'], [/Comment/, 'Comments'], [/^remember|^recall|Memory/, 'Memories'],
    [/Connection/, 'Connections'], [/Sustainment/, 'Sustainments'], [/Dependenc/, 'Dependencies'],
    [/Assignee|Worker/, 'Members'], [/Label/, 'Labels'], [/Progress|Activity|History/, 'Progress'],
    [/^Web |^web|fetch/i, 'The web'],
  ];
  return rules.find(([re]) => re.test(tool))?.[1] ?? null;
}

/** The line's heading: what the Agent did, as a person would say it. */
export function lineTitle(line: ClayLine): ClayText {
  if (line.kind === 'looked') {
    const things = [...new Set(line.tools.map(thingOf).filter((x): x is string => x !== null))];
    return things.length ? { message: 'Looked up {things}', values: { things: things.join(', ') } } : { message: 'Looked things up' };
  }
  const thing = thingOf(line.tool);
  if (line.kind === 'failed') return thing ? { message: 'Couldn’t finish: {thing}', values: { thing } } : { message: 'Couldn’t finish: {thing}', values: { thing: line.tool } };
  if (/^remember/.test(line.tool)) return { message: 'Kept a memory' };
  if (/Comment/.test(line.tool)) return { message: 'Commented' };
  if (/^tableData/.test(line.tool)) return { message: 'Recorded in a table' };
  if (/^logProgress/.test(line.tool)) return { message: 'Logged progress' };
  if (/^reportOutcome/.test(line.tool)) return { message: 'Reported the outcome' };
  const verb = toolVerb(line.tool);
  const message = verb === 'Deleting' ? 'Deleted {thing}' : verb === 'Creating' || /^write/.test(line.tool) ? 'Made {thing}' : 'Updated {thing}';
  return { message, values: { thing: thing ?? line.tool } };
}

/** How often the requests read may be woken by a realtime ping. A
 *  conversation's run pings on every step it writes, and one read is
 *  four queries (runs, steps, approvals, questions), so pings are
 *  gathered: the first reads at once, the rest of the window ride
 *  one trailing read. */
const REQUEST_PING_GAP_MS = 15_000;

/** Pure. When a ping may read the requests again: 0 at once, else
 *  the wait until the gap since the last ping-read has passed. */
export function requestPingDelayMs(lastReadAt: number, now: number): number {
  return Math.max(0, lastReadAt + REQUEST_PING_GAP_MS - now);
}

/** Pure. The requests read's fallback interval — a safety net, not
 *  the mechanism. A conversation run's steps and state, and the
 *  notifications work leaves, arrive as pings (userStream.ts), and
 *  the channel rejoining reads everything again. What no ping
 *  covers is a delegated Element run and the approval and question
 *  rows themselves, so work in motion is re-read once a minute;
 *  at rest only a run begun elsewhere without a conversation step
 *  or a notification can be missing, and five minutes bounds that
 *  for four queries. */
export function clayRequestsIntervalMs(requests: readonly Pick<ClayRequest, 'state'>[]): number {
  return requests.some((r) => r.state === 'working' || r.state === 'waiting') ? 60_000 : 300_000;
}
