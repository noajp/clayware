import { describe, expect, it } from 'vitest';
import { followsInSpace, type Followed } from '@/hooks/followData';

// Following shows the open Space's records only: what is followed in one
// company's Space never surfaces in another's.
const row = (id: string, spaceId: string | null): Followed => ({ kind: 'object', id, label: id, objectId: id, domainId: null, status: null, spaceId });

describe('followsInSpace', () => {
  const follows = [row('a1', 'space-a'), row('b1', 'space-b'), row('a2', 'space-a'), row('x', null)];
  it('keeps the open Space’s, in order', () => {
    expect(followsInSpace(follows, 'space-a').map((f) => f.id)).toEqual(['a1', 'a2']);
  });
  it('shows nothing before a Space is known', () => {
    expect(followsInSpace(follows, null)).toEqual([]);
  });
  it('does not list a followed Domain', () => {
    expect(followsInSpace([{ ...row('d1', 'space-a'), kind: 'domain' }, row('a1', 'space-a')], 'space-a').map((f) => f.id)).toEqual(['a1']);
  });
});
