import { describe, expect, it } from 'vitest';
import { interpolate } from '../src/Function/i18n/locales';
import { MESSAGES } from '../src/Function/i18n/messages';

// The connection card's waiting line (ConnectRequestCard, and the
// credential cards beside it). The work text is authored by the agent in
// the person's language, usually as a full clause — the measured
// production example was "Google Drive の認証が失効しており、TC-008 など
// Drive を使うテストが実行できない". The template around it must be one
// sentence in the viewer's language with the work as its subject, the
// same shape as its credential sibling: a label-and-colon fragment
// ("この接続を待っている仕事：{work}") reads as a broken, mixed sentence
// around a full clause, and any surface that falls back to the English
// source shows the fragment against the Japanese work verbatim
// (observed in the panel, 2026-11-30).
const WORK = 'Google Drive の認証が失効しており、Drive を使うテストが実行できない';
const CONNECTION = '{work} is waiting on this connection';
const CREDENTIAL = '{work} is waiting on this credential';

describe('the connection card waiting line', () => {
  it('renders in Japanese as one sentence with the work as its subject', () => {
    expect(interpolate(MESSAGES.ja[CONNECTION], { work: WORK })).toBe(`${WORK} はこの接続を待っています`);
    expect(interpolate(MESSAGES.ja[CREDENTIAL], { work: WORK })).toBe(`${WORK} はこの認証情報を待っています`);
  });

  it('leaves no English template fragment against the work in any locale', () => {
    for (const locale of ['ja', 'ko', 'fr', 'es'] as const) {
      const rendered = interpolate(MESSAGES[locale][CONNECTION], { work: WORK });
      expect(rendered, locale).not.toContain('is waiting on this connection');
      expect(rendered, locale).toContain(WORK);
    }
  });

  it('keeps both waiting templates in the same work-first shape in every locale', () => {
    for (const locale of ['ja', 'ko', 'fr', 'es'] as const) {
      expect(MESSAGES[locale][CONNECTION], locale).toMatch(/^\{work\}/);
      expect(MESSAGES[locale][CREDENTIAL], locale).toMatch(/^\{work\}/);
    }
  });
});
