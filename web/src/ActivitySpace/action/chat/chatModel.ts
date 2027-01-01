import { toDateOnlyString } from '@/Function/shared/dateUtils';
import type { ChatMember, ChatMessage, ChatThread } from '@/hooks/chatData';

// The chat list and a thread, worked out from rows: no screen, no reads.

/** Pure. Who a thread is with: the group's name, or the other person's. */
export function threadName(thread: Pick<ChatThread, 'kind' | 'name' | 'members'>, me: string | null): string | null {
  if (thread.kind === 'group') return thread.name;
  return otherOf(thread, me)?.name ?? null;
}

/** Pure. The other person of a direct conversation. */
export function otherOf(thread: Pick<ChatThread, 'members'>, me: string | null): ChatMember | null {
  return thread.members.find((m) => m.user_id !== me) ?? null;
}

/** Pure. A direct conversation nobody has written in yet is nothing to the
 *  other person: it stands in the list only while it is open. */
export function isListed(thread: ChatThread, openId: string | null): boolean {
  return thread.kind === 'group' || !!thread.last_at || thread.id === openId;
}

/** Pure. The first line of what was said, without its Markdown. */
export function firstLine(text: string | null | undefined): string {
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|`)/g, '').trim();
    if (line && !/^[-|:\s]+$/.test(line)) return line.replace(/^\|\s*|\s*\|$/g, '');
  }
  return '';
}

/** How the list stands: every chat in one run, under who each is with, or
 *  under the Portfolio or Object it is about. */
export type ChatGrouping = 'none' | 'who' | 'work';
export type ChatOrdering = 'recent' | 'name';
export interface ChatDisplay { grouping: ChatGrouping; ordering: ChatOrdering; preview: boolean; time: boolean }

/** Pure. A kept display; anything else found in its place is the default. */
export function chatDisplayOf(raw: unknown): ChatDisplay {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof ChatDisplay, unknown>>;
  return {
    grouping: r.grouping === 'who' || r.grouping === 'work' ? r.grouping : 'none',
    ordering: r.ordering === 'name' ? 'name' : 'recent',
    preview: r.preview !== false, time: r.time !== false,
  };
}

/** Pure. Rows, already in order, under their groups: each group stands where
 *  its first row does, and the rows with none come last. */
export function groupRows<T>(rows: readonly T[], keyOf: (row: T) => string | null): { key: string | null; rows: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const had = groups.get(key);
    if (had) had.push(row); else groups.set(key, [row]);
  }
  return [...groups].map(([key, held]) => ({ key, rows: held })).sort((a, b) => Number(a.key === null) - Number(b.key === null));
}

export interface MessageRun { sender: string | null; messages: ChatMessage[] }
export interface MessageDay { day: string; runs: MessageRun[] }

const RUN_GAP_MS = 5 * 60_000;

/** Pure. Messages by day, and within one the lines a person wrote in a row. */
export function daysOf(messages: readonly ChatMessage[]): MessageDay[] {
  const out: MessageDay[] = [];
  for (const m of messages) {
    const at = new Date(m.created_at);
    const day = toDateOnlyString(at);
    let d = out[out.length - 1];
    if (!d || d.day !== day) { d = { day, runs: [] }; out.push(d); }
    const run = d.runs[d.runs.length - 1];
    const before = run?.messages[run.messages.length - 1];
    if (run && before && run.sender === m.sender_id && at.getTime() - new Date(before.created_at).getTime() < RUN_GAP_MS) run.messages.push(m);
    else d.runs.push({ sender: m.sender_id, messages: [m] });
  }
  return out;
}

/** Pure. A message's text with its web addresses set apart. */
export function splitLinks(text: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let from = 0;
  for (const hit of text.matchAll(/https?:\/\/[^\s<>"'「」、。（）]+/g)) {
    const url = hit[0].replace(/[.,;:!?)\]]+$/, '');
    if (hit.index > from) out.push({ text: text.slice(from, hit.index) });
    out.push({ text: url, href: url });
    from = hit.index + url.length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}
