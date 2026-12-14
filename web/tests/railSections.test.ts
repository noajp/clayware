import { describe, expect, it } from 'vitest';
import { RAIL_SECTIONS, orderRailKeys, railSectionOf } from '@/Frame/railSections';

describe('railSectionOf', () => {
  it('puts each screen under its place on the rail', () => {
    expect(railSectionOf('ai')).toBe('action');
    expect(railSectionOf('inbox')).toBe('inbox');
    expect(railSectionOf('note')).toBe('note');
    expect(['vision', 'portfolio', 'objects', 'element'].map(railSectionOf))
      .toEqual(Array(4).fill('work'));
    expect(['team', 'workload'].map(railSectionOf)).toEqual(['team', 'team']);
  });
  it('leaves Settings and the tools under none of them', () => {
    expect(['settings', 'sustainment', 'my-elements', 'profile', 'calendar', 'tables', 'files', 'slides', 'nope'].map(railSectionOf)).toEqual(Array(9).fill(null));
  });
  it('lists Inbox, Action, Work and Notebook at the top, Team at the foot', () => {
    expect(RAIL_SECTIONS.filter((s) => !s.foot).map((s) => s.id)).toEqual(['inbox', 'action', 'work', 'note']);
    expect(RAIL_SECTIONS.filter((s) => s.foot).map((s) => s.id)).toEqual(['team']);
  });
});

describe('orderRailKeys', () => {
  const keys = ['place:action', 'place:work', 'sustainment:a', 'sustainment:b'];
  it('keeps the default order when nothing is saved', () => {
    expect(orderRailKeys(keys, null)).toEqual(keys);
  });
  it('follows the saved order, then adds what was not placed yet', () => {
    expect(orderRailKeys(keys, ['sustainment:b', 'place:action'])).toEqual(['sustainment:b', 'place:action', 'place:work', 'sustainment:a']);
  });
  it('drops keys no longer on the rail and repeated keys', () => {
    expect(orderRailKeys(keys, ['sustainment:gone', 'place:work', 'place:work'])).toEqual(['place:work', 'place:action', 'sustainment:a', 'sustainment:b']);
  });
  it('reads an order saved under the places\' former ids', () => {
    expect(orderRailKeys(keys, ['place:activity', 'sustainment:b', 'place:assistant'])).toEqual(['place:work', 'sustainment:b', 'place:action', 'sustainment:a']);
  });
});
