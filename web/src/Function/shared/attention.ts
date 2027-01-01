import type { ClaywareObjectWithChildren, ElementWithDetails, ObjectDependency } from '@/types/database';
import { isOpenStatus } from './completion';
import { dayIndexOf } from './dateUtils';
import { isElementAction, isHumanAction } from './elementActionKinds';
import { asDependencyKind, dependencyConflicts, endsOfKind } from './objectDependencyModel';

// What is worth a look right now in a Space: dates that no longer hold,
// approvals and reviews that wait, and what people have to settle this week.
// Read from the records the app already holds. Pure.

export type AttentionItem =
  /** An Object that ends after the one waiting on it has to begin. */
  | { kind: 'clash'; id: string; title: string; waiting: string; days: number }
  | { kind: 'overdue'; id: string; title: string; days: number }
  | { kind: 'approval'; id: string; title: string }
  | { kind: 'review'; id: string; title: string }
  | { kind: 'decide'; id: string; title: string; due: string };

type Obj = Pick<ClaywareObjectWithChildren, 'id' | 'name' | 'start_date' | 'due_date' | 'elements'>;

/** At most this many of one kind before the other kinds have had their turn. */
const PER_KIND = 2;
const WEEK = 7;

export function attentionItems({ objects, dependencies, approvals, today, limit = 5 }: {
  objects: readonly Obj[];
  dependencies: readonly Pick<ObjectDependency, 'blocker_object_id' | 'blocked_object_id' | 'kind'>[];
  approvals: readonly { id: string; title: string }[];
  /** yyyy-MM-dd */
  today: string;
  limit?: number;
}): AttentionItem[] {
  const now = dayIndexOf(today);
  if (now === null) return [];
  const byId = new Map(objects.map((o) => [o.id, o]));

  const clashes = new Map<string, Extract<AttentionItem, { kind: 'clash' }>>();
  for (const d of dependencies) {
    const blocker = byId.get(d.blocker_object_id);
    const blocked = byId.get(d.blocked_object_id);
    if (!blocker || !blocked) continue;
    const kind = asDependencyKind(d.kind);
    const due = dayIndexOf(blocked.due_date);
    if (due !== null && due < now) continue; // both are over
    if (!dependencyConflicts(kind, { start: blocker.start_date, due: blocker.due_date }, { start: blocked.start_date, due: blocked.due_date })) continue;
    const ends = endsOfKind(kind);
    const a = dayIndexOf(ends.from === 'start' ? blocker.start_date : blocker.due_date)!;
    const b = dayIndexOf(ends.to === 'start' ? blocked.start_date : blocked.due_date)!;
    // Finish to start: the next may begin the day after.
    const days = a - b + (kind === 'fs' ? 1 : 0);
    const known = clashes.get(blocker.id);
    if (!known || known.days < days) clashes.set(blocker.id, { kind: 'clash', id: blocker.id, title: blocker.name, waiting: blocked.name, days });
  }

  const elements = new Map<string, ElementWithDetails>();
  for (const o of objects) for (const e of o.elements ?? []) elements.set(e.id, e);
  const overdue: Extract<AttentionItem, { kind: 'overdue' }>[] = [];
  const reviews: AttentionItem[] = [];
  const decisions: Extract<AttentionItem, { kind: 'decide' }>[] = [];
  for (const e of elements.values()) {
    if (!isOpenStatus(e.status)) continue;
    const due = dayIndexOf(e.due_date);
    if (due !== null && due < now) overdue.push({ kind: 'overdue', id: e.id, title: e.title, days: now - due });
    else if (e.status === 'review') reviews.push({ kind: 'review', id: e.id, title: e.title });
    else if (due !== null && due < now + WEEK && isElementAction(e.action) && isHumanAction(e.action)) {
      decisions.push({ kind: 'decide', id: e.id, title: e.title, due: e.due_date!.slice(0, 10) });
    }
  }

  const groups: AttentionItem[][] = [
    [...clashes.values()].sort((a, b) => b.days - a.days),
    overdue.sort((a, b) => b.days - a.days),
    approvals.map((a) => ({ kind: 'approval' as const, ...a })),
    reviews,
    decisions.sort((a, b) => a.due.localeCompare(b.due)),
  ];
  const first = groups.flatMap((g) => g.slice(0, PER_KIND));
  const room = new Set(first.slice(0, limit));
  for (const item of groups.flatMap((g) => g.slice(PER_KIND))) if (room.size < limit) room.add(item);
  return groups.flat().filter((i) => room.has(i));
}
