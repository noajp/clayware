/**
 * Anthropic's server tools: web search and page fetch run on Anthropic's side
 * within the same model call, so they need no executor. Every entry that
 * calls the model takes them: a run, a conversation, the Copilot panel. The current
 * Sonnet and Opus take the variants that filter results with code; other
 * models get plain search only. `max_uses` caps one model call; research
 * needs room (5 ran out before a single market survey had its numbers), and
 * the run's cost cap still bounds the whole.
 */
export function webTools(model: string): Record<string, unknown>[] {
  const filtering = model === "claude-sonnet-5-5" || model === "claude-opus-5-5";
  if (!filtering) return [{ type: "web_search_20250305", name: "web_search", max_uses: 15 }];
  return [
    { type: "web_search_20260209", name: "web_search", max_uses: 15 },
    { type: "web_fetch_20260209", name: "web_fetch", max_uses: 10 },
  ];
}

/** Pure. One line for the run log per server-tool call in a response. */
export function webSteps(content: { type: string; name?: string; input?: unknown }[]): string[] {
  return content.filter((b) => b.type === "server_tool_use").map((b) => {
    const input = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
    if (b.name === "web_search") return `Web 検索: ${String(input.query ?? "")}`;
    if (b.name === "web_fetch") return `Web ページ: ${String(input.url ?? "")}`;
    // The code execution tool's sub-tools (code_execution_20260521): a
    // command run in the sandbox, a file written or read there.
    if (b.name === "bash_code_execution") return `コードを実行: ${String(input.command ?? "").split("\n")[0].slice(0, 160)}`;
    if (b.name === "text_editor_code_execution") return `作業ファイル: ${String(input.path ?? "")}`;
    // Code run in the sandbox: Clay's own, or the search tools filtering
    // their results with code under the hood — the code says which.
    if (b.name === "code_execution") {
      const code = String(input.code ?? "").split("\n").find((l) => l.trim()) ?? "";
      return code ? `コードを実行: ${code.trim().slice(0, 160)}` : "コードを実行";
    }
    if (b.name === "tool_search_tool_bm25") return `道具を探す: ${String(input.query ?? "")}`;
    return `${b.name ?? "server tool"}`;
  });
}

/** Anthropic's code execution: a Python and Bash sandbox (pandas, numpy,
 *  matplotlib, python-docx, python-pptx, openpyxl, pypdf, pillow …, no
 *  internet) Clay computes, analyses and makes files in. With the
 *  _20260209 web tools in the same request it costs nothing beyond tokens.
 *  Files a command leaves in $OUTPUT_DIR come back as file ids. */
export const CODE_EXECUTION_TOOL = { type: "code_execution_20260521", name: "code_execution" };

/** Pure. The code execution container a streamed response names, from
 *  one stream event: message_start carries it on the message, and
 *  message_delta on its delta. Null for every other event. The final
 *  message the SDK accumulates is not relied on for it — a conversation
 *  whose container id was never kept starts a new sandbox every turn
 *  and loses the files it made. */
export function streamContainerId(event: unknown): string | null {
  const e = (event && typeof event === "object" ? event : {}) as { type?: unknown; message?: { container?: { id?: unknown } | null }; delta?: { container?: { id?: unknown } | null } };
  const id = e.type === "message_start" ? e.message?.container?.id
    : e.type === "message_delta" ? e.delta?.container?.id
    : null;
  return typeof id === "string" && id ? id : null;
}

/** Pure. The file ids this conversation's code execution produced, oldest
 *  first: the ids its results carry (the only files Clay may keep — the
 *  key is shared across Spaces, the files are not). */
export function conversationFileIds(messages: unknown): string[] {
  const ids: string[] = [];
  // Walked, not matched as text: an output block is
  // {type: "code_execution_output" | "bash_code_execution_output", file_id},
  // with its keys in whatever order the API or the jsonb row gave them.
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
