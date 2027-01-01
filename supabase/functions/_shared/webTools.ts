/**
 * Anthropic's server tools: web search and page fetch run on Anthropic's side
 * within the same model call, so they need no executor. Every entry that
 * calls the model takes them: a run, a conversation, the Copilot panel. The current
 * Sonnet and Opus take the variants that filter results with code; other
 * models get plain search only.
 */

export interface WebPolicy {
  mode: "allow" | "block" | "none";
  domains: string[];
}

export const WEB_FETCH_MAX_CONTENT_TOKENS = 50_000;

export function webTools(model: string, policy?: WebPolicy | null): Record<string, unknown>[] {
  if (policy) {
    if (policy.mode === "none") return [];
    if (policy.mode === "allow" && policy.domains.length === 0) return [];
  }
  const domainFilter = policy && policy.domains.length > 0
    ? (policy.mode === "allow"
      ? { allowed_domains: [...policy.domains] }
      : { blocked_domains: [...policy.domains] })
    : {};
  const filtering = model === "claude-sonnet-5-5" || model === "claude-opus-5-5";
  if (!filtering) {
    return [{ type: "web_search_20250305", name: "web_search", max_uses: 15, ...domainFilter }];
  }
  return [
    { type: "web_search_20260209", name: "web_search", max_uses: 15, ...domainFilter },
    {
      type: "web_fetch_20260209",
      name: "web_fetch",
      max_uses: 10,
      max_content_tokens: WEB_FETCH_MAX_CONTENT_TOKENS,
      ...domainFilter,
    },
  ];
}

function serverToolLabel(b: { name?: string; input?: unknown }): string {
  const input = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
  if (b.name === "web_search") return `Web 検索: ${String(input.query ?? "")}`;
  if (b.name === "web_fetch") return `Web ページ: ${String(input.url ?? "")}`;
  if (b.name === "bash_code_execution") return `コードを実行: ${String(input.command ?? "").split("\n")[0].slice(0, 160)}`;
  if (b.name === "text_editor_code_execution") return `作業ファイル: ${String(input.path ?? "")}`;
  if (b.name === "code_execution") {
    const code = String(input.code ?? "").split("\n").find((l) => l.trim()) ?? "";
    return code ? `コードを実行: ${code.trim().slice(0, 160)}` : "コードを実行";
  }
  if (b.name === "tool_search_tool_bm25") return `道具を探す: ${String(input.query ?? "")}`;
  if (b.name === "advisor") return "上位モデルに相談しました";
  return `${b.name ?? "server tool"}`;
}

/** Pure. One line for the run log per server-tool call in a response. */
export function webSteps(content: { type: string; name?: string; input?: unknown }[]): string[] {
  return content.filter((b) => b.type === "server_tool_use").map(serverToolLabel);
}

export interface ServerToolStep {
  type: "action" | "error";
  title: string;
  toolName: string;
  errorCode?: string;
}

/**
 * Pure (run-web-policy P0). Pairs each `server_tool_use` block with its matching
 * `*_tool_result` block by `tool_use_id`. When the result carries an error
 * object (`error_code`), classifies the step as `type: "error"` so failed
 * `web_fetch` / `web_search` calls are never logged as normal successes.
 */
export function webStepsWithResults(
  content: readonly unknown[],
): ServerToolStep[] {
  const errorByUseId = new Map<string, string>();
  for (const raw of content) {
    if (!raw || typeof raw !== "object") continue;
    const b = raw as Record<string, unknown>;
    const t = typeof b.type === "string" ? b.type : "";
    if (!t.endsWith("_tool_result")) continue;
    const useId = typeof b.tool_use_id === "string" ? b.tool_use_id : "";
    if (!useId) continue;
    const inner = b.content;
    if (inner && typeof inner === "object" && !Array.isArray(inner)) {
      const errCode = (inner as { error_code?: unknown; type?: unknown }).error_code;
      const innerType = (inner as { type?: unknown }).type;
      if (typeof errCode === "string" && errCode) {
        errorByUseId.set(useId, errCode);
      } else if (typeof innerType === "string" && /error/i.test(innerType)) {
        errorByUseId.set(useId, innerType);
      }
    }
  }

  const out: ServerToolStep[] = [];
  for (const raw of content) {
    if (!raw || typeof raw !== "object") continue;
    const b = raw as Record<string, unknown>;
    if (b.type !== "server_tool_use") continue;
    const id = typeof b.id === "string" ? b.id : "";
    const name = typeof b.name === "string" ? b.name : "server tool";
    const baseTitle = serverToolLabel({ name, input: b.input });
    const errorCode = id ? errorByUseId.get(id) : undefined;
    if (errorCode) {
      out.push({
        type: "error",
        title: `${baseTitle}（失敗: ${errorCode}）`,
        toolName: name,
        errorCode,
      });
    } else {
      out.push({ type: "action", title: baseTitle, toolName: name });
    }
  }
  return out;
}

/**
 * Pure (run-code-execution P0 fix). True ONLY when the conversation actually
 * invoked `web_search` or `web_fetch` — never triggered by `code_execution` or
 * `tool_search_tool_bm25`.
 */
export function usedWebFromMessages(
  messages: readonly { role?: string; content?: unknown }[],
): boolean {
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as Record<string, unknown>[]) {
      if (b?.type === "server_tool_use" && (b.name === "web_search" || b.name === "web_fetch")) {
        return true;
      }
    }
  }
  return false;
}

export interface WebSourceEntry {
  url: string;
  host: string;
  title?: string;
  pageAge?: string;
  /** The answer cited the page, or the page was opened and read — not
   *  only listed in search results. */
  cited?: true;
}

function hostOfUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>)\]}]+/gi;

/**
 * Pure (run-sources). Extracts retrieved web sources and all retrieved hosts
 * across the conversation:
 * - `web_search_tool_result` (ONLY when `content` is an array of result objects)
 * - successful `web_fetch_tool_result` (non-error object carrying a URL)
 * - `text` block `citations[]` (if present)
 * - URLs appearing inside `tool_result` text (integration reads)
 */
export function webSourcesOf(
  messages: readonly { role?: string; content?: unknown }[],
): { sources: WebSourceEntry[]; hosts: Set<string> } {
  const sources: WebSourceEntry[] = [];
  const seenUrls = new Set<string>();
  const hosts = new Set<string>();

  const addSource = (url: string, title?: string, pageAge?: string, cited = false) => {
    const clean = url.replace(/[.,;!?]+$/, "");
    const host = hostOfUrl(clean);
    if (!host) return;
    hosts.add(host);
    if (seenUrls.has(clean)) {
      if (cited) {
        const seen = sources.find((s) => s.url === clean);
        if (seen) seen.cited = true;
      }
      return;
    }
    seenUrls.add(clean);
    sources.push({
      url: clean,
      host,
      ...(title && title.trim() ? { title: title.trim() } : {}),
      ...(pageAge && pageAge.trim() ? { pageAge: pageAge.trim() } : {}),
      ...(cited ? { cited: true as const } : {}),
    });
  };

  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const raw of m.content as Record<string, unknown>[]) {
      if (!raw || typeof raw !== "object") continue;
      const type = raw.type;

      if (type === "web_search_tool_result" && Array.isArray(raw.content)) {
        for (const item of raw.content as Record<string, unknown>[]) {
          if (item && typeof item === "object" && typeof item.url === "string") {
            addSource(
              item.url,
              typeof item.title === "string" ? item.title : undefined,
              typeof item.page_age === "string" ? item.page_age : undefined,
            );
          }
        }
      } else if (type === "web_fetch_tool_result" && raw.content && typeof raw.content === "object" && !Array.isArray(raw.content)) {
        const c = raw.content as Record<string, unknown>;
        const isErr = typeof c.error_code === "string" || (typeof c.type === "string" && /error/i.test(c.type));
        if (!isErr) {
          const url = typeof c.url === "string" ? c.url : null;
          const doc = c.content && typeof c.content === "object" ? (c.content as Record<string, unknown>) : null;
          const title = typeof doc?.title === "string" ? doc.title : (typeof c.title === "string" ? c.title : undefined);
          if (url) addSource(url, title, undefined, true);
        }
      } else if (type === "text" && Array.isArray(raw.citations)) {
        for (const cite of raw.citations as Record<string, unknown>[]) {
          if (cite && typeof cite === "object" && typeof cite.url === "string") {
            addSource(cite.url, typeof cite.title === "string" ? cite.title : undefined, undefined, true);
          }
        }
      } else if (type === "tool_result") {
        // Also collect hosts from integration tool_result text so claims citing
        // integration-returned URLs are never falsely rejected.
        const text = typeof raw.content === "string"
          ? raw.content
          : Array.isArray(raw.content)
          ? (raw.content as Record<string, unknown>[])
            .filter((x) => x?.type === "text" && typeof x.text === "string")
            .map((x) => x.text as string)
            .join("\n")
          : "";
        if (text) {
          for (const match of text.matchAll(URL_IN_TEXT_RE)) {
            const host = hostOfUrl(match[0].replace(/[.,;!?]+$/, ""));
            if (host) hosts.add(host);
          }
        }
      }
    }
  }

  return { sources, hosts };
}

/** Pure. The sources an answer shows under it: the pages it cited or
 *  read first, then the rest of what the searches returned, each group
 *  in the order met; at most `cap`. */
export function answerSources(sources: readonly WebSourceEntry[], cap = 12): WebSourceEntry[] {
  return [...sources.filter((s) => s.cited), ...sources.filter((s) => !s.cited)].slice(0, cap);
}

/** Pure (run-fallbacks). Detects a server-side fallback content block and returns step info. */
export function fallbackStepOf(
  content: readonly Record<string, unknown>[],
): { from: string | null; to: string; title: string } | null {
  for (const b of content) {
    if (b && typeof b === "object" && b.type === "fallback" && typeof b.to === "string" && b.to.trim()) {
      const from = typeof b.from === "string" && b.from.trim() ? b.from.trim() : null;
      const to = b.to.trim();
      return {
        from,
        to,
        title: `安全分類のため別モデル（${to}）が続きを担当しました`,
      };
    }
  }
  return null;
}

/** Anthropic's code execution: a Python and Bash sandbox (pandas, numpy,
 *  matplotlib, python-docx, python-pptx, openpyxl, pypdf, pillow …, no
 *  internet) the Agent computes, analyses and makes files in. With the
 *  _20260209 web tools in the same request it costs nothing beyond tokens.
 *  Files a command leaves in $OUTPUT_DIR come back as file ids. */
export const CODE_EXECUTION_TOOL = { type: "code_execution_20260521", name: "code_execution" };

/** Pure. The code execution container a streamed response names, from
 *  one stream event: message_start carries it on the message, and
 *  message_delta on its delta. Null for every other event. */
export function streamContainerId(event: unknown): string | null {
  const e = (event && typeof event === "object" ? event : {}) as { type?: unknown; message?: { container?: { id?: unknown } | null }; delta?: { container?: { id?: unknown } | null } };
  const id = e.type === "message_start" ? e.message?.container?.id
    : e.type === "message_delta" ? e.delta?.container?.id
    : null;
  return typeof id === "string" && id ? id : null;
}

/** Pure. The file ids this conversation's code execution produced, oldest
 *  first: the ids its results carry (the only files the Agent may keep — the
 *  key is shared across Spaces, the files are not). */
export function conversationFileIds(messages: unknown): string[] {
  const ids: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if ((o.type === "code_execution_output" || o.type === "bash_code_execution_output")
      && typeof o.file_id === "string" && /^file_[A-Za-z0-9]+$/.test(o.file_id) && !ids.includes(o.file_id)) {
      ids.push(o.file_id);
    }
    for (const x of Object.values(o)) walk(x);
  };
  walk(messages);
  return ids;
}
