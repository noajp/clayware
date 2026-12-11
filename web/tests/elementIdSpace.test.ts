import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const board = await import(new URL('../../supabase/functions/_shared/boardTools.ts', import.meta.url).pathname);

// Display ids are numbered per Space: ELE_OBJ-005 names one Element in each
// Space a person can see. Lookups through a client scoped to a Space look
// there first, so a run finds its own Space's Element instead of giving up.

describe('pickElementHit', () => {
  const none = async () => [] as string[];

  it('takes the one Element the Space has, whatever other Spaces have', async () => {
    let askedEverywhere = false;
    const id = await board.pickElementHit(['in-space'], async () => { askedEverywhere = true; return ['a', 'b']; });
    expect(id).toBe('in-space');
    expect(askedEverywhere).toBe(false);
  });

  it('gives up when the Space itself has two', async () => {
    expect(await board.pickElementHit(['a', 'b'], async () => ['a'])).toBeNull();
  });

  it('falls back to exactly one visible match when the Space has none (a personal Element)', async () => {
    expect(await board.pickElementHit([], async () => ['personal'])).toBe('personal');
    expect(await board.pickElementHit([], async () => ['x', 'y'])).toBeNull();
    expect(await board.pickElementHit([], none)).toBeNull();
  });

  it('without a Space, keeps the old rule: exactly one visible match', async () => {
    expect(await board.pickElementHit(null, async () => ['only'])).toBe('only');
    expect(await board.pickElementHit(null, async () => ['x', 'y'])).toBeNull();
  });
});

describe('scopeElementIdsToSpace', () => {
  it('scopes one client and not another', () => {
    const a = {} as never;
    const b = {} as never;
    board.scopeElementIdsToSpace(a, 'space-1');
    expect(board.elementIdSpaceOf(a)).toBe('space-1');
    expect(board.elementIdSpaceOf(b)).toBeNull();
    board.scopeElementIdsToSpace(a, null);
    expect(board.elementIdSpaceOf(a)).toBeNull();
  });

  it('the clay engine scopes its per-run client to the run\'s Space', () => {
    const src = readFileSync(new URL('../../supabase/functions/clay/index.ts', import.meta.url), 'utf8');
    expect(src).toContain('scopeElementIdsToSpace(userDb, run.activity_space_id)');
  });
});
