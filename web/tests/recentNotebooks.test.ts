import { describe, expect, it } from 'vitest';
import { recentNotebooks } from '@/Function/notebook/recentNotebooks';
import type { NoteNode } from '@/types/notes';

const node = (id: string, type: NoteNode['type'], parentId: string | null, updatedAt?: string): NoteNode =>
  ({ id, type, name: id, parentId, updatedAt });

describe('recentNotebooks', () => {
  it('orders notebooks by the last change anywhere inside them', () => {
    const nodes = [
      node('a', 'folder', null, '2027-01-02T00:00:00Z'),
      node('b', 'folder', null, '2026-12-01T00:00:00Z'),
      node('s', 'section', 'b', '2026-12-01T00:00:00Z'),
      node('p', 'file', 's', '2027-01-03T00:00:00Z'),
    ];
    expect(recentNotebooks(nodes)).toMatchObject([
      { book: { id: 'b' }, updatedAt: '2027-01-03T00:00:00Z' },
      { book: { id: 'a' }, updatedAt: '2027-01-02T00:00:00Z' },
    ]);
  });
  it('puts a notebook with no known change last, and survives a parent loop', () => {
    const nodes = [node('z', 'folder', null), node('a', 'folder', null, '2027-01-01T00:00:00Z'), node('x', 'section', 'y'), node('y', 'section', 'x')];
    expect(recentNotebooks(nodes).map((r) => r.book.id)).toEqual(['a', 'z']);
  });
});
