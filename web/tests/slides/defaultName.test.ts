import { expect, it } from 'vitest';
import { DEFAULT_DECK_NAMES } from '@/ActivitySpace/work/artifacts/slides/kata/model/defaultName';
import { SURFACE_TRANSLATIONS } from '@/Function/i18n/surfaceMessages';

// The names are written out so the Slides store does not load every language's
// catalog; they must stay the catalog's own words for 'Untitled deck'.
it('knows the default deck name in every language the catalog has', () => {
  const catalog = ['Untitled deck', ...(['ja', 'ko', 'fr', 'es'] as const).map((l) => SURFACE_TRANSLATIONS[l]['Untitled deck'])];
  expect([...DEFAULT_DECK_NAMES].sort()).toEqual([...catalog].sort());
});
