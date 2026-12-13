// Places from OpenStreetMap, with the terms of each public service kept.
// Photon (komoot's public geocoder, fair use, no SLA) turns a name or an
// address into coordinates; Overpass answers what is around a point, with
// the tags OSM actually holds — opening hours, phone, website when someone
// recorded them, and nothing invented when they did not. There are no
// ratings or reviews in OSM; those stay a web_search question.
//
// Nominatim's public server is deliberately not used: its policy forbids
// building it in as a generic place-search service. The Photon endpoint is
// one constant, so a self-hosted or contracted instance replaces it in one
// line when volume grows. Data © OpenStreetMap contributors (ODbL).

import type { ToolDef, ToolResult } from "./boardTools.ts";

export const PHOTON_URL = "https://photon.komoot.io/api/";
export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
export const OVERPASS_FALLBACK_URL = "https://overpass.kumi.systems/api/interpreter";

/** One Overpass query. The main instance's front end refuses some request
 *  shapes and datacentre addresses (406, and empty-looking answers in
 *  production on 2026-12-12, while the same query returned 15 cafes in
 *  Turbo), so an error or an empty answer is asked once more of the kumi
 *  instance, which invites any project. */
const overpassAttempts: string[] = [];

async function overpass(fetchImpl: typeof fetch, ql: string): Promise<Record<string, unknown>> {
  let last: Record<string, unknown> = {};
  let failure = "";
  overpassAttempts.length = 0;
  overpassAttempts.push(`ql=${ql}`);
  const form = `data=${encodeURIComponent(ql)}`;
  // Public instances from the OSM wiki. The main one sometimes answers
  // 200 with no elements for a query it answered a minute earlier, and
  // kumi answered HTML in production (both measured 2026-12-12), so the
  // chain walks the global instances before giving an empty answer.
  const tries: [string, string, string][] = [
    [OVERPASS_URL, "application/x-www-form-urlencoded", form],
    [`${OVERPASS_URL}?${new URLSearchParams({ data: ql })}`, "", ""],
    [OVERPASS_FALLBACK_URL, "application/x-www-form-urlencoded", form],
    ["https://lz4.overpass-api.de/api/interpreter", "application/x-www-form-urlencoded", form],
    ["https://z.overpass-api.de/api/interpreter", "application/x-www-form-urlencoded", form],
  ];
  for (const [url, type, body] of tries) {
    try {
      const res = await fetchImpl(url, {
        method: body ? "POST" : "GET",
        headers: { ...(type ? { "content-type": type } : {}), "user-agent": UA },
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(40_000),
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try { data = JSON.parse(text) as Record<string, unknown>; } catch { /* an HTML refusal */ }
      overpassAttempts.push(`${new URL(url).host} ${res.status} elements=${rows(data.elements).length} gen=${str(data.generator)}${str(data.remark) ? ` remark=${str(data.remark)}` : ""}${Object.keys(data).length ? "" : ` body=${text.slice(0, 120).replace(/\s+/g, " ")}`}`);
      if (!res.ok) { failure = `Overpass HTTP ${res.status}`; continue; }
      last = data;
      if (rows(last.elements).length) return last;
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
      overpassAttempts.push(`${new URL(url).host} error ${failure}`);
    }
  }
  if (!Object.keys(last).length && failure) throw new Error(`${failure} (${overpassAttempts.join("; ")})`);
  return last;
}

/** What Clay may ask Overpass for, as OSM tag filters. A closed list, so a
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
      "場所を OpenStreetMap で検索する。query だけなら名前・住所から座標と住所を引く。near（地名や駅名）と kind を渡すと、その周りの施設を距離・住所・営業時間・電話・Webサイト（OSMに記録があるものだけ）つきで返す。評価や口コミはOSMに無いので web_search で補う。営業時間が無い施設は「記録なし」で、閉まっているという意味ではない。出典は © OpenStreetMap contributors。",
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

/** Photon refuses some datacentre addresses outright (HTTP 403 from the
 *  production region, 2026-12-12). Overpass can still find an exact name,
 *  which covers stations and named facilities — the usual centre of a
 *  nearby search. Partial names and addresses need Photon. */
async function geocodeByName(fetchImpl: typeof fetch, q: string, limit: number): Promise<Geocoded[]> {
  const name = q.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const ql = `[out:json][timeout:25];(nwr["name"="${name}"];nwr["name:ja"="${name}"];nwr["name:en"="${name}"];);out center ${limit};`;
  const data = await overpass(fetchImpl, ql);
  return rows(data.elements).flatMap((e) => {
    const tags = (e.tags ?? {}) as Record<string, unknown>;
    const c = (e.center ?? {}) as Record<string, unknown>;
    const lat = num(e.lat) ?? num(c.lat);
    const lon = num(e.lon) ?? num(c.lon);
    if (lat === undefined || lon === undefined) return [];
    const address = [tags["addr:postcode"], tags["addr:province"], tags["addr:city"], tags["addr:suburb"], tags["addr:street"], tags["addr:housenumber"]]
      .map(str).filter(Boolean).join(" ");
    const kind = ["railway", "amenity", "shop", "tourism", "leisure", "place", "building"]
      .filter((k) => str(tags[k])).map((k) => `${k}=${str(tags[k])}`)[0] ?? "";
    return [{ name: str(tags.name) || q, address, lat, lon, kind, osmUrl: `https://www.openstreetmap.org/${str(e.type)}/${e.id}` }];
  });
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
  // keyless and without the datacentre refusal. The exact-name Overpass
  // search stays last: a planet-wide name scan can time out into emptiness.
  try {
    const wiki = await geocodeWikidata(fetchImpl, q, limit);
    if (wiki.length) return wiki;
  } catch { /* fall through */ }
  return await geocodeByName(fetchImpl, q, limit);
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
    return { ok: true, data: { query, places, ...(places.length ? {} : { note: `周辺検索の応答: ${overpassAttempts.join("; ")}` }), attribution: "© OpenStreetMap contributors" } };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
