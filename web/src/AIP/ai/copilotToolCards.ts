import type { ToolEvent } from './useClaywareCopilot';
import { toolVerb } from './copilotFiles';

// Pure. A panel tool event as a tool call card reads it: the tool's name,
// a short summary, its status, its arguments and what came back. The chat
// driver records Anthropic's server-side steps (web search, page fetch, the
// filtering code, tool search) under their display line ("Web 検索: …"),
// so those lines are read back into the tool they came from.

export type ToolCardKind = 'web' | 'fetch' | 'code' | 'search' | 'read' | 'create' | 'update' | 'delete';

export interface ToolCardModel {
  name: string;
  /** The summary: a translatable verb, and the call's subject when it has one. */
  verb: string | null;
  /** What kind of record the call touched, read from its name
   *  (createNote → "Note", listObjects → "Objects"); null when the name
   *  says nothing more than the verb. */
  target: string | null;
  subject: string | null;
  kind: ToolCardKind;
  status: 'running' | 'success' | 'error';
  args?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: string;
}

const SERVER_STEPS: { prefix: string; name: string; kind: ToolCardKind; verb: string }[] = [
  { prefix: 'Web 検索', name: 'web_search', kind: 'web', verb: 'Searched the web' },
  { prefix: 'Web ページ', name: 'web_fetch', kind: 'fetch', verb: 'Read a web page' },
  { prefix: '検索結果を絞り込み', name: 'code_execution', kind: 'code', verb: 'Filtered the search results' },
  { prefix: 'コードを実行', name: 'code_execution', kind: 'code', verb: 'Ran code' },
  { prefix: '作業ファイル', name: 'code_execution', kind: 'code', verb: 'Worked on a file' },
  { prefix: '道具を探す', name: 'tool_search', kind: 'search', verb: 'Looked for a tool' },
];

/** The input fields that name what a call is about, in the order tried. */
const SUBJECT_KEYS = ['title', 'name', 'query', 'q', 'url', 'path', 'search', 'text', 'id', 'elementId', 'strategyId'];

const VERB_PREFIX = /^(?:create|add|insert|start|list|get|find|search|read|query|analyze|update|set|toggle|move|link|unlink|patch|place|delete|remove|bulk(?:Update|Delete)?)(?=[A-Z])/;

/** Tools whose name has no verb to cut away. */
const NAMED_TARGETS: Record<string, string> = { tableData: 'Table', saveGeneratedFile: 'File' };

/** Pure. The kind of record a board tool works on, from its name: the
 *  words after the verb (createNote → "Note", bulkDeleteElements →
 *  "Elements", getElementHistory → "Element History"). An integration's
 *  tool (gmail_e895__gmail_search) reads as its own command. */
export function toolTargetOf(name: string): string | null {
  const own = name.includes('__') ? name.slice(name.lastIndexOf('__') + 2) : null;
  if (own) return own.replace(/_/g, ' ');
  const named = NAMED_TARGETS[name];
  if (named) return named;
  let rest = name.replace(VERB_PREFIX, '');
  if (rest === name) return null;
  rest = rest.replace(/^(?:Update|Delete)(?=[A-Z])/, '');
  const words = rest.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  // A Portfolio's tools carry its older name; the screen calls it Portfolio.
  return words.replace(/\bInitiative/g, 'Portfolio') || null;
}

function subjectOf(input: Record<string, unknown> | undefined): string | null {
  if (!input) return null;
  for (const key of SUBJECT_KEYS) {
    const v = input[key];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 120);
  }
  return null;
}

export function toolCardOf(event: ToolEvent): ToolCardModel {
  const r = event.result;
  const status = !r ? 'running' : r.ok ? 'success' : 'error';
  const result = r?.ok && r.rows != null ? { rows: r.rows } : undefined;
  const error = r && !r.ok ? r.error : undefined;

  const server = SERVER_STEPS.find((s) => event.name.startsWith(s.prefix));
  if (server) {
    const rest = event.name.slice(server.prefix.length).replace(/^[:：]\s*/, '').trim();
    return {
      name: server.name, verb: server.verb, target: null, subject: rest || null, kind: server.kind, status, result, error,
      ...(rest ? { args: server.kind === 'fetch' ? { url: rest } : server.kind === 'code' ? { command: rest } : { query: rest } } : {}),
    };
  }

  // Work given to the other Agents of the chat: who it went to.
  if (event.name === 'hand_to_agents') {
    const tasks = Array.isArray(event.input?.tasks) ? event.input.tasks as { agent?: unknown }[] : [];
    const to = [...new Set(tasks.map((x) => x?.agent).filter((a): a is string => typeof a === 'string'))].join(', ');
    return { name: event.name, verb: 'Gave work to', target: null, subject: to || null, kind: 'read', status, result, error, ...(event.input ? { args: event.input } : {}) };
  }

  const verb = toolVerb(event.name, event.input);
  const kind: ToolCardKind = verb === 'Creating' ? 'create' : verb === 'Updating' ? 'update' : verb === 'Deleting' ? 'delete' : 'read';
  return {
    name: event.name, verb, target: toolTargetOf(event.name), subject: subjectOf(event.input), kind, status, result, error,
    ...(event.input && Object.keys(event.input).length ? { args: event.input } : {}),
  };
}

/** Pure. How many of a turn's calls failed and were not made good by a
 *  later successful call of the same tool — the failures that still
 *  stand once the turn is over. A call retried until it worked is not
 *  one: the answer shows what came of it. */
export function standingFailures(events: readonly ToolEvent[]): number {
  let standing = 0;
  events.forEach((e, i) => {
    if (!e.result || e.result.ok) return;
    const madeGood = events.slice(i + 1).some((later) => later.name === e.name && later.result?.ok);
    if (!madeGood) standing++;
  });
  return standing;
}

/** The record words a tool's name carries → what the summary counts. */
const COUNTED: Record<string, string> = {
  Object: '{n} Objects', Objects: '{n} Objects', Element: '{n} Elements', Elements: '{n} Elements',
  Dependencies: '{n} dependencies', Workers: '{n} people', Portfolio: '{n} Portfolios', Portfolios: '{n} Portfolios',
  Note: '{n} notes', Notes: '{n} notes', File: '{n} files', Files: '{n} files',
};

/** Pure. A finished turn's work in a few words: how many records it read, of
 *  which kind, whether it searched the web, and how many changes it made —
 *  as translation keys with their counts. Empty when nothing it did can be
 *  counted that way, and the title then counts the tools. */
export function workSummary(events: readonly ToolEvent[]): { read: { key: string; n: number }[]; changed: number } {
  const read = new Map<string, number>();
  const singles = new Map<string, number>();
  let changed = 0;
  for (const c of events.map(toolCardOf)) {
    if (c.status !== 'success') continue;
    if (c.kind === 'create' || c.kind === 'update' || c.kind === 'delete') { changed++; continue; }
    if (c.kind === 'web') { singles.set('{n} web searches', (singles.get('{n} web searches') ?? 0) + 1); continue; }
    if (c.kind === 'fetch') { singles.set('{n} web pages', (singles.get('{n} web pages') ?? 0) + 1); continue; }
    const key = c.target ? COUNTED[c.target] : undefined;
    if (!key) continue;
    const rows = c.result?.rows;
    // A list read twice is the same list: the largest reading stands.
    if (typeof rows === 'number' && c.target!.match(/s$/)) read.set(key, Math.max(read.get(key) ?? 0, rows));
    else singles.set(key, (singles.get(key) ?? 0) + 1);
  }
  for (const [key, n] of singles) read.set(key, Math.max(read.get(key) ?? 0, n));
  return { read: [...read].filter(([, n]) => n > 0).slice(0, 3).map(([key, n]) => ({ key, n })), changed };
}
