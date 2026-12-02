import { describe, expect, it } from 'vitest';
import { interpolate, resolveLocale } from '../src/Function/i18n/locales';
import { MESSAGES } from '../src/Function/i18n/messages';

describe('i18n locale resolution', () => {
  it('normalizes supported regional language tags', () => {
    expect(resolveLocale('ja-JP')).toBe('ja');
    expect(resolveLocale('ko_KR')).toBe('ko');
    expect(resolveLocale('pt-BR')).toBe('en');
  });

  it('prefers a saved locale, then a supported browser locale', () => {
    expect(resolveLocale('fr', ['ja-JP'])).toBe('fr');
    expect(resolveLocale(null, ['de-DE', 'es-MX'])).toBe('es');
    expect(resolveLocale(null, ['de-DE'])).toBe('en');
  });

  it('interpolates named values without removing unknown placeholders', () => {
    expect(interpolate('Hello {name} {missing}', { name: 'Clayware' })).toBe('Hello Clayware {missing}');
  });

  it('keeps every non-English dictionary structurally complete', () => {
    const locales = Object.keys(MESSAGES) as Array<keyof typeof MESSAGES>;
    const expected = Object.keys(MESSAGES.ja).sort();
    for (const locale of locales) {
      expect(Object.keys(MESSAGES[locale]).sort()).toEqual(expected);
    }
  });

  it('keeps product concept names in English in every locale', () => {
    const concepts = ['Strategy', 'Execution', 'Sustainment', 'Strategy', 'Strategies', 'Phase', 'Timeline', 'Domain', 'Objects', 'Elements',
      'Inbox', 'Calendar', 'Notebook', 'Table', 'Team', 'People', 'Workload', 'Profile'];
    for (const locale of Object.keys(MESSAGES) as Array<keyof typeof MESSAGES>) {
      for (const name of concepts) expect(MESSAGES[locale][name], `${locale}:${name}`).toBe(name);
    }
  });

  it('includes translations for dynamic navigation and preference labels', () => {
    const required = [
      'New Element', 'New Object', 'New Portfolio', 'Go to Now', 'Open Inbox',
      'Visions', 'Domains', 'Open Notebook', 'Open Table', 'Open People', 'Open Workload',
      'Open Calendar', 'Full name', 'Short name', 'Username', 'Monday', 'Sunday',
      'Saturday', 'System', 'Light', 'Dark', 'Smaller', 'Small', 'Default', 'Large',
      'Larger', 'Remove {label} from the rail',
    ];
    for (const dictionary of Object.values(MESSAGES)) {
      for (const message of required) expect(dictionary[message], message).toBeTruthy();
    }
  });
});
