import { isStopStep } from './runStop';
import type {
  ChatPlanStep, ChatQuestionRef, ChatStartProposal, CopilotConnectionProposal,
  CopilotCredentialAsk, CopilotMessage, CreatedEntity, DeletedBatch, ToolEvent,
} from './useClaywareCopilot';

// A Copilot turn in progress, read from its run's steps — the live
// display while the Agent works, before the kept conversation carries the
// settled turn. The chat driver writes the steps (clay): the
// person's 'message', a step per tool result (its title the tool, its
// detail a JSON of the call's input, the result's rows or error, and
// what the call created when it created Clayware entities),
// 'draft' steps holding the answer as it grows, 'reply' steps for
// each stretch of finished words, a 'connection_request' step per
// connection proposal, a 'credential_request' step per credential
// capture the proposal created, and a 'pull_request' step for a
// coding run's published PR (its detail is the created record).
// Pure.

export interface CopilotStepRow { type: string; title: string; detail: string | null }

/** A turn in progress, in the order it happened: a run of tool calls
 *  (`from`..`to`, indices into its tool events), or a stretch of the Agent's
 *  words. The last words block is the growing draft (`writing`). */
export type TurnBlock =
  | { kind: 'tools'; from: number; to: number }
  | { kind: 'words'; text: string; writing?: boolean };

const TOOL_STEP_TYPES = new Set(['action', 'write', 'error']);

/** Pure. A connection_request step's ask, defensively parsed — a step
 *  whose detail is not the proposal's JSON is not a proposal. */
function proposalOf(step: CopilotStepRow): CopilotConnectionProposal | null {
  try {
    const parsed = JSON.parse(step.detail ?? '') as { names?: unknown; waitingFor?: unknown };
    const names = Array.isArray(parsed?.names)
      ? parsed.names.filter((n): n is string => typeof n === 'string' && n.trim() !== '')
      : [];
    const waitingFor = typeof parsed?.waitingFor === 'string' ? parsed.waitingFor : '';
    return names.length ? { names, waitingFor } : null;
  } catch {
    return null;
  }
}

/** Pure. A tool step detail's created records, defensively parsed —
 *  each entry must carry a known kind, an id and a title to become a
 *  card record; anything else in the list is dropped, and a detail
 *  with no valid entry yields none. */
export function createdOf(parsed: unknown): CreatedEntity[] | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;
  const raw = (parsed as { created?: unknown }).created;
  if (!Array.isArray(raw)) return undefined;
  const out: CreatedEntity[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { kind, id, title, displayId, status, objectId, url, repo, number, state, mimeType, sizeBytes, ownerKind, ownerId } = entry as Record<string, unknown>;
    if (kind !== 'element' && kind !== 'object' && kind !== 'strategy' && kind !== 'pull_request' && kind !== 'file') continue;
    if (typeof id !== 'string' || !id || typeof title !== 'string' || !title) continue;
    out.push({
      kind, id, title,
      ...(typeof displayId === 'string' && displayId ? { displayId } : {}),
      ...(typeof status === 'string' && status ? { status } : {}),
      ...(typeof objectId === 'string' && objectId ? { objectId } : {}),
      ...(typeof url === 'string' && url ? { url } : {}),
      ...(typeof repo === 'string' && repo ? { repo } : {}),
      ...(typeof number === 'number' && number > 0 ? { number } : {}),
      ...(typeof state === 'string' && state ? { state } : {}),
      ...(typeof mimeType === 'string' && mimeType ? { mimeType } : {}),
      ...(typeof sizeBytes === 'number' && sizeBytes >= 0 ? { sizeBytes } : {}),
      ...(typeof ownerKind === 'string' && ownerKind ? { ownerKind } : {}),
      ...(typeof ownerId === 'string' && ownerId ? { ownerId } : {}),
    });
  }
  return out.length ? out : undefined;
}

/** Pure. A turn's created entities, from its tool events in order:
 *  creation is ordered work and the events are its chronological
 *  record, so the panel derives the card list by flattening them —
 *  deduped by kind + id, first wins (a later event never rewrites
 *  what an earlier one made). */
export function flattenCreated(events: readonly ToolEvent[]): CreatedEntity[] {
  const seen = new Set<string>();
  const out: CreatedEntity[] = [];
  for (const event of events) {
    for (const entity of event.created ?? []) {
      const key = `${entity.kind}:${entity.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entity);
    }
  }
  return out;
}

/** Pure (G2). Parses a tool step detail's `deleted` undo batch defensively. */
export function deletedOf(parsed: unknown): DeletedBatch | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined;
  const raw = (parsed as { deleted?: unknown }).deleted;
  if (!raw || typeof raw !== 'object') return undefined;
  const { deletionIds, count, asPersonal, titles } = raw as Record<string, unknown>;
  if (!Array.isArray(deletionIds)) return undefined;
  const ids = deletionIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  if (!ids.length) return undefined;
  const cleanTitles = Array.isArray(titles)
    ? titles.filter((t): t is string => typeof t === 'string' && t.trim() !== '').slice(0, 5)
    : undefined;
  return {
    deletionIds: ids,
    count: typeof count === 'number' && count > 0 ? count : ids.length,
    ...(asPersonal === true ? { asPersonal: true } : {}),
    ...(cleanTitles?.length ? { titles: cleanTitles } : {}),
  };
}

/** Pure (G2). Flattens a turn's undoable deletion batches in chronological order, deduped by first deletionId. */
export function flattenDeleted(events: readonly ToolEvent[]): DeletedBatch[] {
  const seen = new Set<string>();
  const out: DeletedBatch[] = [];
  for (const ev of events) {
    const d = ev.deleted;
    if (!d?.deletionIds.length) continue;
    const key = d.deletionIds.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** Pure. A credential_request step's ask, defensively parsed — the
 *  request id and its display label; the card re-reads the request
 *  row for everything else (its waiting work lives on the row). */
function credentialOf(step: CopilotStepRow): CopilotCredentialAsk | null {
  try {
    const parsed = JSON.parse(step.detail ?? '') as { requestId?: unknown; label?: unknown };
    const requestId = typeof parsed?.requestId === 'string' ? parsed.requestId : '';
    if (!requestId) return null;
    return { requestId, label: typeof parsed?.label === 'string' ? parsed.label : '', waitingFor: '' };
  } catch {
    return null;
  }
}

const PLAN_STATUSES = new Set<ChatPlanStep['status']>(['todo', 'in_progress', 'done']);

/** Pure. Parses a `'plan'` step's JSON detail into structured plan steps (CUX-06).
 *  Invalid JSON or empty arrays return null. */
export function planOf(detail: string | null | undefined): ChatPlanStep[] | null {
  if (!detail) return null;
  try {
    const parsed = JSON.parse(detail) as { steps?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.steps)) return null;
    const out: ChatPlanStep[] = [];
    for (const raw of parsed.steps) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as { title?: unknown; status?: unknown };
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      if (!title) continue;
      const status = typeof rec.status === 'string' && PLAN_STATUSES.has(rec.status as ChatPlanStep['status'])
        ? (rec.status as ChatPlanStep['status'])
        : 'todo';
      out.push({ title, status });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Pure. Returns the latest valid `'plan'` step from a run's step list (CUX-06 / CUX-20). */
export function latestPlanFromSteps(steps: readonly { type: string; detail: string | null }[]): ChatPlanStep[] | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i].type !== 'plan') continue;
    const p = planOf(steps[i].detail);
    if (p) return p;
  }
  return null;
}

/** Pure. Parses a `'start_request'` step's detail into a run-start proposal (CUX-08). */
export function startProposalOf(step: CopilotStepRow): ChatStartProposal | null {
  try {
    const parsed = JSON.parse(step.detail ?? '') as { elementIds?: unknown; titles?: unknown };
    const elementIds = Array.isArray(parsed?.elementIds)
      ? parsed.elementIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
      : [];
    if (!elementIds.length) return null;
    const rawTitles = Array.isArray(parsed?.titles) ? parsed.titles : [];
    const titles = elementIds.map((_, i) => (typeof rawTitles[i] === 'string' ? rawTitles[i] : ''));
    return { elementIds, titles };
  } catch {
    return null;
  }
}

/** Pure. Extracts question ticket references from a `'question'` step's detail (CUX-05). */
export function questionRefsOf(step: CopilotStepRow): ChatQuestionRef[] {
  try {
    const parsed = JSON.parse(step.detail ?? '') as { ticketId?: unknown; ticketIds?: unknown };
    if (typeof parsed?.ticketId === 'string' && parsed.ticketId) return [{ ticketId: parsed.ticketId }];
    if (Array.isArray(parsed?.ticketIds)) {
      return parsed.ticketIds
        .filter((id): id is string => typeof id === 'string' && id.trim() !== '')
        .map((ticketId) => ({ ticketId }));
    }
    return [];
  } catch {
    return [];
  }
}

/** Pure. The in-progress assistant turn a run's steps describe: the
 *  words so far (finished stretches, then the growing draft), the
 *  tool steps as the panel's tool events, the latest plan, any
 *  question tickets, run-start proposals, and connection/credential asks.
 *  Steps before the latest 'message' belong to earlier turns. */
export function liveTurnFromSteps(steps: readonly CopilotStepRow[]): {
  content: string;
  toolEvents: ToolEvent[];
  connections: CopilotConnectionProposal[];
  credentials: CopilotCredentialAsk[];
  plan: ChatPlanStep[] | null;
  questions: ChatQuestionRef[];
  startRequests: ChatStartProposal[];
  /** Latest non-empty progress note from thinking updates (`thought` step, chat-progress-notes). */
  progress: string | null;
  /** The words and the tool calls in the order they came. */
  timeline: TurnBlock[];
} {
  const start = steps.map((s) => s.type).lastIndexOf('message');
  const toolEvents: ToolEvent[] = [];
  const connections: CopilotConnectionProposal[] = [];
  const credentials: CopilotCredentialAsk[] = [];
  const questions: ChatQuestionRef[] = [];
  const seenQuestions = new Set<string>();
  const startRequests: ChatStartProposal[] = [];
  let plan: ChatPlanStep[] | null = null;
  let progress: string | null = null;
  const segments: string[] = [];
  let draft = '';
  const timeline: TurnBlock[] = [];
  const noteTool = () => {
    const at = toolEvents.length - 1;
    const last = timeline[timeline.length - 1];
    if (last?.kind === 'tools') last.to = at + 1;
    else timeline.push({ kind: 'tools', from: at, to: at + 1 });
  };
  for (const step of steps.slice(start + 1)) {
    if (step.type === 'thought' || step.type === 'memory') {
      const note = (step.title || step.detail || '').trim();
      if (note) progress = note;
    } else if (step.type === 'connection_request') {
      const proposal = proposalOf(step);
      if (proposal) connections.push(proposal);
    } else if (step.type === 'credential_request') {
      const ask = credentialOf(step);
      if (ask) credentials.push(ask);
    } else if (step.type === 'plan') {
      const nextPlan = planOf(step.detail);
      if (nextPlan) plan = nextPlan;
    } else if (step.type === 'start_request') {
      const proposal = startProposalOf(step);
      if (proposal) startRequests.push(proposal);
    } else if (step.type === 'question') {
      for (const q of questionRefsOf(step)) {
        if (!seenQuestions.has(q.ticketId)) {
          seenQuestions.add(q.ticketId);
          questions.push(q);
        }
      }
    } else if (step.type === 'pull_request') {
      // A coding run's publish landing (coding capability PR3): the
      // step's detail is the created record alone — no call input,
      // no rows — and the card under the answer is its surface.
      let created: CreatedEntity[] | undefined;
      try {
        created = createdOf(JSON.parse(step.detail ?? ''));
      } catch { /* a detail that is not the record's JSON is just a row */ }
      if (created) { toolEvents.push({ name: step.title, result: { ok: true }, created }); noteTool(); }
    } else if (step.type === 'reply') {
      const text = (step.detail ?? step.title).trim();
      if (text) { segments.push(text); timeline.push({ kind: 'words', text }); }
    } else if (step.type === 'draft') {
      draft = step.detail ?? '';
    } else if (TOOL_STEP_TYPES.has(step.type) && !isStopStep(step)) {
      let input: Record<string, unknown> | undefined;
      let rows: number | undefined;
      let error: string | undefined;
      let created: CreatedEntity[] | undefined;
      let deleted: DeletedBatch | undefined;
      try {
        const parsed = JSON.parse(step.detail ?? '') as { input?: Record<string, unknown>; rows?: number; error?: string };
        if (parsed && typeof parsed === 'object') {
          input = parsed.input;
          rows = typeof parsed.rows === 'number' ? parsed.rows : undefined;
          error = typeof parsed.error === 'string' ? parsed.error : undefined;
          created = createdOf(parsed);
          deleted = deletedOf(parsed);
        }
      } catch {
        // A step whose detail is not the driver's JSON still shows: a
        // failure's detail is its error, read plainly.
        if (step.type === 'error') error = step.detail ?? undefined;
      }
      toolEvents.push({
        name: step.title,
        ...(input ? { input } : {}),
        result: step.type === 'error'
          ? { ok: false, ...(error ? { error } : {}) }
          : { ok: true, ...(rows !== undefined ? { rows } : {}) },
        ...(created ? { created } : {}),
        ...(deleted ? { deleted } : {}),
      });
      noteTool();
    }
  }
  if (draft.trim()) timeline.push({ kind: 'words', text: draft, writing: true });
  const content = [...segments, ...(draft.trim() ? [draft] : [])].join('\n\n');
  return { content, toolEvents, connections, credentials, plan, questions, startRequests, progress, timeline };
}

/** Pure. The conversation shown after the person stops a turn: the kept
 *  record, and — when the record does not hold the stopped turn yet (the
 *  engine lands it after the wait, as a stop in a long code run does) —
 *  the turn as it stood on screen, marked stopped. Its unfinished steps
 *  keep no result: a settled turn reads those as stopped. A stop never
 *  leaves only the question behind. */
export function withStoppedTurn(kept: readonly CopilotMessage[], partial: CopilotMessage | null | undefined): CopilotMessage[] {
  const out = kept.slice();
  if (!partial || partial.role !== 'assistant' || out[out.length - 1]?.role === 'assistant') return out;
  out.push({ ...partial, done: true, stopped: true, progress: undefined });
  return out;
}
