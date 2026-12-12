// Firsthand voices: what people actually posted, searched where the posts
// live. Only sources that answer a keyless, signed-out read through their
// own public API are searched directly — Hacker News (Algolia), Qiita, and
// GitHub Issues. X has no keyless read, Reddit shut its unauthenticated
// JSON in 2026, and Bluesky keyword search needs a session, so those are
// reached through web_search with a site filter instead (researchMethod.ts
// says so); this tool never pretends an indexed snippet is a direct read.
//
// One source failing never fails the call: each source reports its own
// status, so a rate limit or an outage reads as "that source was not
// searched", never as "nobody said anything".

import type { ToolDef, ToolResult } from "./boardTools.ts";

export const SOCIAL_SOURCES = ["hackernews", "qiita", "github"] as const;
export type SocialSource = (typeof SOCIAL_SOURCES)[number];

export interface SocialPost {
  source: SocialSource;
  kind: string;
  title: string;
  text: string;
  author: string;
  at: string;
  url: string;
  score?: number;
  comments?: number;
}

export const SOCIAL_SEARCH_TOOLS: ToolDef[] = [
  {
    name: "socialSearch",
    description:
      "人が実際に投稿した生の声を、投稿のある場所で直接検索する。Hacker News（記事とコメント）、Qiita、GitHub Issues を鍵なしの公開APIで読み、投稿者・日時・URL・反応数つきで返す。課題採取・不満・実運用の実態・評判を調べるときに使う。検索語はその場所の言語で書く（英語圏は英語、Qiitaは日本語。両方要るなら2回呼ぶ）。X・Reddit・Bluesky・note は直接読めないので web_search の site: 絞り込みで補い、索引の断片であることを区別する。ソースごとに成否を返すので、失敗したソースは「声がなかった」ではない。",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "検索語。その場所の言語で、人が書きそうな言葉で" },
        sources: {
          type: "array",
          items: { type: "string", enum: [...SOCIAL_SOURCES] },
          description: "検索する場所（既定は全部）",
        },
        limit: { type: "integer", minimum: 1, maximum: 20, description: "ソースごとの最大件数（既定 8）" },
        sinceDays: { type: "integer", minimum: 1, description: "直近この日数に絞る（省略時は期間なし）" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    examples: [
      { query: "excel automation painful manual copy paste", sources: ["hackernews", "github"] },
      { query: "Excel 転記 つらい 自動化", sources: ["qiita"], sinceDays: 365 },
    ],
  },
];

export const SOCIAL_SEARCH_TOOL_NAMES = new Set(SOCIAL_SEARCH_TOOLS.map((t) => t.name));

const TIMEOUT_MS = 10_000;
const TEXT_MAX = 600;

/** Pure. HTML and Markdown noise out, one readable line in. */
export function plainText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*`~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TEXT_MAX);
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function rows(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
}

async function getJson(fetchImpl: typeof fetch, url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "Clayware/1.0 (https://clayware.app)", ...headers },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

interface Ask {
  query: string;
  limit: number;
  since: Date | null;
}

async function hackerNews(fetchImpl: typeof fetch, ask: Ask): Promise<SocialPost[]> {
  const p = new URLSearchParams({
    query: ask.query,
    tags: "(story,comment)",
    hitsPerPage: String(ask.limit),
  });
  if (ask.since) p.set("numericFilters", `created_at_i>${Math.floor(ask.since.getTime() / 1000)}`);
  const data = await getJson(fetchImpl, `https://hn.algolia.com/api/v1/search?${p}`) as Record<string, unknown>;
  return rows(data.hits).map((h) => {
    const comment = str(h.comment_text);
    return {
      source: "hackernews" as const,
      kind: comment ? "comment" : "story",
      title: str(h.title) || str(h.story_title),
      text: plainText(comment || h.story_text),
      author: str(h.author),
      at: str(h.created_at),
      url: `https://news.ycombinator.com/item?id=${str(h.objectID)}`,
      score: num(h.points),
      comments: num(h.num_comments),
    };
  }).filter((p2) => p2.url.includes("id=") && (p2.title || p2.text));
}

async function qiita(fetchImpl: typeof fetch, ask: Ask): Promise<SocialPost[]> {
  const q = ask.since ? `${ask.query} created:>=${ask.since.toISOString().slice(0, 10)}` : ask.query;
  const p = new URLSearchParams({ query: q, per_page: String(ask.limit), page: "1" });
  const data = await getJson(fetchImpl, `https://qiita.com/api/v2/items?${p}`);
  return rows(data).map((i) => ({
    source: "qiita" as const,
    kind: "article",
    title: str(i.title),
    text: plainText(i.body),
    author: str((i.user as Record<string, unknown> | undefined)?.id),
    at: str(i.created_at),
    url: str(i.url),
    score: num(i.likes_count),
    comments: num(i.comments_count),
  })).filter((i) => i.url && i.title);
}

async function github(fetchImpl: typeof fetch, ask: Ask): Promise<SocialPost[]> {
  const q = `${ask.query} is:issue${ask.since ? ` created:>=${ask.since.toISOString().slice(0, 10)}` : ""}`;
  const p = new URLSearchParams({ q, sort: "updated", order: "desc", per_page: String(ask.limit) });
  const data = await getJson(fetchImpl, `https://api.github.com/search/issues?${p}`, {
    accept: "application/vnd.github+json",
  }) as Record<string, unknown>;
  return rows(data.items).map((i) => ({
    source: "github" as const,
    kind: "issue",
    title: str(i.title),
    text: plainText(i.body),
    author: str((i.user as Record<string, unknown> | undefined)?.login),
    at: str(i.created_at),
    url: str(i.html_url),
    score: num((i.reactions as Record<string, unknown> | undefined)?.total_count),
    comments: num(i.comments),
  })).filter((i) => i.url && i.title);
}

const SEARCHERS: Record<SocialSource, (f: typeof fetch, a: Ask) => Promise<SocialPost[]>> = {
  hackernews: hackerNews,
  qiita,
  github,
};

/**
 * Searches the asked sources side by side. Every source answers for itself:
 * posts, or the reason it could not be searched. The call fails only when
 * no source could be searched at all.
 */
export async function runSocialSearch(
  input: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<ToolResult> {
  const query = str(input.query).trim();
  if (!query) return { ok: false, error: "検索語（query）が要ります" };
  const asked = Array.isArray(input.sources)
    ? SOCIAL_SOURCES.filter((s) => (input.sources as unknown[]).includes(s))
    : [...SOCIAL_SOURCES];
  const sources = asked.length ? asked : [...SOCIAL_SOURCES];
  const limit = Math.min(20, Math.max(1, Math.floor(num(input.limit) ?? 8)));
  const days = num(input.sinceDays);
  const ask: Ask = { query, limit, since: days ? new Date(now.getTime() - days * 86_400_000) : null };

  const settled = await Promise.all(sources.map(async (source) => {
    try {
      const posts = await SEARCHERS[source](fetchImpl, ask);
      return { source, status: "ok" as const, count: posts.length, posts };
    } catch (e) {
      return { source, status: "error" as const, count: 0, posts: [] as SocialPost[], error: e instanceof Error ? e.message : String(e) };
    }
  }));
  if (settled.every((s) => s.status === "error")) {
    return { ok: false, error: `どのソースも検索できませんでした（${settled.map((s) => `${s.source}: ${s.error}`).join(" / ")}）` };
  }
  return {
    ok: true,
    data: {
      query,
      searchedAt: now.toISOString(),
      sources: settled.map(({ posts: _posts, ...rest }) => rest),
      posts: settled.flatMap((s) => s.posts),
    },
  };
}
