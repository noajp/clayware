import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/queryClient', () => ({ getQueryClient: () => ({}) }));
vi.mock('@/hooks/sharedRealtime', () => ({ retainChannel: () => () => {} }));
vi.mock('@/hooks/realtimePings', () => ({ fetchPingedElements: async () => [], fetchPingedObjects: async () => [] }));

describe('mergePings', () => {
  it('gathers pings of one kind and operation into one, ids once each', async () => {
    const { mergePings } = await import('@/Function/sync/userStream');
    const merged = mergePings([
      { k: 'el', op: 'U', ids: ['a', 'b'] },
      { k: 'el', op: 'U', ids: ['b', 'c'] },
      { k: 'el', op: 'D', ids: ['a'] },
      { k: 'cm', op: 'U', ids: ['a'] },
    ]);
    expect(merged).toEqual([
      { k: 'el', op: 'U', ids: ['a', 'b', 'c'], els: [], all: undefined },
      { k: 'el', op: 'D', ids: ['a'], els: [], all: undefined },
      { k: 'cm', op: 'U', ids: ['a'], els: [], all: undefined },
    ]);
  });

  it('keeps "read everything again" once any ping of the kind says so', async () => {
    const { mergePings } = await import('@/Function/sync/userStream');
    const [one] = mergePings([{ k: 'el', op: 'U', ids: ['a'] }, { k: 'el', op: 'U', all: true }]);
    expect(one.all).toBe(true);
  });

  it('carries the Elements that went with a deleted Object', async () => {
    const { mergePings } = await import('@/Function/sync/userStream');
    const [one] = mergePings([{ k: 'ob', op: 'D', ids: ['o1'], els: ['e1'] }, { k: 'ob', op: 'D', ids: ['o2'], els: ['e2'] }]);
    expect(one).toMatchObject({ ids: ['o1', 'o2'], els: ['e1', 'e2'] });
  });
});
