import { describe, expect, it } from 'vitest';
import { shelveNotebooks, type NoteFolder } from '@/Function/notebook/noteFolders';
import type { NoteNode } from '@/types/notes';

const book = (id: string, name: string, noteFolderId: string | null = null): NoteNode =>
  ({ id, type: 'folder', name, parentId: null, noteFolderId });
const folder = (id: string, name: string, orderIndex: number): NoteFolder => ({ id, name, orderIndex });

describe('shelveNotebooks', () => {
  it('puts each notebook in its folder and the rest loose, by name', () => {
    const shelf = shelveNotebooks(
      [book('b1', 'Weekly', 'f1'), book('b2', 'Alpha', 'f1'), book('b3', 'Loose')],
      [folder('f1', 'Work', 1)],
    );
    expect(shelf.folders.map((f) => [f.folder.id, f.books.map((b) => b.id)])).toEqual([['f1', ['b2', 'b1']]]);
    expect(shelf.loose.map((b) => b.id)).toEqual(['b3']);
  });
  it('keeps a notebook loose when its folder is gone, so nothing is lost', () => {
    const shelf = shelveNotebooks([book('b1', 'Weekly', 'gone')], []);
    expect(shelf.loose.map((b) => b.id)).toEqual(['b1']);
  });
  it('lists only notebooks, never sections or pages', () => {
    const shelf = shelveNotebooks([
      book('b1', 'Book', 'f1'),
      { id: 's1', type: 'section', name: 'S', parentId: 'b1' },
      { id: 'p1', type: 'file', name: 'P', parentId: 's1' },
    ], [folder('f1', 'Work', 1)]);
    expect(shelf.folders[0].books.map((b) => b.id)).toEqual(['b1']);
    expect(shelf.loose).toEqual([]);
  });
  it('orders folders by their order, then name, and shows empty ones', () => {
    const shelf = shelveNotebooks([], [folder('f2', 'B', 2), folder('f1', 'A', 2), folder('f0', 'Z', 1)]);
    expect(shelf.folders.map((f) => f.folder.id)).toEqual(['f0', 'f1', 'f2']);
    expect(shelf.folders.every((f) => f.books.length === 0)).toBe(true);
  });
});
