// Time-sensitive facts from their primary public sources, with the time
// each figure belongs to kept attached. Datetime is the server clock in a
// named IANA zone; Japanese weather is the Japan Meteorological Agency's
// published forecast (Public Data License 1.0, source and editing stated);
// news is the GDELT Project's DOC 2.0 article index (commercial use with
// citation, one request at a time and no retry on a rate limit); currency
// is the ECB's daily euro reference fixing, for information only and never
// dressed up as a tradable intraday quote.
//
// Exchange stock quotes are deliberately not built in from a keyless feed:
// the free tiers found on 2026-12-13 were personal/non-commercial or did
// not grant business display rights. Clay reads those through web_search
// and must state the source, timestamp, and delay it actually saw.

import type { ToolDef, ToolResult } from "./boardTools.ts";

export const JMA_AREA_URL = "https://www.jma.go.jp/bosai/common/const/area.json";
export const GDELT_DOC_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
export const ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

export const REALTIME_INFO_TOOLS: ToolDef[] = [
  {
    name: "realtimeInfo",
    description:
      "今に結び付いた事実を一次の公開ソースで引く。kind=datetime は IANA 時間帯での現在日時、weather は気象庁の日本の天気予報（都道府県・地域・市町村名、発表時刻つき）、news は GDELT の直近ニュース記事索引（検索語、GDELT が見た時刻つき。本文一致なので見出し一致とは限らない）、fx は ECB の日次ユーロ参照レートから見た通貨ペア（固定日つき。取引価格や場中価格ではない）。株価・指数の気配は権利のある鍵なしフィードが無いので web_search で読み、出典・時刻・遅延を明記する。",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["datetime", "weather", "news", "fx"], description: "引く情報の種類" },
        timezone: { type: "string", description: "datetime の IANA 時間帯（既定 Asia/Tokyo）" },
        place: { type: "string", description: "weather の日本の都道府県・地域・市町村名（例: 東京都、武蔵野市）" },
        query: { type: "string", description: "news の検索語。会社名などは引用符で囲むと句として探す" },
        hours: { type: "integer", minimum: 1, maximum: 2160, description: "news を直近この時間に絞る（既定 24）" },
        limit: { type: "integer", minimum: 1, maximum: 25, description: "news の最大件数（既定 10）" },
        from: { type: "string", description: "fx の元の通貨コード（既定 USD）" },
        to: { type: "string", description: "fx の先の通貨コード（既定 JPY）" },
      },
      required: ["kind"],
      additionalProperties: false,
    },
    examples: [
      { kind: "datetime", timezone: "Asia/Tokyo" },
      { kind: "weather", place: "武蔵野市" },
      { kind: "news", query: "\"artificial intelligence\" Japan", hours: 24, limit: 8 },
      { kind: "fx", from: "USD", to: "JPY" },
    ],
  },
];

export const REALTIME_INFO_TOOL_NAMES = new Set(REALTIME_INFO_TOOLS.map((t) => t.name));

const UA = "Clayware/1.0 (+https://clayware.app)";
const CACHE_MS = 30 * 60_000;
const cache = new Map<string, { at: number; text: string }>();

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function record(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
}
function rows(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
}
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.map(str) : [];
}

async function getText(fetchImpl: typeof fetch, url: string, cached = false): Promise<string> {
  if (cached && fetchImpl === fetch) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.text;
  }
  const res = await fetchImpl(url, {
    headers: { "user-agent": UA },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}${text.trim() ? `: ${text.trim().slice(0, 200)}` : ""}`);
  if (cached && fetchImpl === fetch) cache.set(url, { at: Date.now(), text });
  return text;
}

function datetime(input: Record<string, unknown>, now: Date): ToolResult {
  const timezone = str(input.timezone).trim() || "Asia/Tokyo";
  let local: string;
  let offset: string;
  try {
    local = new Intl.DateTimeFormat("ja-JP", {
      timeZone: timezone,
      year: "numeric", month: "2-digit", day: "2-digit", weekday: "long",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).format(now);
    offset = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" })
      .formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return { ok: false, error: `timezone を読めません: ${timezone}（例: Asia/Tokyo）` };
  }
  return {
    ok: true,
    data: {
      kind: "datetime",
      timezone,
      local,
      offset,
      utc: now.toISOString(),
      unixSeconds: Math.floor(now.getTime() / 1000),
      source: "Clayware server clock",
    },
  };
}

interface JmaArea {
  code: string;
  name: string;
  parent: string;
  level: string;
}

function jmaAreas(raw: unknown): JmaArea[] {
  const root = record(raw);
  return ["offices", "class10s", "class15s", "class20s"].flatMap((level) =>
    Object.entries(record(root[level])).map(([code, value]) => {
      const v = record(value);
      return { code, name: str(v.name), parent: str(v.parent), level };
    })
  );
}

function resolveJmaPlace(areas: JmaArea[], place: string): { office: JmaArea; chain: JmaArea[] } | null {
  const wanted = place.replace(/\s+/g, "");
  const aliases = [wanted, ...["都", "道", "府", "県"].map((s) => wanted + s)];
  const exact = areas.filter((a) => aliases.includes(a.name.replace(/\s+/g, "")));
  const found = exact[0] ?? areas.filter((a) => a.name.includes(wanted) || wanted.includes(a.name))[0];
  if (!found) return null;
  const byCode = new Map(areas.map((a) => [a.code, a]));
  const chain: JmaArea[] = [];
  let at: JmaArea | undefined = found;
  while (at && !chain.some((a) => a.code === at?.code)) {
    chain.push(at);
    if (at.level === "offices") break;
    at = byCode.get(at.parent);
  }
  const office = chain.find((a) => a.level === "offices");
  return office ? { office, chain } : null;
}

function seriesWith(block: Record<string, unknown>, field: string): Record<string, unknown> {
  return rows(block.timeSeries).find((s) => rows(s.areas).some((a) => field in a)) ?? {};
}

function chosenArea(series: Record<string, unknown>, chain: JmaArea[]): Record<string, unknown> {
  const areas = rows(series.areas);
  return areas.find((a) => chain.some((c) => c.name === str(record(a.area).name) || c.code === str(record(a.area).code))) ?? areas[0] ?? {};
}

function maybeNumber(v: string): number | null {
  if (!v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function weather(fetchImpl: typeof fetch, input: Record<string, unknown>): Promise<ToolResult> {
  const place = str(input.place).trim();
  if (!place) return { ok: false, error: "weather には日本の都道府県・地域・市町村名 place が要ります" };
  const areas = jmaAreas(JSON.parse(await getText(fetchImpl, JMA_AREA_URL, true)));
  const resolved = resolveJmaPlace(areas, place);
  if (!resolved) return { ok: false, error: `気象庁の予報区で「${place}」を見つけられませんでした` };

  const url = `https://www.jma.go.jp/bosai/forecast/data/forecast/${resolved.office.code}.json`;
  const parsed = JSON.parse(await getText(fetchImpl, url, true)) as unknown;
  const blocks = Array.isArray(parsed) ? parsed.map(record) : [];
  const short = blocks[0] ?? {};
  const weekly = blocks[1] ?? {};
  if (!str(short.reportDatetime)) throw new Error("気象庁の予報JSONの形が変わっています（発表時刻がありません）");

  const weatherSeries = seriesWith(short, "weathers");
  const weatherArea = chosenArea(weatherSeries, resolved.chain);
  const popSeries = seriesWith(short, "pops");
  const popArea = chosenArea(popSeries, resolved.chain);
  const tempSeries = seriesWith(short, "temps");
  const tempArea = chosenArea(tempSeries, resolved.chain);
  const weeklySeries = seriesWith(weekly, "weatherCodes");
  const weeklyArea = chosenArea(weeklySeries, resolved.chain);

  return {
    ok: true,
    data: {
      kind: "weather",
      place,
      office: { code: resolved.office.code, name: resolved.office.name },
      area: str(record(weatherArea.area).name),
      publishingOffice: str(short.publishingOffice),
      issuedAt: str(short.reportDatetime),
      days: strings(weatherSeries.timeDefines).map((at, i) => ({
        at,
        weather: strings(weatherArea.weathers)[i] ?? "",
        weatherCode: strings(weatherArea.weatherCodes)[i] ?? "",
        wind: strings(weatherArea.winds)[i] ?? "",
        wave: strings(weatherArea.waves)[i] ?? "",
      })),
      precipitation: strings(popSeries.timeDefines).map((at, i) => ({
        at,
        probabilityPercent: maybeNumber(strings(popArea.pops)[i] ?? ""),
      })),
      temperatures: strings(tempSeries.timeDefines).map((at, i) => ({
        at,
        place: str(record(tempArea.area).name),
        celsius: maybeNumber(strings(tempArea.temps)[i] ?? ""),
      })),
      weekly: {
        issuedAt: str(weekly.reportDatetime),
        area: str(record(weeklyArea.area).name),
        days: strings(weeklySeries.timeDefines).map((at, i) => ({
          at,
          weatherCode: strings(weeklyArea.weatherCodes)[i] ?? "",
          probabilityPercent: maybeNumber(strings(weeklyArea.pops)[i] ?? ""),
          reliability: strings(weeklyArea.reliabilities)[i] ?? "",
        })),
      },
      source: `出典：気象庁ホームページ（${url}）`,
      editedBy: "気象庁の天気予報をもとにClayware作成",
      note: "気象庁が発表した予報の転記で、Clayware独自の予報ではありません。画面表示用JSONのため仕様は予告なく変わり得ます。",
    },
  };
}

function gdeltDate(v: string): string {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : v;
}

async function news(fetchImpl: typeof fetch, input: Record<string, unknown>): Promise<ToolResult> {
  const query = str(input.query).trim().slice(0, 300);
  if (!query) return { ok: false, error: "news には検索語 query が要ります" };
  const hours = Math.min(2160, Math.max(1, Math.floor(num(input.hours) ?? 24)));
  const limit = Math.min(25, Math.max(1, Math.floor(num(input.limit) ?? 10)));
  const p = new URLSearchParams({
    query,
    mode: "ArtList",
    format: "json",
    maxrecords: String(limit),
    timespan: `${hours}h`,
    sort: "DateDesc",
  });
  // GDELT asks for at most one request every five seconds. This tool makes
  // one request and never retries a refusal into a second one.
  const text = await getText(fetchImpl, `${GDELT_DOC_URL}?${p}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`GDELT がJSONを返しませんでした: ${text.trim().slice(0, 200)}`);
  }
  return {
    ok: true,
    data: {
      kind: "news",
      query,
      hours,
      articles: rows(record(parsed).articles).map((a) => ({
        title: str(a.title),
        url: str(a.url),
        domain: str(a.domain),
        seenAt: gdeltDate(str(a.seendate)),
        language: str(a.language),
        sourceCountry: str(a.sourcecountry),
      })),
      source: "The GDELT Project (https://www.gdeltproject.org/)",
      note: "seenAt はGDELTが記事を見た時刻で、発表時刻そのものではありません。本文一致のため見出しに検索語が無い記事も混ざります。重要な記事はURL先を直接読んでください。",
    },
  };
}

async function fx(fetchImpl: typeof fetch, input: Record<string, unknown>): Promise<ToolResult> {
  const from = (str(input.from).trim() || "USD").toUpperCase();
  const to = (str(input.to).trim() || "JPY").toUpperCase();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
    return { ok: false, error: "fx の from / to は USD や JPY のような3文字の通貨コードです" };
  }
  const xml = await getText(fetchImpl, ECB_DAILY_URL, true);
  const fixingDate = xml.match(/<Cube\s+time=['\"]([^'\"]+)['\"]>/)?.[1] ?? "";
  const rates = new Map<string, number>([["EUR", 1]]);
  for (const m of xml.matchAll(/<Cube\s+currency=['\"]([A-Z]{3})['\"]\s+rate=['\"]([0-9.]+)['\"]\s*\/>/g)) {
    rates.set(m[1], Number(m[2]));
  }
  if (!fixingDate || rates.size < 2) throw new Error("ECBの日次参照レートXMLの形が変わっています");
  const fromRate = rates.get(from);
  const toRate = rates.get(to);
  if (!fromRate || !toRate) {
    return { ok: false, error: `ECBの参照レートに ${!fromRate ? from : to} がありません（ある通貨: ${[...rates.keys()].join(" ")}）` };
  }
  const rate = toRate / fromRate;
  return {
    ok: true,
    data: {
      kind: "fx",
      from,
      to,
      rate: Number(rate.toPrecision(10)),
      reads: `1 ${from} = ${Number(rate.toPrecision(10))} ${to}`,
      fixingDate,
      eurRates: { [from]: fromRate, [to]: toRate },
      calculated: from !== "EUR",
      source: "European Central Bank (ECB euro foreign exchange reference rates)",
      sourceUrl: ECB_DAILY_URL,
      note: "ECBの日次参照レートで、取引価格や場中価格ではありません。ユーロ以外の組み合わせは2つの参照レートからClaywareが計算しました。この情報はECBから無料で入手できます。",
    },
  };
}

export async function runRealtimeInfo(
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<ToolResult> {
  try {
    switch (str(input.kind)) {
      case "datetime": return datetime(input, now);
      case "weather": return await weather(fetchImpl, input);
      case "news": return await news(fetchImpl, input);
      case "fx": return await fx(fetchImpl, input);
      default: return { ok: false, error: "kind は datetime / weather / news / fx のどれかです" };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
