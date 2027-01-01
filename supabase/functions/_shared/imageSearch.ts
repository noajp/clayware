// Visual material the Agent may actually use: openly licensed images searched
// where their license is recorded. Openverse (Creative Commons and public
// domain across Flickr, museums and more) and Wikimedia Commons both answer
// a keyless read and carry the license and author with every result, so a
// picture never arrives without its terms. This is not a general web image
// index — rights-unknown pictures are deliberately out of scope for a
// business agent; web_search remains the way to see what exists.
//
// The default is commercial use, because the Agent's work is business work.
// One source failing never fails the call: each reports its own status.

import type { ToolDef, ToolResult } from "./boardTools.ts";
import { plainText } from "./socialSearch.ts";

export const IMAGE_SOURCES = ["openverse", "commons"] as const;
export type ImageSource = (typeof IMAGE_SOURCES)[number];

export interface FoundImage {
  source: ImageSource;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  pageUrl: string;
  license: string;
  licenseUrl: string;
  creator: string;
  attribution: string;
  width?: number;
  height?: number;
}

export const IMAGE_SEARCH_TOOLS: ToolDef[] = [
  {
    name: "imageSearch",
    description:
      "使える画像を、ライセンスの記録のある場所で検索する。Openverse（Creative Commons・パブリックドメイン）と Wikimedia Commons を鍵なしの公開APIで読み、画像URL・サムネイル・出典ページ・ライセンス・作者・クレジット文つきで返す。資料・Sustainment・報告に写真や図が要るときに使う。既定は商用利用可のみ。検索語は英語がよく当たる。使うときは attribution をそのまま添える。権利不明のWeb画像は対象外で、何があるか見るだけなら web_search。ソースごとに成否を返す。",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "検索語（英語がよく当たる）" },
        sources: {
          type: "array",
          items: { type: "string", enum: [...IMAGE_SOURCES] },
          description: "検索する場所（既定は全部）",
        },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "ソースごとの最大件数（既定 8）" },
        use: {
          type: "string",
          enum: ["commercial", "modification", "any"],
          description: "用途の絞り込み（既定 commercial＝商用可。modification＝改変可、any＝絞らない）",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    examples: [
      { query: "Kichijoji street evening" },
      { query: "warehouse worker clipboard", limit: 5 },
    ],
  },
];

export const IMAGE_SEARCH_TOOL_NAMES = new Set(IMAGE_SEARCH_TOOLS.map((t) => t.name));

const TIMEOUT_MS = 15_000;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function rows(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
}

async function getJson(fetchImpl: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "Clayware/1.0 (https://clayware.app)" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

interface Ask {
  query: string;
  limit: number;
  use: "commercial" | "modification" | "any";
}

async function openverse(fetchImpl: typeof fetch, ask: Ask): Promise<FoundImage[]> {
  const p = new URLSearchParams({ q: ask.query, page_size: String(ask.limit) });
  if (ask.use !== "any") p.set("license_type", ask.use);
  const data = await getJson(fetchImpl, `https://api.openverse.org/v1/images/?${p}`) as Record<string, unknown>;
  return rows(data.results).map((r) => ({
    source: "openverse" as const,
    title: str(r.title),
    imageUrl: str(r.url),
    thumbnailUrl: str(r.thumbnail),
    pageUrl: str(r.foreign_landing_url),
    license: [str(r.license).toUpperCase(), str(r.license_version)].filter(Boolean).join(" "),
    licenseUrl: str(r.license_url),
    creator: str(r.creator),
    attribution: str(r.attribution),
    width: num(r.width),
    height: num(r.height),
  })).filter((i) => i.imageUrl.startsWith("https://"));
}

/** Pure. Whether a Commons license name allows the asked use. */
export function commonsAllows(license: string, use: Ask["use"]): boolean {
  if (use === "any") return true;
  const l = license.toUpperCase();
  if (!l) return false;
  if (use === "commercial" && /\bNC\b|NONCOMMERCIAL|NON-COMMERCIAL/.test(l)) return false;
  if (use === "modification" && /\bND\b|NODERIVATIVES|NO DERIVATIVES/.test(l)) return false;
  return true;
}

async function commons(fetchImpl: typeof fetch, ask: Ask): Promise<FoundImage[]> {
  const p = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrnamespace: "6",
    gsrlimit: String(ask.limit * 2),
    gsrsearch: `${ask.query} filetype:bitmap`,
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiurlwidth: "640",
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist",
  });
  const data = await getJson(fetchImpl, `https://commons.wikimedia.org/w/api.php?${p}`) as Record<string, unknown>;
  const pages = rows((data.query as Record<string, unknown> | undefined)?.pages)
    .sort((a, b) => (num(a.index) ?? 0) - (num(b.index) ?? 0));
  const out: FoundImage[] = [];
  for (const page of pages) {
    const info = rows(page.imageinfo)[0];
    if (!info) continue;
    const meta = (info.extmetadata ?? {}) as Record<string, Record<string, unknown>>;
    const license = plainText(meta.LicenseShortName?.value);
    if (!commonsAllows(license, ask.use)) continue;
    const creator = plainText(meta.Artist?.value);
    const title = str(page.title).replace(/^File:/, "");
    out.push({
      source: "commons",
      title,
      imageUrl: str(info.url),
      thumbnailUrl: str(info.thumburl),
      pageUrl: str(info.descriptionurl),
      license,
      licenseUrl: str(meta.LicenseUrl?.value),
      creator,
      attribution: [title, creator, license].filter(Boolean).join(" / "),
      width: num(info.width),
      height: num(info.height),
    });
    if (out.length >= ask.limit) break;
  }
  return out.filter((i) => i.imageUrl.startsWith("https://"));
}

const SEARCHERS: Record<ImageSource, (f: typeof fetch, a: Ask) => Promise<FoundImage[]>> = {
  openverse,
  commons,
};

export async function runImageSearch(
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<ToolResult> {
  const query = str(input.query).trim();
  if (!query) return { ok: false, error: "検索語（query）が要ります" };
  const asked = Array.isArray(input.sources)
    ? IMAGE_SOURCES.filter((s) => (input.sources as unknown[]).includes(s))
    : [...IMAGE_SOURCES];
  const sources = asked.length ? asked : [...IMAGE_SOURCES];
  const use = input.use === "modification" || input.use === "any" ? input.use : "commercial";
  const ask: Ask = { query, limit: Math.min(20, Math.max(1, Math.floor(num(input.limit) ?? 8))), use };

  const settled = await Promise.all(sources.map(async (source) => {
    try {
      const images = await SEARCHERS[source](fetchImpl, ask);
      return { source, status: "ok" as const, count: images.length, images };
    } catch (e) {
      return { source, status: "error" as const, count: 0, images: [] as FoundImage[], error: e instanceof Error ? e.message : String(e) };
    }
  }));
  if (settled.every((s) => s.status === "error")) {
    return { ok: false, error: `どのソースも検索できませんでした（${settled.map((s) => `${s.source}: ${s.error}`).join(" / ")}）` };
  }
  return {
    ok: true,
    data: {
      query,
      use,
      searchedAt: now.toISOString(),
      sources: settled.map(({ images: _images, ...rest }) => rest),
      images: settled.flatMap((s) => s.images),
    },
  };
}
