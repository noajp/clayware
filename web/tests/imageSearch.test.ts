import { describe, expect, it } from 'vitest';

const { runImageSearch, commonsAllows } = await import(
  new URL('../../supabase/functions/_shared/imageSearch.ts', import.meta.url).pathname
);

function fakeFetch(routes: Record<string, { status?: number; body: unknown }>, seen: string[] = []) {
  return async (url: string) => {
    seen.push(url);
    const route = routes[new URL(url).host];
    if (!route) throw new Error('no route');
    return { ok: (route.status ?? 200) < 300, status: route.status ?? 200, json: async () => route.body };
  };
}

const OPENVERSE = { results: [{
  title: 'Kichijoji', url: 'https://live.staticflickr.com/x.jpg', thumbnail: 'https://api.openverse.org/t.jpg',
  foreign_landing_url: 'https://www.flickr.com/photos/a/1', license: 'by', license_version: '2.0',
  license_url: 'https://creativecommons.org/licenses/by/2.0/', creator: 'ann',
  attribution: '"Kichijoji" by ann is licensed under CC BY 2.0.', width: 1024, height: 683,
}] };
const COMMONS = { query: { pages: [
  { index: 2, title: 'File:NC only.jpg', imageinfo: [{ url: 'https://upload.wikimedia.org/nc.jpg', thumburl: 'https://upload.wikimedia.org/nct.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:NC', width: 800, height: 600, extmetadata: { LicenseShortName: { value: 'CC BY-NC 4.0' }, Artist: { value: 'bob' } } }] },
  { index: 1, title: 'File:Station.jpg', imageinfo: [{ url: 'https://upload.wikimedia.org/s.jpg', thumburl: 'https://upload.wikimedia.org/st.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Station.jpg', width: 1600, height: 1200, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' }, Artist: { value: '<a href="#">cat</a>' } } }] },
] } };

describe('B5 image search', () => {
  it('returns usable images with their license and credit, commercial by default', async () => {
    const seen: string[] = [];
    const out = await runImageSearch({ query: 'Kichijoji' },
      fakeFetch({ 'api.openverse.org': { body: OPENVERSE }, 'commons.wikimedia.org': { body: COMMONS } }, seen));
    expect(out.ok).toBe(true);
    const data = out.data as { images: Record<string, unknown>[]; sources: { source: string; count: number }[] };
    expect(seen.find((u) => u.includes('openverse'))).toContain('license_type=commercial');
    // The NC Commons file is out under the commercial default.
    expect(data.sources.map((s) => [s.source, s.count])).toEqual([['openverse', 1], ['commons', 1]]);
    expect(data.images[0]).toMatchObject({ license: 'BY 2.0', creator: 'ann' });
    expect(data.images[1]).toMatchObject({ title: 'Station.jpg', license: 'CC BY-SA 4.0', creator: 'cat' });
    expect(String(data.images[1].attribution)).toContain('CC BY-SA 4.0');
  });

  it('a failing source says so; all failing fails', async () => {
    const out = await runImageSearch({ query: 'x' },
      fakeFetch({ 'api.openverse.org': { status: 429, body: {} }, 'commons.wikimedia.org': { body: COMMONS } }));
    expect(out.ok).toBe(true);
    const bad = await runImageSearch({ query: 'x', sources: ['openverse'] },
      fakeFetch({ 'api.openverse.org': { status: 429, body: {} } }));
    expect(bad.ok).toBe(false);
  });

  it('license names gate the asked use', () => {
    expect(commonsAllows('CC BY-NC 4.0', 'commercial')).toBe(false);
    expect(commonsAllows('CC BY-ND 4.0', 'modification')).toBe(false);
    expect(commonsAllows('Public domain', 'commercial')).toBe(true);
    expect(commonsAllows('', 'commercial')).toBe(false);
  });
});
