// The Portfolio list's shapes, kept pure so the rules are testable:
// - which Portfolios belong on this Space's pages,
// - the Portfolio tree (Portfolios nest through portfolio_children, as a
//   DAG: one Portfolio may sit under several parents, and then shows under
//   each of them).

export interface PortfolioMember { id: string; name: string; activity_space_id?: string | null; created_at?: string; order_index?: number | null; parentIds: string[]; objectIds: string[] }

/** Whether a Portfolio belongs to this Space. One with a Space of its own
 *  answers directly; one without (written before Portfolios had a Space)
 *  is placed by the caller's fallback. */
export function inSpace(s: { activity_space_id?: string | null }, spaceId: string | null, fallback: () => boolean): boolean {
  return s.activity_space_id ? s.activity_space_id === spaceId : fallback();
}

export interface PortfolioNode<T> {
  portfolio: T;
  depth: number;
  /** The ids from the root down to this node — unique per row, since an
   *  Portfolio with two parents appears twice. */
  key: string;
  children: PortfolioNode<T>[];
}

/** Sibling order: the order a person dragged them into, then — for those
 *  never moved — oldest first. */
function siblingOrder(a: PortfolioMember, b: PortfolioMember): number {
  const ao = a.order_index ?? Number.POSITIVE_INFINITY;
  const bo = b.order_index ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao < bo ? -1 : 1;
  return String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) || a.name.localeCompare(b.name);
}

/** The Portfolio tree in display order (siblings in their dragged order, then oldest first). The roots
 *  are the Portfolios with no parent in the list. A link that would close
 *  a loop is not followed, and a Portfolio the roots never reach (one
 *  caught in a loop) is lifted to the top — every Portfolio appears. */
export function buildPortfolioTree<T extends PortfolioMember>(portfolios: T[]): PortfolioNode<T>[] {
  const ids = new Set(portfolios.map((s) => s.id));
  const sorted = [...portfolios].sort(siblingOrder);
  const childrenOf = new Map<string, T[]>();
  for (const s of sorted) for (const p of s.parentIds) if (ids.has(p)) childrenOf.set(p, [...(childrenOf.get(p) ?? []), s]);
  const reached = new Set<string>();
  const build = (s: T, depth: number, path: string[]): PortfolioNode<T> => {
    reached.add(s.id);
    const here = [...path, s.id];
    return {
      portfolio: s, depth, key: here.join('/'),
      children: (childrenOf.get(s.id) ?? []).filter((c) => !here.includes(c.id)).map((c) => build(c, depth + 1, here)),
    };
  };
  const tops = sorted.filter((s) => !s.parentIds.some((p) => ids.has(p))).map((s) => build(s, 0, []));
  for (const s of sorted) if (!reached.has(s.id)) tops.push(build(s, 0, []));
  return tops;
}

/** Every row of the tree, depth first — what a folded list renders. */
export function flattenPortfolioTree<T>(nodes: PortfolioNode<T>[], isOpen: (key: string) => boolean): PortfolioNode<T>[] {
  const out: PortfolioNode<T>[] = [];
  const walk = (list: PortfolioNode<T>[]) => {
    for (const n of list) {
      out.push(n);
      if (isOpen(n.key)) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** Where a dragged row lands relative to the row under the pointer: above
 *  it, below it, or inside it (as its last child). */
export type PortfolioDropPlace = 'before' | 'after' | 'inside';

export interface PortfolioDropPlan {
  id: string;
  /** The parent of the row that was dragged (null: it was at the top). */
  fromParentId: string | null;
  /** The parent it goes under (null: the top). */
  toParentId: string | null;
  /** That level's order afterwards, the moved one included. */
  siblingIds: string[];
}

/** What dropping row `draggedKey` on row `targetKey` at `place` does, or
 *  null when the drop means nothing — onto itself, or into its own branch. */
export function planPortfolioDrop<T extends PortfolioMember>(
  roots: PortfolioNode<T>[],
  draggedKey: string,
  targetKey: string,
  place: PortfolioDropPlace,
): PortfolioDropPlan | null {
  if (draggedKey === targetKey || targetKey.startsWith(`${draggedKey}/`)) return null;
  const parentOf = new Map<string, PortfolioNode<T> | null>();
  const byKey = new Map<string, PortfolioNode<T>>();
  const walk = (list: PortfolioNode<T>[], parent: PortfolioNode<T> | null) => {
    for (const n of list) { byKey.set(n.key, n); parentOf.set(n.key, parent); walk(n.children, n); }
  };
  walk(roots, null);
  const dragged = byKey.get(draggedKey);
  const target = byKey.get(targetKey);
  if (!dragged || !target) return null;
  const id = dragged.portfolio.id;
  const fromParent = parentOf.get(draggedKey) ?? null;
  const toParent = place === 'inside' ? target : parentOf.get(targetKey) ?? null;
  // A Portfolio cannot go inside itself, wherever else it also shows.
  if (toParent && (toParent.portfolio.id === id || toParent.key.split('/').includes(id))) return null;
  const level = (toParent ? toParent.children : roots).map((n) => n.portfolio.id).filter((sid) => sid !== id);
  let at = level.length;
  if (place !== 'inside') {
    const i = level.indexOf(target.portfolio.id);
    at = i < 0 ? level.length : place === 'before' ? i : i + 1;
  }
  const siblingIds = [...level.slice(0, at), id, ...level.slice(at)];
  return {
    id,
    fromParentId: fromParent?.portfolio.id ?? null,
    toParentId: toParent?.portfolio.id ?? null,
    siblingIds: [...new Set(siblingIds)],
  };
}

/** The Objects a Portfolio's descendants hold that it does not hold itself,
 *  each with the nearest descendant that holds it — so one Board can show
 *  the whole subtree's work, every card naming the Portfolio it came by.
 *  Breadth first, so a nearer Portfolio wins; a loop is not followed. */
export function descendantObjects<T extends PortfolioMember>(
  portfolios: T[],
  rootId: string,
): Map<string, { id: string; name: string }> {
  const root = portfolios.find((s) => s.id === rootId);
  const own = new Set(root?.objectIds ?? []);
  const out = new Map<string, { id: string; name: string }>();
  const seen = new Set<string>([rootId]);
  let frontier = [rootId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const s of [...portfolios].sort(siblingOrder)) {
      if (seen.has(s.id) || !s.parentIds.some((p) => frontier.includes(p))) continue;
      seen.add(s.id);
      next.push(s.id);
      for (const oid of s.objectIds) if (!own.has(oid) && !out.has(oid)) out.set(oid, { id: s.id, name: s.name });
    }
    frontier = next;
  }
  return out;
}

/** The Portfolio an Object's page names above it: the one it was opened
 *  from while that holds it, else the first that does; null for none. */
export function portfolioOfObject<T extends PortfolioMember>(portfolios: readonly T[], objectId: string, openedFromId: string | null): T | null {
  const holding = portfolios.filter((p) => p.objectIds.includes(objectId)).sort(siblingOrder);
  return holding.find((p) => p.id === openedFromId) ?? holding[0] ?? null;
}
