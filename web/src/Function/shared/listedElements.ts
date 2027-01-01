import type { ElementStatus } from '@/types/database';

// The Elements an answer of the Agent's lists, made editable in the chat: one click
// on the Status mark moves it a step along the flow, and an older answer that
// names a row only by its title is matched to the one Element it means.

/** The flow one click steps through; Done goes back to Backlog. */
const CYCLE: readonly ElementStatus[] = ['backlog', 'todo', 'in_progress', 'review', 'done'];

/** The Status one click moves to. Blocked and Cancelled, off the flow, go
 *  back to Todo. */
export function nextCycleStatus(status: string): ElementStatus {
  const at = CYCLE.indexOf(status as ElementStatus);
  return at < 0 ? 'todo' : CYCLE[(at + 1) % CYCLE.length];
}

/** An answer often writes the Element's number before its title. */
const NUMBERED = /^([A-Za-z][A-Za-z0-9_]*-\d+)\s+(.+)$/;

/** The titles worth looking up for a row named `title`: itself, and the title
 *  without a leading number. */
export function titleCandidates(title: string): string[] {
  const m = NUMBERED.exec(title);
  return m ? [title, m[2]] : [title];
}

/** The id of the one Element a row named `title` means, or null when none or
 *  more than one fits. An exact title wins; else a "NUMBER title" row matches
 *  the Element with that number and title. */
export function matchListedTitle(
  title: string,
  rows: readonly { id: string; title: string; display_id: string | null }[],
): string | null {
  const exact = rows.filter((r) => r.title === title);
  if (exact.length === 1) return exact[0].id;
  const m = NUMBERED.exec(title);
  if (!m) return null;
  const numbered = rows.filter((r) => r.title === m[2] && r.display_id === m[1]);
  return numbered.length === 1 ? numbered[0].id : null;
}
