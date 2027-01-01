import type { NoteNode } from '@/types/notes';

/** Pure. The notebooks (root rows of type 'folder'), the one changed last
 *  first. A change to a page or a Section inside counts as the notebook's. */
export function recentNotebooks(nodes: readonly NoteNode[]): { book: NoteNode; updatedAt: string | null }[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const latest = new Map<string, string>();
  for (const n of nodes) {
    let root: NoteNode = n;
    const seen = new Set([n.id]);
    while (root.parentId) {
      const parent = byId.get(root.parentId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      root = parent;
    }
    if (n.updatedAt && n.updatedAt > (latest.get(root.id) ?? '')) latest.set(root.id, n.updatedAt);
  }
  return nodes
    .filter((n) => n.type === 'folder' && !n.parentId)
    .map((book) => ({ book, updatedAt: latest.get(book.id) ?? null }))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.book.name.localeCompare(b.book.name));
}
