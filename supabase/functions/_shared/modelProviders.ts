// The multi-provider model registry: which models an AI definition may
// name, who serves them, what they cost, and what a request has to lose
// before it leaves Anthropic's own API.
//
// Every provider here speaks the Anthropic Messages shape, so the chat
// driver keeps one SDK and one loop: Anthropic gets the full beta
// request it always got (chatRequest.ts), another provider gets the
// plain Messages API through the SDK's baseURL — the same pattern the
// external-provider Element runs already use (engine/execute.ts).
//
// Official facts, verified 2026-12-17:
//   DeepSeek (https://api-docs.deepseek.com/quick_start/pricing/):
//     deepseek-flash (V4.1-Flash-1214, vision) and deepseek-v4-pro
//     (no vision); both 1M context, 384K max output, tool calls, an
//     Anthropic-compatible API at https://api.deepseek.com/anthropic.
//     USD per 1M tokens off-peak — flash cache-hit .003 / miss .15 /
//     out .6, pro .022 / .66 / 1.98 — and double at peak, 01:00–04:00
//     and 06:00–10:00 UTC Monday to Friday, Chinese holidays excepted.
//     The holidays are NOT modelled here, so a holiday peak hour is
//     charged at peak: the budget errs on stopping early, never late.
//   Sakana (https://console.sakana.ai/models and /pricing):
//     Anthropic-compatible /v1/messages with streaming, tools and
//     image input, 1M context. The docs hand the base URL over as a
//     FUGU_BASE_URL env var rather than publishing it, so it is
//     required configuration here, never hardcoded. Fixed prices:
//     fugu-max-v2.0 in $1 / out $4.50 / cached $0.10; fugu-ultra-v2.0
//     $5 / $30 / $0.50, and $10 / $45 / $1.00 past 272K context.
//     Deliberately EXCLUDED: base `fugu`, whose pricing is variable
//     until 2027-01-05 (a budget cannot be charged at a price nobody
//     states), and `fugu-cyber`, which needs Sakana's approval / a
//     sales conversation. They join when both facts change, not before.
//
// What is NOT proven by this file: no live call has been made to either
// external provider from the Agent. The versioned Fugu ids are the pricing
// page's names, DeepSeek streaming is the Anthropic-compatible
// endpoint's shape rather than a measured fact, and neither provider's
// usage fields have been seen — costAt (aiPricing.ts) prices cache
// writes at Anthropic's 1.25x/2x, which is only right if an external
// response reports no cache_creation tokens (cache hit/miss is the
// documented split). The first configured run is the proof, and its
// usage event is where to check.
//
// Keys live in server env only. Nothing here returns a key except
// resolveModelClientConfig, whose one caller builds the SDK client;
// availability, refusals and failure notes carry env var NAMES only.

import { AGENT_MODELS, type ModelPrice } from "./aiPricing.ts";
import { webTools } from "./webTools.ts";

export type ModelProviderId = "anthropic" | "deepseek" | "sakana";

export interface ModelProvider {
  id: ModelProviderId;
  label: string;
  /** The server env var holding the API key. The name, never the value. */
  apiKeyEnv: string;
  /** Fixed Anthropic-compatible base URL, when the provider publishes one. */
  baseURL?: string;
  /** The env var the base URL must come from, when it is not published. */
  baseURLEnv?: string;
}

export const MODEL_PROVIDERS: Record<ModelProviderId, ModelProvider> = {
  anthropic: { id: "anthropic", label: "Anthropic", apiKeyEnv: "ANTHROPIC_API_KEY" },
  deepseek: {
    id: "deepseek", label: "DeepSeek", apiKeyEnv: "DEEPSEEK_API_KEY",
    baseURL: "https://api.deepseek.com/anthropic",
  },
  sakana: { id: "sakana", label: "Sakana Fugu", apiKeyEnv: "FUGU_API_KEY", baseURLEnv: "FUGU_BASE_URL" },
};

export interface RegistryModel {
  id: string;
  provider: ModelProviderId;
  label: string;
  contextTokens: number;
  /** Only where the provider states it; absent is unknown, not a guess. */
  maxOutputTokens?: number;
  vision: boolean;
  tools: boolean;
  streaming: boolean;
  /** USD per 1M tokens at the base (DeepSeek: off-peak) rate. */
  price: ModelPrice;
  /** DeepSeek's peak multiplier; absent means the price never moves. */
  peakMultiplier?: number;
}

export const REGISTRY_MODEL_IDS = [
  "claude-sonnet-5-5",
  "claude-opus-5-5",
  "claude-haiku-5-5",
  "deepseek-flash",
  "deepseek-v4-pro",
  "fugu-max-v2.0",
  "fugu-ultra-v2.0",
] as const;
export type RegistryModelId = (typeof REGISTRY_MODEL_IDS)[number];

const claude = (id: "claude-sonnet-5-5" | "claude-opus-5-5" | "claude-haiku-5-5"): RegistryModel => ({
  id, provider: "anthropic", label: AGENT_MODELS[id].label,
  contextTokens: 1_000_000, vision: true, tools: true, streaming: true,
  price: AGENT_MODELS[id],
});

export const MODEL_REGISTRY: Record<RegistryModelId, RegistryModel> = {
  "claude-sonnet-5-5": claude("claude-sonnet-5-5"),
  "claude-opus-5-5": claude("claude-opus-5-5"),
  "claude-haiku-5-5": claude("claude-haiku-5-5"),
  "deepseek-flash": {
    id: "deepseek-flash", provider: "deepseek", label: "DeepSeek Flash",
    contextTokens: 1_000_000, maxOutputTokens: 384_000,
    vision: true, tools: true, streaming: true,
    price: { input: 0.15, output: 0.6, cacheRead: 0.003 }, peakMultiplier: 2,
  },
  "deepseek-v4-pro": {
    id: "deepseek-v4-pro", provider: "deepseek", label: "DeepSeek V4 Pro",
    contextTokens: 1_000_000, maxOutputTokens: 384_000,
    vision: false, tools: true, streaming: true,
    price: { input: 0.66, output: 1.98, cacheRead: 0.022 }, peakMultiplier: 2,
  },
  "fugu-max-v2.0": {
    id: "fugu-max-v2.0", provider: "sakana", label: "Fugu Max",
    contextTokens: 1_000_000, vision: true, tools: true, streaming: true,
    price: { input: 1, output: 4.5, cacheRead: 0.1 },
  },
  "fugu-ultra-v2.0": {
    id: "fugu-ultra-v2.0", provider: "sakana", label: "Fugu Ultra",
    contextTokens: 1_000_000, vision: true, tools: true, streaming: true,
    // costAt switches to longContext when total input is PAST the
    // threshold, which is Sakana's "context > 272K" as stated.
    price: {
      input: 5, output: 30, cacheRead: 0.5,
      longContext: { threshold: 272_000, input: 10, output: 45, cacheRead: 1 },
    },
  },
};

/** Pure. */
export function isRegistryModel(v: unknown): v is RegistryModelId {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(MODEL_REGISTRY, v);
}

/** Pure. One registry entry, or null for a model nobody registered. */
export function modelEntry(model: string | null | undefined): RegistryModel | null {
  return isRegistryModel(model) ? MODEL_REGISTRY[model] : null;
}

/** Server env, as a record or a getter (Deno.env.get in the drivers). */
export type ModelEnv = Record<string, string | undefined> | ((name: string) => string | undefined);

const envGet = (env: ModelEnv, name: string): string | undefined => {
  const v = typeof env === "function" ? env(name) : env[name];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
};

/** Pure. DeepSeek's peak window: 01:00–04:00 and 06:00–10:00 UTC,
 *  Monday to Friday (start inclusive, end exclusive). Chinese
 *  holidays are excepted by DeepSeek and not modelled here — see the
 *  header: a holiday peak hour is charged at peak. */
export function isDeepSeekPeak(at: Date): boolean {
  const day = at.getUTCDay();
  if (day === 0 || day === 6) return false;
  const h = at.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

/** Pure. What a model costs at a moment: the base price, DeepSeek's
 *  doubled inside its peak window. Long-context tiers ride along in
 *  the ModelPrice for costAt to apply per call. Null: unregistered. */
export function priceAt(model: string | null | undefined, at: Date = new Date()): ModelPrice | null {
  const entry = modelEntry(model);
  if (!entry) return null;
  if (!entry.peakMultiplier || !isDeepSeekPeak(at)) return entry.price;
  const m = entry.peakMultiplier;
  const p = entry.price;
  return {
    input: p.input * m, output: p.output * m, cacheRead: p.cacheRead * m,
    ...(p.longContext
      ? { longContext: { threshold: p.longContext.threshold, input: p.longContext.input * m, output: p.longContext.output * m, cacheRead: p.longContext.cacheRead * m } }
      : {}),
  };
}

/** Pure. The env var names a provider still needs, or why what is set
 *  cannot be used. Names only — a value never travels in a refusal. */
function providerConfigProblem(
  provider: ModelProvider, env: ModelEnv,
): { missing: string[]; invalidBaseURL: boolean } {
  const missing: string[] = [];
  if (!envGet(env, provider.apiKeyEnv)) missing.push(provider.apiKeyEnv);
  let invalidBaseURL = false;
  if (provider.baseURLEnv) {
    const base = envGet(env, provider.baseURLEnv);
    if (!base) missing.push(provider.baseURLEnv);
    else if (!validBaseURL(base)) invalidBaseURL = true;
  }
  return { missing, invalidBaseURL };
}

function validBaseURL(v: string): string | null {
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password) return null;
    return v.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Pure. Whether a provider is fully configured in this env. */
export function providerConfigured(provider: ModelProviderId, env: ModelEnv): boolean {
  const p = providerConfigProblem(MODEL_PROVIDERS[provider], env);
  return p.missing.length === 0 && !p.invalidBaseURL;
}

/** What the Agent's Chat can actually assemble around one model. This is
 *  deliberately narrower than a provider's marketing list: Clayware's
 *  own public-information client tools still run on an external
 *  model, but Anthropic's search / fetch / code sandbox, the Claude
 *  explore sub-loop, effort and automatic memory distillation do
 *  not travel to it. */
export interface ModelChatFeatures {
  webSearch: boolean;
  webFetch: boolean;
  explore: boolean;
  codeExecution: boolean;
  effort: boolean;
  automaticMemory: boolean;
}

/** Pure. The Chat features one registry model really carries. */
export function modelChatFeatures(model: string | null | undefined): ModelChatFeatures {
  const entry = modelEntry(model);
  if (!entry || entry.provider !== "anthropic") {
    return {
      webSearch: false, webFetch: false, explore: false,
      codeExecution: false, effort: false, automaticMemory: false,
    };
  }
  const web = webTools(entry.id);
  return {
    webSearch: web.some((t) => t.name === "web_search"),
    webFetch: web.some((t) => t.name === "web_fetch"),
    explore: true,
    // copilotTurn.ts offers the sandbox only beside the
    // code-filtering web variant.
    codeExecution: web.some((t) => t.type === "web_search_20260209"),
    effort: true,
    automaticMemory: true,
  };
}

/** A model as a picker may see it: no key, no base URL, the price the
 *  budget would be charged at this moment. */
export interface AvailableModel {
  id: RegistryModelId;
  provider: ModelProviderId;
  providerLabel: string;
  label: string;
  contextTokens: number;
  vision: boolean;
  tools: boolean;
  streaming: boolean;
  chat: ModelChatFeatures;
  price: ModelPrice;
}

/** Pure. Only the models whose provider is actually configured — an
 *  unconfigured provider's models are not offered anywhere, so nobody
 *  picks a model the server cannot call. */
export function availableModels(env: ModelEnv, at: Date = new Date()): AvailableModel[] {
  return REGISTRY_MODEL_IDS
    .filter((id) => providerConfigured(MODEL_REGISTRY[id].provider, env))
    .map((id) => {
      const e = MODEL_REGISTRY[id];
      return {
        id, provider: e.provider, providerLabel: MODEL_PROVIDERS[e.provider].label,
        label: e.label, contextTokens: e.contextTokens,
        vision: e.vision, tools: e.tools, streaming: e.streaming,
        chat: modelChatFeatures(id),
        price: priceAt(id, at) ?? e.price,
      };
    });
}

export type ModelClientConfig =
  | { ok: true; model: RegistryModelId; provider: ModelProviderId; apiKey: string; baseURL?: string }
  | {
    ok: false;
    reason: "unknown_model" | "not_configured" | "invalid_base_url";
    /** Env var names still needed. Names only. */
    missing: string[];
    /** What the person is told. Never a silent swap to another model. */
    note: string;
  };

/** Pure. How to build the SDK client for a model, or a typed refusal
 *  saying exactly what configuration is missing. An unconfigured model
 *  is refused, never quietly run on somebody else's. */
export function resolveModelClientConfig(model: string | null | undefined, env: ModelEnv): ModelClientConfig {
  const entry = modelEntry(model);
  if (!entry) {
    return {
      ok: false, reason: "unknown_model", missing: [],
      note: `このAIのモデル（${String(model ?? "不明")}）は登録されていないため、実行できません。別のモデルでは実行しません。AIのモデルを選び直してください。`,
    };
  }
  const provider = MODEL_PROVIDERS[entry.provider];
  const problem = providerConfigProblem(provider, env);
  if (problem.invalidBaseURL) {
    return {
      ok: false, reason: "invalid_base_url", missing: problem.missing,
      note: `このAIのモデル（${entry.label}）の接続先 ${provider.baseURLEnv} が https のURLとして読めないため、実行できません。別のモデルでは実行しません。サーバーの設定を直すと使えます。`,
    };
  }
  if (problem.missing.length > 0) {
    return {
      ok: false, reason: "not_configured", missing: problem.missing,
      note: `このAIのモデル（${entry.label}）はまだサーバーに設定されていないため、応答できませんでした（必要な設定: ${problem.missing.join("、")}）。別のモデルでは実行しません。設定されると、この会話の続きから使えます。`,
    };
  }
  const baseURL = provider.baseURL
    ?? (provider.baseURLEnv ? validBaseURL(envGet(env, provider.baseURLEnv)!) ?? undefined : undefined);
  return {
    ok: true, model: entry.id as RegistryModelId, provider: entry.provider,
    apiKey: envGet(env, provider.apiKeyEnv)!,
    ...(baseURL ? { baseURL } : {}),
  };
}

// ── The plain Messages request another provider gets ────────────────────

/** Content blocks only Anthropic's own API understands: its server
 *  tools and their results, server compaction, and the beta
 *  mid-conversation tool changes. A run that changed model was retired
 *  and re-seeded, so these should never be in an external transcript —
 *  they are dropped here so a stray one is a lost block, not a 400. */
const ANTHROPIC_ONLY_BLOCKS = new Set([
  "compaction", "server_tool_use", "web_search_tool_result", "web_fetch_tool_result",
  "code_execution_tool_result", "bash_code_execution_tool_result",
  "text_editor_code_execution_tool_result", "tool_search_tool_result",
  "tool_addition", "tool_removal",
]);

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/** Drops cache_control wherever it sits (system, tools, blocks, a
 *  tool_result's own content). */
function withoutCacheControl(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(withoutCacheControl);
  if (!isRec(v)) return v;
  const out: Rec = {};
  for (const [k, value] of Object.entries(v)) {
    if (k === "cache_control") continue;
    out[k] = withoutCacheControl(value);
  }
  return out;
}

function cleanBlock(block: unknown, vision: boolean): Rec | null {
  if (!isRec(block)) return null;
  const type = typeof block.type === "string" ? block.type : "";
  if (ANTHROPIC_ONLY_BLOCKS.has(type)) return null;
  if (type === "image" && !vision) {
    return { type: "text", text: "[画像が添付されていますが、このモデルは画像を読めません]" };
  }
  // An Anthropic Files API reference means nothing to another provider.
  if ((type === "document" || type === "image") && isRec(block.source) && block.source.type === "file") {
    return { type: "text", text: "[添付ファイルがありますが、このモデルでは読めません]" };
  }
  const cleaned = withoutCacheControl(block) as Rec;
  if (type === "tool_result" && Array.isArray(cleaned.content)) {
    cleaned.content = cleaned.content
      .map((b) => cleanBlock(b, vision))
      .filter((b): b is Rec => !!b);
    if ((cleaned.content as unknown[]).length === 0) cleaned.content = [{ type: "text", text: "(結果なし)" }];
  }
  return cleaned;
}

function blocksOf(content: unknown, vision: boolean): Rec[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.map((b) => cleanBlock(b, vision)).filter((b): b is Rec => !!b);
}

/**
 * Pure. A built chat request (chatRequest.ts) as one provider may
 * receive it. Anthropic gets it back untouched — betas, cache marks,
 * compaction, container, diagnostics and all. Another provider gets a
 * whitelist of the plain Messages shape: no betas, no cache_control
 * anywhere, no context_management / container / diagnostics, no
 * thinking parameter (adaptive thinking and its display are
 * Anthropic's; no verified mapping exists, so effort is dropped with
 * output_config rather than guessed at), and only Clayware's own
 * client tools — Anthropic's server tools (web search / fetch, code
 * execution, tool search) are gone, and with the tool search gone no
 * tool stays deferred, so every client tool is sent in full.
 *
 * Mid-conversation system messages become user words, except the
 * ephemeral ones (clear_at reminders, output_config effort changes),
 * which are dropped: they were written to be cleared, and folding
 * them in would repeat them on every call. Consecutive same-role
 * messages merge, as the plain API expects turns to alternate.
 * Thinking BLOCKS stay: in an external run they are that provider's
 * own, and dropping them can break its tool-call continuity.
 */
export function sanitizeRequestForProvider(provider: ModelProviderId, request: Rec): Rec {
  if (provider === "anthropic") return request;
  const entry = modelEntry(typeof request.model === "string" ? request.model : null);
  const vision = entry?.vision ?? false;

  const messages: { role: string; content: Rec[] }[] = [];
  for (const raw of Array.isArray(request.messages) ? request.messages : []) {
    if (!isRec(raw)) continue;
    if (raw.role === "system" && (raw.clear_at || raw.output_config)) continue;
    const role = raw.role === "assistant" ? "assistant" : "user";
    const content = blocksOf(raw.content, vision);
    if (content.length === 0) continue;
    const prev = messages[messages.length - 1];
    if (prev && prev.role === role) prev.content.push(...content);
    else messages.push({ role, content });
  }

  const tools = (Array.isArray(request.tools) ? request.tools : [])
    .filter((t): t is Rec => isRec(t) && isRec(t.input_schema) && (!t.type || t.type === "custom"))
    .map((t) => ({
      name: t.name,
      ...(typeof t.description === "string" ? { description: t.description } : {}),
      input_schema: withoutCacheControl(t.input_schema),
    }));

  const maxTokens = typeof request.max_tokens === "number" ? request.max_tokens : 16000;
  const out: Rec = {
    model: request.model,
    max_tokens: entry?.maxOutputTokens ? Math.min(maxTokens, entry.maxOutputTokens) : maxTokens,
    messages,
  };
  if (typeof request.system === "string" && request.system) out.system = request.system;
  else if (Array.isArray(request.system)) {
    const system = blocksOf(request.system, vision).filter((b) => b.type === "text");
    if (system.length) out.system = system;
  }
  if (tools.length) out.tools = tools;
  for (const k of ["tool_choice", "temperature", "top_p", "top_k", "stop_sequences"] as const) {
    if (request[k] !== undefined) out[k] = withoutCacheControl(request[k]);
  }
  return out;
}

/** The slice of the Anthropic SDK the transport needs, so a test can
 *  hand it a recording stand-in instead of a network. */
export interface ModelStreamClient<S> {
  beta: { messages: { stream(request: Rec, opts?: { signal?: AbortSignal }): S } };
  messages: { stream(request: Rec, opts?: { signal?: AbortSignal }): S };
}

/** Opens one streamed model call: Anthropic on the beta surface with
 *  the request as built, another provider on the plain Messages
 *  surface with the sanitized one. The client already carries the
 *  provider's baseURL and key (resolveModelClientConfig). */
export function streamModelRequest<S>(args: {
  client: ModelStreamClient<S>;
  provider: ModelProviderId;
  request: Rec;
  signal?: AbortSignal;
}): S {
  const opts = args.signal ? { signal: args.signal } : undefined;
  return args.provider === "anthropic"
    ? args.client.beta.messages.stream(args.request, opts)
    : args.client.messages.stream(sanitizeRequestForProvider(args.provider, args.request), opts);
}

// ── When a provider says no ─────────────────────────────────────────────

export interface ProviderFailure {
  kind: "auth" | "billing" | "rate_limit" | "server" | "request" | "unknown";
  status: number | null;
  retryable: boolean;
  /** What the person is told, in Japanese. Built from the status and
   *  the provider's names only — the provider's own error text is
   *  never copied in, so nothing it echoes can leak a key. */
  note: string;
}

/** Pure. One failed model call, classified by HTTP status (the SDK's
 *  APIError carries it; a bare "401 …" message is read for the number
 *  alone). Unknown stays unknown — an abort or a dropped connection
 *  is the driver's to handle as it always has. */
export function classifyProviderFailure(provider: ModelProviderId, error: unknown): ProviderFailure {
  const p = MODEL_PROVIDERS[provider];
  const e = isRec(error) ? error : {};
  const fromField = typeof e.status === "number" ? e.status
    : isRec(e.response) && typeof e.response.status === "number" ? e.response.status
    : null;
  const message = error instanceof Error ? error.message : typeof e.message === "string" ? e.message : "";
  const status = fromField ?? (message.match(/^\s*(\d{3})\b/) ? Number(message.match(/^\s*(\d{3})\b/)![1]) : null);
  if (status === 401 || status === 403) {
    return {
      kind: "auth", status, retryable: false,
      note: `${p.label} がAPIキーを断りました（${status}）。サーバーの ${p.apiKeyEnv} が正しいか、有効かを確認してください。別のモデルでは実行していません。`,
    };
  }
  if (status === 402) {
    return {
      kind: "billing", status, retryable: false,
      note: `${p.label} の残高・課金の問題で実行できませんでした（402）。${p.label} 側の課金を確認すると、この会話の続きから使えます。`,
    };
  }
  if (status === 429) {
    return {
      kind: "rate_limit", status, retryable: true,
      note: `${p.label} の利用上限（レート制限）に当たったため、いまは応答できませんでした（429）。少し待って送り直してください。`,
    };
  }
  if (status !== null && status >= 500) {
    return {
      kind: "server", status, retryable: true,
      note: `${p.label} 側の障害で応答できませんでした（${status}）。少し待って送り直してください。`,
    };
  }
  if (status !== null && status >= 400) {
    return {
      kind: "request", status, retryable: false,
      note: `${p.label} がこの呼び出しを断りました（${status}）。モデル名や接続先の設定が合っていない可能性があります。`,
    };
  }
  return { kind: "unknown", status, retryable: false, note: `${p.label} への呼び出しが失敗しました。` };
}
