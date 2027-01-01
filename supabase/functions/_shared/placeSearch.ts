// Places from OpenStreetMap, with the terms of each public service kept.
// Photon (komoot's public geocoder, fair use, no SLA) and Wikidata turn a
// name or an address into coordinates. Nearby facility search is disabled
// pending a contracted places service or Clayware's own search base; see
// the note at overpass() below.
//
// Nominatim's public server is deliberately not used: its policy forbids
// building it in as a generic place-search service. The Photon endpoint is
// one constant, so a self-hosted or contracted instance replaces it in one
// line when volume grows. Data © OpenStreetMap contributors (ODbL).

import type { ToolDef, ToolResult } from "./boardTools.ts";

export const PHOTON_URL = "https://photon.komoot.io/api/";

/** Nearby facility search is disabled until Clayware has a contracted
 *  places service or its own Overpass installation. On 2026-12-13
 *  overpass-api.de told production: "Your queries are permanently banned
 *  from overpass-api.de. Please install your own Overpass API or use a
 *  commercial service." Do not route the same feature to another public
 *  instance as a workaround. */
const overpassAttempts: string[] = [];

async function overpass(_fetchImpl: typeof fetch, _ql: string): Promise<Record<string, unknown>> {
  overpassAttempts.length = 0;
  throw new Error("周辺施設検索は現在利用できません。契約済みの場所検索サービス、または自前運用の検索基盤が用意できるまで停止しています");
}

/** What the Agent may ask Overpass for, as OSM tag filters. A closed list, so a
 *  model phrase never becomes query language. */
export const PLACE_KINDS: Record<string, string[]> = {
  cafe: ['["amenity"="cafe"]'],
  restaurant: ['["amenity"="restaurant"]'],
  bar: ['["amenity"="bar"]', '["amenity"="pub"]'],
  convenience: ['["shop"="convenience"]'],
  supermarket: ['["shop"="supermarket"]'],
  hotel: ['["tourism"="hotel"]'],
  station: ['["railway"="station"]', '["public_transport"="station"]'],
  parking: ['["amenity"="parking"]'],
  hospital: ['["amenity"="hospital"]', '["amenity"="clinic"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  bank: ['["amenity"="bank"]'],
  atm: ['["amenity"="atm"]'],
  post_office: ['["amenity"="post_office"]'],
  park: ['["leisure"="park"]'],
  coworking: ['["amenity"="coworking_space"]', '["office"="coworking"]'],
  library: ['["amenity"="library"]'],
  fuel: ['["amenity"="fuel"]'],
  laundry: ['["shop"="laundry"]'],
};

export const PLACE_SEARCH_TOOLS: ToolDef[] = [
  {
    name: "placeSearch",
    description:
      "場所の名前・住所から座標と住所を引く。周辺施設検索（near+kind）は、契約済みの場所検索サービスまたは自前運用の検索基盤が用意できるまで停止中。評価や口コミは web_search で補う。出典は © OpenStreetMap contributors / Wikidata。",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "場所の名前や住所（near+kind のときは省略可）" },
        near: { type: "string", description: "中心にする地名・駅名・住所" },
        kind: { type: "string", enum: Object.keys(PLACE_KINDS), description: "探す施設の種類" },
        radiusMeters: { type: "integer", minimum: 100, maximum: 5000, description: "near からの半径（既定 800）" },
        limit: { type: "integer", minimum: 1, maximum: 30, description: "最大件数（既定 10）" },
      },
      additionalProperties: false,
    },
    examples: [
      { query: "吉祥寺駅" },
      { near: "吉祥寺駅", kind: "cafe", radiusMeters: 500 },
    ],
  },
];

export const PLACE_SEARCH_TOOL_NAMES = new Set(PLACE_SEARCH_TOOLS.map((t) => t.name));

const UA = "Clayware/1.0 (+https://clayware.app)";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function rows(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
}

/** Pure. Metres between two points. */
export function distanceMeters(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = 6_371_000;
  const dLat = (bLat - aLat) * Math.PI / 180;
  const dLon = (bLon - aLon) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * Math.PI / 180) * Math.cos(bLat * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(h)));
}

export interface Geocoded {
  name: string;
  address: string;
  lat: number;
  lon: number;
  kind: string;
  osmUrl: string;
}

async function geocodeWikidata(fetchImpl: typeof fetch, q: string, limit: number): Promise<Geocoded[]> {
  const api = "https://www.wikidata.org/w/api.php";
  const headers = { accept: "application/json", "user-agent": UA };
  const search = new URLSearchParams({
    action: "wbsearchentities", search: q, language: "ja", uselang: "ja",
    format: "json", limit: String(Math.min(10, limit)),
  });
  const res = await fetchImpl(`${api}?${search}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);
  const hits = rows((await res.json() as Record<string, unknown>).search);
  const ids = hits.map((h) => str(h.id)).filter(Boolean);
  if (!ids.length) return [];
  const get = new URLSearchParams({
    action: "wbgetentities", ids: ids.join("|"), props: "claims|labels|descriptions",
    languages: "ja|en", format: "json",
  });
  const res2 = await fetchImpl(`${api}?${get}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res2.ok) throw new Error(`Wikidata HTTP ${res2.status}`);
  const entities = ((await res2.json() as Record<string, unknown>).entities ?? {}) as Record<string, Record<string, unknown>>;
  return ids.flatMap((id) => {
    const e = entities[id];
    if (!e) return [];
    const claims = (e.claims ?? {}) as Record<string, unknown>;
    const coord = (rows(claims.P625)[0]?.mainsnak as Record<string, unknown> | undefined)
      ?.datavalue as Record<string, unknown> | undefined;
    const value = (coord?.value ?? {}) as Record<string, unknown>;
    const lat = num(value.latitude);
    const lon = num(value.longitude);
    if (lat === undefined || lon === undefined) return [];
    const pick = (o: unknown) => {
      const m = (o ?? {}) as Record<string, Record<string, unknown>>;
      return str(m.ja?.value) || str(m.en?.value);
    };
    return [{
      name: pick(e.labels) || q, address: pick(e.descriptions), lat, lon,
      kind: "wikidata", osmUrl: `https://www.wikidata.org/wiki/${id}`,
    }];
  });
}

async function geocode(fetchImpl: typeof fetch, q: string, limit: number): Promise<Geocoded[]> {
  try {
    const found = await geocodePhoton(fetchImpl, q, limit);
    if (found.length) return found;
  } catch { /* fall through */ }
  // Wikidata holds coordinates (P625) for stations, facilities and towns,
  // keyless and without the datacentre refusal.
  try {
    const wiki = await geocodeWikidata(fetchImpl, q, limit);
    if (wiki.length) return wiki;
  } catch { /* fall through */ }
  return [];
}

async function geocodePhoton(fetchImpl: typeof fetch, q: string, limit: number): Promise<Geocoded[]> {
  const p = new URLSearchParams({ q, limit: String(limit) });
  const res = await fetchImpl(`${PHOTON_URL}?${p}`, {
    headers: { accept: "application/json", "user-agent": UA },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Photon HTTP ${res.status}`);
  const data = await res.json() as Record<string, unknown>;
  return rows(data.features).flatMap((f) => {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const coords = ((f.geometry as Record<string, unknown> | undefined)?.coordinates ?? []) as unknown[];
    const lon = num(coords[0]);
    const lat = num(coords[1]);
    if (lat === undefined || lon === undefined) return [];
    const address = [props.postcode, props.state, props.city, props.district, props.street, props.housenumber]
      .map(str).filter(Boolean).join(" ");
    const type = str(props.osm_type) === "N" ? "node" : str(props.osm_type) === "W" ? "way" : "relation";
    return [{
      name: str(props.name),
      address,
      lat,
      lon,
      kind: [str(props.osm_key), str(props.osm_value)].filter(Boolean).join("="),
      osmUrl: props.osm_id ? `https://www.openstreetmap.org/${type}/${props.osm_id}` : "",
    }];
  });
}

async function around(
  fetchImpl: typeof fetch,
  center: Geocoded,
  kind: string,
  radius: number,
  limit: number,
) {
  const filters = PLACE_KINDS[kind];
  // A bounding box, not around: the public instances answered around
  // queries with empty 200s under load (measured 2026-12-12), while a
  // box is the indexed shape they serve all day. Distance is computed
  // here and the circle cut after.
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.cos(center.lat * Math.PI / 180));
  const box = `${center.lat - dLat},${center.lon - dLon},${center.lat + dLat},${center.lon + dLon}`;
  const body = filters.map((f) => `nwr${f}(${box});`).join("");
  const ql = `[out:json][timeout:60];(${body});out center ${limit * 4};`;
  const data = await overpass(fetchImpl, ql);
  if (str(data.remark) && !rows(data.elements).length) throw new Error(`Overpass: ${str(data.remark)}`);
  return rows(data.elements).flatMap((e) => {
    const tags = (e.tags ?? {}) as Record<string, unknown>;
    const c = (e.center ?? {}) as Record<string, unknown>;
    const lat = num(e.lat) ?? num(c.lat);
    const lon = num(e.lon) ?? num(c.lon);
    if (lat === undefined || lon === undefined || !str(tags.name)) return [];
    const address = [tags["addr:postcode"], tags["addr:province"], tags["addr:city"], tags["addr:suburb"], tags["addr:street"], tags["addr:housenumber"]]
      .map(str).filter(Boolean).join(" ");
    return [{
      name: str(tags.name),
      address,
      lat,
      lon,
      distanceMeters: distanceMeters(center.lat, center.lon, lat, lon),
      openingHours: str(tags.opening_hours),
      phone: str(tags.phone) || str(tags["contact:phone"]),
      website: str(tags.website) || str(tags["contact:website"]),
      osmUrl: `https://www.openstreetmap.org/${str(e.type)}/${e.id}`,
    }];
  }).filter((p) => p.distanceMeters <= radius).sort((a, b) => a.distanceMeters - b.distanceMeters).slice(0, limit);
}

export async function runPlaceSearch(
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<ToolResult> {
  const limit = Math.min(30, Math.max(1, Math.floor(num(input.limit) ?? 10)));
  const near = str(input.near).trim();
  const kind = str(input.kind);
  try {
    if (near && kind) {
      if (!PLACE_KINDS[kind]) return { ok: false, error: `kind は ${Object.keys(PLACE_KINDS).join(" / ")} のどれかです` };
      const [center] = await geocode(fetchImpl, near, 1);
      if (!center) return { ok: false, error: `「${near}」の場所が分かりませんでした` };
      const radius = Math.min(5000, Math.max(100, Math.floor(num(input.radiusMeters) ?? 800)));
      const places = await around(fetchImpl, center, kind, radius, limit);
      return { ok: true, data: { center, kind, radiusMeters: radius, places, ...(places.length ? {} : { note: `周辺検索の応答: ${overpassAttempts.join("; ")}` }), attribution: "© OpenStreetMap contributors" } };
    }
    const query = str(input.query).trim() || near;
    if (!query) return { ok: false, error: "query か near+kind が要ります" };
    const places = await geocode(fetchImpl, query, limit);
    return { ok: true, data: { query, places, attribution: "© OpenStreetMap contributors / Wikidata" } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
