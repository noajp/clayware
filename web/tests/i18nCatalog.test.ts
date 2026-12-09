// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES } from '@/Function/i18n/messages';

const web = join(__dirname, '..');

describe('scripts/i18n-catalogs.mjs', () => {
  // A production build reads only these files: whatever they lack shows in English.
  it('writes each language exactly as the catalog has it', () => {
    execFileSync(process.execPath, [join(web, 'scripts', 'i18n-catalogs.mjs')], { cwd: web, stdio: 'pipe' });
    for (const locale of Object.keys(MESSAGES) as Array<keyof typeof MESSAGES>) {
      const written = JSON.parse(readFileSync(join(web, 'public', 'i18n', `${locale}.json`), 'utf8'));
      expect(written).toEqual(MESSAGES[locale]);
    }
  });
});

describe('catalog', () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { delete window.__claywareCatalog; });

  it('has nothing to load for English', async () => {
    const { getCatalog, loadCatalog } = await import('@/Function/i18n/catalog');
    await loadCatalog('en');
    expect(getCatalog('en')).toBeNull();
  });

  it('loads a language once and tells its listeners', async () => {
    const { getCatalog, loadCatalog, subscribeCatalogs, catalogVersion } = await import('@/Function/i18n/catalog');
    const heard = vi.fn();
    subscribeCatalogs(heard);
    expect(getCatalog('ja')).toBeNull();
    await Promise.all([loadCatalog('ja'), loadCatalog('ja')]);
    expect(getCatalog('ja')).toEqual(MESSAGES.ja);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(catalogVersion()).toBe(1);
  });

  it('takes what the head of the page already downloaded, on the first read', async () => {
    const data = { Cancel: 'X' };
    window.__claywareCatalog = { locale: 'ko', promise: Promise.resolve(data), data };
    const { getCatalog } = await import('@/Function/i18n/catalog');
    expect(getCatalog('ko')).toBe(data);
    expect(getCatalog('fr')).toBeNull();
  });

  it('tries again after a failed fetch instead of staying in English', async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.doMock('@/Function/i18n/messages', () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return { MESSAGES: { ja: { Cancel: 'キャンセル' } } };
    });
    try {
      const { getCatalog, loadCatalog } = await import('@/Function/i18n/catalog');
      await loadCatalog('ja');
      expect(getCatalog('ja')).toBeNull();
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.waitFor(() => expect(getCatalog('ja')).toEqual({ Cancel: 'キャンセル' }));
    } finally {
      vi.doUnmock('@/Function/i18n/messages');
      vi.useRealTimers();
    }
  });
});
