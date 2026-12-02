// The Activity sidebar's tree, kept pure so its rules are testable: the
// Space's Visions, each with its Portfolios (nested, as the Portfolio screen
// nests them), each with the Objects it holds — and then every Object no
// Portfolio holds. An Object may sit in several Portfolios and shows in each.

import { buildInitiativeTree, type InitiativeMember, type InitiativeNode } from '@/ActivitySpace/strategy/initiative/initiativeTree';

export interface TreeObject { id: string; name: string; domain_id?: string | null; activity_space_id?: string | null; order_index?: number | null }
export interface TreePortfolio extends InitiativeMember { vision_id?: string | null }

/** Whether an Object is the open Space's: filed in one of the Domains given
 *  (the Space's, and those the viewer was invited to from outside), or
 *  naming the Space itself. */
export function objectInSpace(o: TreeObject, spaceId: string | null, domainIds: ReadonlySet<string>): boolean {
  if (o.domain_id && domainIds.has(o.domain_id)) return true;
  return !!o.activity_space_id && o.activity_space_id === spaceId;
}

/** A Portfolio's row: its nested Portfolios, then the Objects it holds. */
export interface PortfolioBranch<P, O> {
  /** The ids from the root Portfolio to this one; unique per row. */
  key: string;
  portfolio: P;
  children: PortfolioBranch<P, O>[];
  objects: O[];
}

export interface ActivityTree<V, P, O> {
  visions: { vision: V; portfolios: PortfolioBranch<P, O>[] }[];
  /** Portfolios whose Vision the viewer cannot see. */
  loose: PortfolioBranch<P, O>[];
  /** Objects in no Portfolio listed here. */
  rest: O[];
}

const orderOf = (o: TreeObject) => o.order_index ?? Number.MAX_SAFE_INTEGER;
const sortObjects = <O extends TreeObject>(objects: O[]) =>
  [...objects].sort((a, b) => orderOf(a) - orderOf(b) || a.name.localeCompare(b.name));

export function activityTree<V extends { id: string }, P extends TreePortfolio, O extends TreeObject>(
  visions: readonly V[], portfolios: readonly P[], objects: readonly O[],
  /** Which Objects may be listed on their own. One a Portfolio here holds is
   *  shown in it wherever it is filed. */
  inSpace: (o: O) => boolean = () => true,
): ActivityTree<V, P, O> {
  const byId = new Map(objects.map((o) => [o.id, o]));
  const held = new Set<string>();
  const branch = (n: InitiativeNode<P>): PortfolioBranch<P, O> => {
    const own = n.initiative.objectIds.flatMap((id) => byId.get(id) ?? []);
    for (const o of own) held.add(o.id);
    return { key: n.key, portfolio: n.initiative, children: n.children.map(branch), objects: sortObjects(own) };
  };
  const visionIds = new Set(visions.map((v) => v.id));
  const treeOf = (list: P[]) => buildInitiativeTree(list).map(branch);
  return {
    visions: visions.map((vision) => ({ vision, portfolios: treeOf(portfolios.filter((p) => p.vision_id === vision.id)) })),
    loose: treeOf(portfolios.filter((p) => !p.vision_id || !visionIds.has(p.vision_id))),
    rest: sortObjects(objects.filter((o) => !held.has(o.id) && inSpace(o))),
  };
}

/** What the open screen shows, as the tree names it. A Vision's id is null
 *  for the Space's first, which its screen shows when none is chosen; an
 *  Object's Portfolio is the one it was opened from. */
export type OpenItem = { kind: 'vision'; id: string | null } | { kind: 'portfolio'; id: string }
  | { kind: 'object'; id: string; portfolioId: string | null } | null;

export const visionRowKey = (id: string) => `vision:${id}`;
export const portfolioRowKey = (branchKey: string) => `portfolio:${branchKey}`;
export const objectRowKey = (branchKey: string | null, id: string) => `object:${branchKey ?? ''}/${id}`;

/** A row, the rows to unfold to reach it, and the Portfolio it hangs under. */
export interface TreeRowRef { key: string; path: string[]; portfolioId: string | null }

/** Every row that shows the open item, in display order, each with the rows
 *  that must be unfolded to reach it. */
export function rowsOf<V extends { id: string }, P extends TreePortfolio, O extends TreeObject>(
  tree: ActivityTree<V, P, O>, open: OpenItem,
): TreeRowRef[] {
  if (!open) return [];
  const out: TreeRowRef[] = [];
  const openVision = open.kind === 'vision' ? open.id ?? tree.visions[0]?.vision.id : undefined;
  const walk = (b: PortfolioBranch<P, O>, path: string[]) => {
    const key = portfolioRowKey(b.key);
    if (open.kind === 'portfolio' && b.portfolio.id === open.id) out.push({ key, path, portfolioId: b.portfolio.id });
    const here = [...path, key];
    for (const c of b.children) walk(c, here);
    if (open.kind === 'object') for (const o of b.objects) if (o.id === open.id) out.push({ key: objectRowKey(b.key, o.id), path: here, portfolioId: b.portfolio.id });
  };
  for (const { vision, portfolios } of tree.visions) {
    const key = visionRowKey(vision.id);
    if (vision.id === openVision) out.push({ key, path: [], portfolioId: null });
    for (const p of portfolios) walk(p, [key]);
  }
  for (const p of tree.loose) walk(p, []);
  if (open.kind === 'object') for (const o of tree.rest) if (o.id === open.id) out.push({ key: objectRowKey(null, o.id), path: [], portfolioId: null });
  return out;
}

/** The one row that lights for the open screen: the row it was opened from
 *  while that still names it and its Portfolio, else the first under that
 *  Portfolio, else the first there is — as the Object's own path names it. */
export function litRow(rows: readonly TreeRowRef[], open: OpenItem, picked: string | null): TreeRowRef | null {
  const from = open?.kind === 'object' && open.portfolioId ? rows.filter((r) => r.portfolioId === open.portfolioId) : [];
  const among = from.length ? from : rows;
  return among.find((r) => r.key === picked) ?? among[0] ?? null;
}
