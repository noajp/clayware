// Deleting an Object takes the Elements only it lists, and must not take the
// ones another Object lists too: those move before the delete is written.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newHomes } from '@/Function/shared/objectDelete';
import { hideObjectFromLists } from '@/Function/sync/explorerCache';
import { removeObjectFromExplorer, type ExplorerData } from '@/Function/sync/explorerPatch';
import { getQueryClient } from '@/lib/queryClient';

const tree = (): ExplorerData => ({
  objects: [
    { id: 'a', name: 'A', elements: [{ id: 'e1' }, { id: 'e2' }] },
    { id: 'b', name: 'B', elements: [{ id: 'e1' }] },
  ] as unknown as ExplorerData['objects'],
  rootElements: [],
});

describe('newHomes', () => {
  it('moves each Element once, to the first other Object that lists it', () => {
    const homes = newHomes([
      { element_id: 'e1', object_id: 'b' },
      { element_id: 'e1', object_id: 'c' },
      { element_id: 'e2', object_id: 'c' },
      { element_id: 'e3', object_id: 'b' },
    ]);
    expect([...homes]).toEqual([['b', ['e1', 'e3']], ['c', ['e2']]]);
  });
  it('is empty when no Element lives elsewhere', () => {
    expect(newHomes([]).size).toBe(0);
  });
});

describe('removeObjectFromExplorer', () => {
  it('drops the Object and leaves the others as they were', () => {
    const data = tree();
    const next = removeObjectFromExplorer(data, 'a');
    expect(next.objects.map((o) => o.id)).toEqual(['b']);
    expect(next.objects[0]).toBe(data.objects[1]);
  });
  it('returns the same data when the Object is not there', () => {
    const data = tree();
    expect(removeObjectFromExplorer(data, 'zz')).toBe(data);
  });
});

describe('hideObjectFromLists', () => {
  const qc = getQueryClient();
  afterEach(() => qc.clear());

  it('is not undone by a read that was under way, and puts the Object back when asked', async () => {
    const before = tree();
    qc.setQueryData(['explorer', '__all__'], before);
    let answer: (data: ExplorerData) => void = () => {};
    const read = qc.fetchQuery({
      queryKey: ['explorer', '__all__'], staleTime: 0,
      queryFn: () => new Promise<ExplorerData>((resolve) => { answer = resolve; }),
    }).catch(() => undefined);
    await vi.waitFor(() => expect(qc.isFetching({ queryKey: ['explorer'] })).toBe(1));

    const putBack = await hideObjectFromLists('a');
    answer(tree());
    await read;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(qc.getQueryData<ExplorerData>(['explorer', '__all__'])!.objects.map((o) => o.id)).toEqual(['b']);

    putBack();
    expect(qc.getQueryData<ExplorerData>(['explorer', '__all__'])!.objects.map((o) => o.id)).toEqual(['a', 'b']);
  });
});
