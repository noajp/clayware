import { describe, expect, it } from 'vitest';

const { runPlaceSearch, distanceMeters } = await import(
  new URL('../../supabase/functions/_shared/placeSearch.ts', import.meta.url).pathname
);

const PHOTON = { features: [{
  geometry: { coordinates: [139.5797, 35.7032] },
  properties: { name: '吉祥寺駅', city: '武蔵野市', state: '東京都', postcode: '180-0004', osm_key: 'railway', osm_value: 'station', osm_id: 123, osm_type: 'N' },
}] };
function fakeFetch(seen: string[] = []) {
  return async (url: string, init?: { body?: string }) => {
    seen.push(url + ' ' + decodeURIComponent((init?.body ?? '').replace(/^data=/, '')));
    const body = PHOTON;
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
}

describe('B6 place search', () => {
  it('geocodes a name with its address', async () => {
    const out = await runPlaceSearch({ query: '吉祥寺駅' }, fakeFetch());
    expect(out.ok).toBe(true);
    const data = out.data as { places: Record<string, unknown>[] };
    expect(data.places[0]).toMatchObject({ name: '吉祥寺駅', lat: 35.7032, kind: 'railway=station' });
  });

  it('nearby search is disabled without contacting any Overpass instance', async () => {
    const seen: string[] = [];
    const out = await runPlaceSearch({ near: '吉祥寺駅', kind: 'cafe', radiusMeters: 500 }, fakeFetch(seen));
    expect(out.ok).toBe(false);
    expect(out.error).toContain('周辺施設検索は現在利用できません');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('photon');
  });

  it('a kind outside the closed list never becomes query language', async () => {
    const out = await runPlaceSearch({ near: 'x', kind: 'cafe"];out;//' }, fakeFetch());
    expect(out.ok).toBe(false);
    expect(distanceMeters(35.7032, 139.5797, 35.7042, 139.5797)).toBe(111);
  });
  it('does not fall back to Overpass when geocoding finds nothing', async () => {
    const seen: string[] = [];
    const f = async (url: string) => {
      seen.push(url);
      if (url.includes('photon')) return { ok: false, status: 403, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ search: [] }) };
    };
    const out = await runPlaceSearch({ query: '存在しない場所' }, f);
    expect(out.ok).toBe(true);
    expect((out.data as { places: unknown[] }).places).toEqual([]);
    expect(seen.some((u) => u.includes('overpass'))).toBe(false);
  });
  it('uses Wikidata coordinates when Photon refuses', async () => {
    const f = async (url: string) => {
      if (url.includes('photon')) return { ok: false, status: 403, json: async () => ({}) };
      if (url.includes('wbsearchentities')) return { ok: true, status: 200, json: async () => ({ search: [{ id: 'Q1' }] }) };
      return { ok: true, status: 200, json: async () => ({ entities: { Q1: {
        labels: { ja: { value: '吉祥寺駅' } }, descriptions: { ja: { value: '武蔵野市の駅' } },
        claims: { P625: [{ mainsnak: { datavalue: { value: { latitude: 35.7032, longitude: 139.5797 } } } }] },
      } } }) };
    };
    const out = await runPlaceSearch({ query: '吉祥寺駅' }, f);
    expect((out.data as { places: Record<string, unknown>[] }).places[0]).toMatchObject({ name: '吉祥寺駅', lat: 35.7032 });
  });
});
