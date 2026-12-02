import { describe, expect, it } from 'vitest';
import { navigationAfterSpaceChange, navigationForView } from '@/Frame/navigationState';
import type { NavigationState } from '@/types/navigation';

describe('An Element opened from ⌘K', () => {
  const back = { view: 'note', objectId: 'prev-obj' };
  const opened: NavigationState = { objectId: 'obj', elementId: 'el', elementReturn: back };

  it('stays open on its own screen and is forgotten on any other', () => {
    expect(navigationForView(opened, 'domain-elements')).toBe(opened);
    expect(navigationForView(opened, 'note')).toMatchObject({ elementId: null, elementReturn: null, objectId: 'obj' });
    // Settings and the Clay screen come back to it.
    expect(navigationForView(opened, 'settings')).toBe(opened);
    expect(navigationForView(opened, 'ai')).toBe(opened);
    const plain = { objectId: null };
    expect(navigationForView(plain, 'note')).toBe(plain);
  });
  it('closes when another Space is opened', () => {
    expect(navigationAfterSpaceChange(opened)).toMatchObject({ elementId: null, elementReturn: null, objectId: null });
    // A personal Element has no Object, and still closes.
    expect(navigationAfterSpaceChange({ objectId: null, elementId: 'mine', elementReturn: back })).toMatchObject({ elementId: null, elementReturn: null });
  });
});

describe('A Space switch', () => {
  it('closes the open Object and keeps the rest', () => {
    expect(navigationAfterSpaceChange({ objectId: 'o', workerId: 'w' })).toEqual({ objectId: null, workerId: 'w' });
  });
  it('leaves a navigation with nothing open as it is', () => {
    const plain = { objectId: null, workerId: 'w' };
    expect(navigationAfterSpaceChange(plain)).toBe(plain);
  });
});
