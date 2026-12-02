import { describe, expect, it } from 'vitest';
import {
  EMPTY_SPACE_SETTINGS, isNotThereYet, mergeTypes, settingsErrorMessage, spaceTypes, typeIconNames,
} from '@/Function/settings/spaceCatalog';

describe('types', () => {
  const store = (element_types: string[], element_type_icons: Record<string, string> = {}) =>
    ({ element_types, element_type_icons, object_types: [], object_type_icons: {} });

  it('lists a name once whatever its case, in the order first met, with the first icon', () => {
    expect(mergeTypes([store(['Bug', 'Task']), store(['task', 'Idea'], { task: '🧩' }), store(['Task'], { Task: '🔥' })], 'element')).toEqual([
      { name: 'Bug', icon: null }, { name: 'Task', icon: '🧩' }, { name: 'Idea', icon: null },
    ]);
  });

  it('ignores an icon kept for a type nothing lists', () => {
    expect(mergeTypes([store([], { Gone: '🔥' })], 'element')).toEqual([]);
  });
});

describe('the Space’s types', () => {
  const settings = { ...EMPTY_SPACE_SETTINGS, element_types: ['Bug', 'Task'], element_type_icons: { bug: 'A', Task: 'B' } };
  it('carries each icon, whatever the case it is held under', () => {
    expect(spaceTypes(settings, 'element')).toEqual([{ name: 'Bug', icon: 'A' }, { name: 'Task', icon: 'B' }]);
    expect(typeIconNames(settings, 'element', 'BUG')).toEqual(['bug']);
  });
});

describe('what a failed write says', () => {
  it('never names the row a refusal was about', () => {
    expect(settingsErrorMessage({ code: '42501', message: 'Only an owner of this Space can change its settings' })).toBe('You don’t have permission to change this.');
    expect(settingsErrorMessage({ code: 'P0002', message: 'not found' })).toBe('You don’t have permission to change this.');
    expect(settingsErrorMessage(new Error('Network down'))).toBe('Network down');
    expect(settingsErrorMessage(null)).toBe('Something went wrong while saving.');
  });

  it('does not read a database that is not migrated yet as a refusal', () => {
    for (const code of ['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205']) expect(isNotThereYet({ code })).toBe(true);
    expect(isNotThereYet({ code: '42501' })).toBe(false);
    expect(isNotThereYet(null)).toBe(false);
    expect(settingsErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toBe('Something went wrong while saving.');
  });
});
