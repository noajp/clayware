// What one Inbox row says, in reading order. A notification's own title is
// often a stock phrase ("Claude: 完了報告", "エージェントがエラーで一時停止
// しました"), so the row leads with the Element it is about, when there is
// one its title does not already name; the title follows as what happened,
// and the body is the detail.

import type { WorkerAvatarSubject } from '@/Function/shared/WorkerAvatar';
import { serviceErrorLine } from '@/Function/shared/formatError';

export interface InboxRowText {
  /** What it is about — the first line. */
  subject: string;
  /** What happened, when the subject is the Element. A translatable word
   *  when the title was the server's own sentence. */
  event: string | null;
  detail: string | null;
}

const DECISIONS: Record<string, string> = { approved: 'Approved', 'changes requested': 'Changes requested', rejected: 'Rejected' };

/** Pure. The server writes a few titles as whole English sentences around
 *  the Element's name. They say no more than the kind and the sender the row
 *  already shows, except a decision, which is kept as its word; null for any
 *  other title. */
function serverSentence(title: string, about: string): { event: string | null } | null {
  if (title === `You were added to ${about}` || title.endsWith(` assigned you to "${about}"`)) return { event: null };
  const decided = Object.keys(DECISIONS).find((d) => title.endsWith(` ${d} "${about}"`));
  return decided ? { event: DECISIONS[decided] } : null;
}

/** Pure. */
export function inboxRowText(n: { title: string; body: string | null; element?: { title: string } | null }): InboxRowText {
  const about = n.element?.title?.trim() || null;
  const detail = n.body?.trim() || null;
  const sentence = about ? serverSentence(n.title, about) : null;
  if (about && sentence) return { subject: about, event: sentence.event, detail };
  if (about && !n.title.includes(about)) return { subject: about, event: n.title, detail };
  return { subject: n.title, event: null, detail };
}

/** A notification's body as a person reads it: a model provider's raw error
 *  body becomes its readable line in the viewer's language (`t`), any other
 *  body is shown as written. */
export function readableBody(body: string | null, t: (message: string) => string): string | null {
  const line = serviceErrorLine(body);
  return line ? t(line) : body;
}

type Actor = WorkerAvatarSubject & { id: string };

/** Pure. Who a notification is from, as an avatar reads it: the Space's Worker
 *  when it is one. A person is always recorded by their account, so a name
 *  with no account behind it is an Agent's. Null when nobody is named. */
export function inboxActor(n: { actor_id?: string | null; actor_name?: string | null }, workers: readonly Actor[] | null | undefined): WorkerAvatarSubject | null {
  const name = n.actor_name?.trim();
  const known = n.actor_id ? workers?.find((w) => w.user_id === n.actor_id || w.id === n.actor_id) : undefined;
  if (known) return known;
  if (!name) return null;
  return n.actor_id ? { name } : workers?.find((w) => w.type === 'ai_agent' && w.name === name) ?? { name, type: 'ai_agent' };
}
