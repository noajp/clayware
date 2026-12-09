import type { NoteNode } from '@/types/notes';

/** One of a person's Note folders: notebooks gathered under a name. A folder
 *  holds notebooks only, never another folder. */
export interface NoteFolder {
  id: string;
  name: string;
  orderIndex: number;
}

export interface NoteShelf {
  /** Each folder, in its order, with its notebooks by name. */
  folders: { folder: NoteFolder; books: NoteNode[] }[];
  /** The notebooks in no folder (or in one that is gone), by name. */
  loose: NoteNode[];
}

const byName = (a: NoteNode, b: NoteNode) => a.name.localeCompare(b.name);

/** Pure. Sorts the notebooks (root rows of type 'folder') into their folders.
 *  A notebook whose folder is not in the list stays loose, so nothing is lost
 *  when a folder is deleted elsewhere or has not loaded yet. */
export function shelveNotebooks(nodes: readonly NoteNode[], folders: readonly NoteFolder[]): NoteShelf {
  const books = nodes.filter((n) => n.type === 'folder' && !n.parentId);
  const inFolder = new Map<string, NoteNode[]>(folders.map((f) => [f.id, []]));
  const loose: NoteNode[] = [];
  for (const b of books) {
    const list = b.noteFolderId ? inFolder.get(b.noteFolderId) : undefined;
    if (list) list.push(b); else loose.push(b);
  }
  return {
    folders: [...folders]
      .sort((a, b) => a.orderIndex - b.orderIndex || a.name.localeCompare(b.name))
      .map((folder) => ({ folder, books: (inFolder.get(folder.id) ?? []).sort(byName) })),
    loose: loose.sort(byName),
  };
}
