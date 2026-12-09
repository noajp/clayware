import { describe, expect, it } from 'vitest';
import { RAIL_SECTIONS, orderRailKeys, railSectionOf } from '@/Frame/railSections';

describe('railSectionOf', () => {
  it('puts each screen under its place on the rail', () => {
    expect(railSectionOf('ai')).toBe('assistant');
    expect(railSectionOf('inbox')).toBe('inbox');
    expect(['calendar', 'schedule'].map(railSectionOf)).toEqual(['calendar', 'calendar']);
    expect(['vision', 'strategy', 'objects', 'element'].map(railSectionOf))
      .toEqual(Array(4).fill('activity'));
    expect(['team', 'workload'].map(railSectionOf)).toEqual(['team', 'team']);
    expect(railSectionOf('note')).toBe('note');
  });
  it('leaves Settings and the tools under none of them', () => {
    expect(['settings', 'sustainment', 'my-elements', 'profile', 'tables', 'files', 'slides', 'nope'].map(railSectionOf)).toEqual(Array(8).fill(null));
  });
  it('lists Clay, Activity, Inbox, Calendar and Note at the top, Team at the foot', () => {
    expect(RAIL_SECTIONS.filter((s) => !s.foot).map((s) => s.id)).toEqual(['assistant', 'activity', 'inbox', 'calendar', 'note']);
    expect(RAIL_SECTIONS.filter((s) => s.foot).map((s) => s.id)).toEqual(['team']);
  });
});

describe('orderRailKeys', () => {
  const keys = ['place:assistant', 'place:activity', 'sustainment:a', 'sustainment:b'];
  it('keeps the default order when nothing is saved', () => {
    expect(orderRailKeys(keys, null)).toEqual(keys);
  });
  it('follows the saved order, then adds what was not placed yet', () => {
    expect(orderRailKeys(keys, ['sustainment:b', 'place:assistant'])).toEqual(['sustainment:b', 'place:assistant', 'place:activity', 'sustainment:a']);
  });
  it('drops keys no longer on the rail and repeated keys', () => {
    expect(orderRailKeys(keys, ['sustainment:gone', 'place:activity', 'place:activity'])).toEqual(['place:activity', 'place:assistant', 'sustainment:a', 'sustainment:b']);
  });
});
