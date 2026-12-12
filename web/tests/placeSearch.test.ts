import { describe, expect, it } from 'vitest';

const { runPlaceSearch, distanceMeters } = await import(
  new URL('../../supabase/functions/_shared/placeSearch.ts', import.meta.url).pathname
);

const PHOTON = { features: [{
  geometry: { coordinates: [139.5797, 35.7032] },
  properties: { name: '吉祥寺駅', city: '武蔵野市', state: '東京都', postcode: '180-0004', osm_key: 'railway', osm_value: 'station', osm_id: 123, osm_type: 'N' },
}] };
const OVERPASS = { elements: [
  { type: 'node', id: 2, lat: 35.7042, lon: 139.5797, tags: { name: '遠いカフェ', amenity: 'cafe' } },
  { type: 'node', id: 1, lat: 35.7034, lon: 139.5797, tags: { name: '近いカフェ', amenity: 'cafe', opening_hours: 'Mo-Su 08:00-20:00', phone: '+81 422 00 0000', 'addr:city': '武蔵野市' } },
  { type: 'node', id: 3, lat: 35.7033, lon: 139.5797, tags: { amenity: 'cafe' } },
] };

function fakeFetch(seen: string[] = []) {
  return async (url: string, init?: { body?: string }) => {
    seen.push(url + ' ' + decodeURIComponent((init?.body ?? '').replace(/^data=/, '')));
    const body = url.includes('photon') ? PHOTON : OVERPASS;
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

  it('finds what is around, nearest first, hours only when recorded', async () => {
    const seen: string[] = [];
    const out = await runPlaceSearch({ near: '吉祥寺駅', kind: 'cafe', radiusMeters: 500 }, fakeFetch(seen));
    expect(out.ok).toBe(true);
    const data = out.data as { places: Record<string, unknown>[] };
    expect(data.places.map((p) => p.name)).toEqual(['近いカフェ', '遠いカフェ']);
    expect(data.places[0].openingHours).toBe('Mo-Su 08:00-20:00');
    expect(data.places[1].openingHours).toBe('');
    expect(seen[1]).toContain('["amenity"="cafe"](around:500,35.7032,139.5797)');
  });

  it('a kind outside the closed list never becomes query language', async () => {
    const out = await runPlaceSearch({ near: 'x', kind: 'cafe"];out;//' }, fakeFetch());
    expect(out.ok).toBe(false);
    expect(distanceMeters(35.7032, 139.5797, 35.7042, 139.5797)).toBe(111);
  });
  it('falls back to an exact-name Overpass search when Photon refuses', async () => {
    const fetch403 = async (url: string) => url.includes('photon')
      ? { ok: false, status: 403, json: async () => ({}) }
      : { ok: true, status: 200, text: async () => JSON.stringify({ elements: [{ type: 'node', id: 9, lat: 35.7032, lon: 139.5797, tags: { name: '吉祥寺駅', railway: 'station' } }] }), json: async () => ({ elements: [{ type: 'node', id: 9, lat: 35.7032, lon: 139.5797, tags: { name: '吉祥寺駅', railway: 'station' } }] }) };
    const out = await runPlaceSearch({ query: '吉祥寺駅' }, fetch403);
    expect(out.ok).toBe(true);
    expect((out.data as { places: Record<string, unknown>[] }).places[0]).toMatchObject({ name: '吉祥寺駅', kind: 'railway=station' });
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
