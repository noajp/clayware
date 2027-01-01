// What a model call costs, for the per-Space monthly agent budget.
// Anthropic first-party list prices, USD per million tokens (2026-11).
// Cache writes cost 1.25x input (5m TTL) or 2x input (1h TTL); cache reads
// are priced per model. Haiku 5.5 moves to its long-context tier above 100K
// input tokens.

export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  longContext?: { threshold: number; input: number; output: number; cacheRead: number };
}

export const AGENT_MODELS = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, label: "Claude Sonnet 5.5" },
  "claude-haiku-5-5": {
    input: 0.1, output: 0.5, cacheRead: 0.01, label: "Claude Haiku 5.5",
    longContext: { threshold: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05 },
  },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, label: "Claude Opus 5.5" },
} as const;

/** Server-side fallback and additional model prices (run-fallbacks, CUX-10). */
export const FALLBACK_MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-opus-5": { input: 4, output: 20, cacheRead: 0.4 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
};

/** Context window sizes by model (chat-context-meter / CUX-11: all 4 Agent models are 1M). */
export const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  "claude-sonnet-5-5": 1_000_000,
  "claude-opus-5-5": 1_000_000,
  "claude-haiku-5-5": 1_000_000,
  "claude-fable-5-2": 1_000_000,
};

/** Pure. Context window token limit for a model. */
export function contextWindowOf(model: string | null | undefined): number {
  if (model && Object.prototype.hasOwnProperty.call(MODEL_CONTEXT_WINDOWS, model)) {
    return MODEL_CONTEXT_WINDOWS[model];
  }
  return 1_000_000;
}

/** Pure (chat-progress-notes / CUX-07). True when the model supports `thinking.display: 'updates'`.
 *  Haiku 5.5 does NOT support updates display (sending it causes 400). */
export function supportsThinkingUpdates(model: string | null | undefined): boolean {
  if (!model) return false;
  return !/haiku/i.test(model);
}

/** Pure. Resolves pricing for an active or server-side fallback model name. */
export function priceOfModel(model: string | null | undefined, fallback: ModelPrice = UNPRICED_MODEL): ModelPrice {
  if (!model) return fallback;
  if (isAgentModel(model)) return AGENT_MODELS[model];
  if (Object.prototype.hasOwnProperty.call(FALLBACK_MODEL_PRICES, model)) {
    return FALLBACK_MODEL_PRICES[model];
  }
  return fallback;
}

export type AgentModel = keyof typeof AGENT_MODELS;

export const DEFAULT_AGENT_MODEL: AgentModel = "claude-sonnet-5-5";

export function isAgentModel(v: unknown): v is AgentModel {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(AGENT_MODELS, v);
}

export interface CacheCreationBreakdown {
  ephemeral_5m_input_tokens?: number | null;
  ephemeral_1h_input_tokens?: number | null;
}

export interface UsageIteration {
  type?: string | null;
  model?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: CacheCreationBreakdown | null;
}

export interface ModelUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  /** Per-TTL breakdown of cache creation tokens when the API provides it. */
  cache_creation?: CacheCreationBreakdown | null;
  /** Per-attempt usage when compaction or server-side fallback ran inside one call. */
  iterations?: UsageIteration[] | null;
  /** Server tools the response used; web searches are billed per request. */
  server_tool_use?: { web_search_requests?: number | null } | null;
}

/** USD per web search request ($10 per 1,000). */
export const WEB_SEARCH_USD = 0.01;

/** What a model on another provider is charged at when its Worker states no
 *  price: Claude Sonnet's, so a budget errs on stopping early. */
export const UNPRICED_MODEL: ModelPrice = { input: AGENT_MODELS["claude-sonnet-5-5"].input, output: AGENT_MODELS["claude-sonnet-5-5"].output, cacheRead: AGENT_MODELS["claude-sonnet-5-5"].cacheRead };

const pos = (v: number | null | undefined): number => (typeof v === "number" && v > 0 ? v : 0);

function splitCacheWrite(u: { cache_creation_input_tokens?: number | null; cache_creation?: CacheCreationBreakdown | null }) {
  const total = pos(u.cache_creation_input_tokens);
  const w5 = pos(u.cache_creation?.ephemeral_5m_input_tokens);
  const w1h = pos(u.cache_creation?.ephemeral_1h_input_tokens);
  if (w5 > 0 || w1h > 0) {
    const rest = Math.max(0, total - w5 - w1h);
    return { total: Math.max(total, w5 + w1h), write5m: w5 + rest, write1h: w1h };
  }
  return { total, write5m: total, write1h: 0 };
}

function singleCallCost(p: ModelPrice, u: UsageIteration): number {
  const uncached = pos(u.input_tokens);
  const cacheRead = pos(u.cache_read_input_tokens);
  const { total: cacheWrite, write5m, write1h } = splitCacheWrite(u);
  const totalInput = uncached + cacheRead + cacheWrite;
  const eff = p.longContext && totalInput > p.longContext.threshold ? p.longContext : p;
  return (
    uncached * eff.input +
    write5m * eff.input * 1.25 +
    write1h * eff.input * 2 +
    cacheRead * eff.cacheRead +
    pos(u.output_tokens) * eff.output
  ) / 1_000_000;
}

/** Pure. USD for one response's usage on a model. */
export function costOf(model: AgentModel, usage: ModelUsage): number {
  return costAt(AGENT_MODELS[model], usage);
}

/** Pure. USD for one response's usage at a price. */
export function costAt(p: ModelPrice, usage: ModelUsage): number {
  const iterations = Array.isArray(usage.iterations) && usage.iterations.length > 0 ? usage.iterations : null;
  let usd = 0;
  if (iterations) {
    for (const it of iterations) {
      const itPrice = it.model
        ? priceOfModel(it.model, p)
        : (it.type === "advisor_message" ? AGENT_MODELS["claude-opus-5-5"] : p);
      usd += singleCallCost(itPrice, it);
    }
  } else {
    usd = singleCallCost(p, usage);
  }
  usd += pos(usage.server_tool_use?.web_search_requests) * WEB_SEARCH_USD;
  return Math.round(usd * 1_000_000) / 1_000_000;
}

/** Pure. Total input and output tokens across one response (or its iterations). */
export function totalUsageTokens(usage: ModelUsage): { input: number; output: number } {
  const iterations = Array.isArray(usage.iterations) && usage.iterations.length > 0 ? usage.iterations : null;
  if (iterations) {
    let input = 0;
    let output = 0;
    for (const it of iterations) {
      input += pos(it.input_tokens) + pos(it.cache_read_input_tokens) + splitCacheWrite(it).total;
      output += pos(it.output_tokens);
    }
    return { input, output };
  }
  return {
    input: pos(usage.input_tokens) + pos(usage.cache_read_input_tokens) + splitCacheWrite(usage).total,
    output: pos(usage.output_tokens),
  };
}

/** Optional response metadata kept beside the usage numbers on run_events. */
export interface UsageMeta {
  model?: string | null;
  messageId?: string | null;
  stopReason?: string | null;
  stopDetailsCategory?: string | null;
  cacheMissReason?: string | null;
  inputTransformations?: { count: number; firstPath?: string | null; reason?: string | null } | null;
}

/** One response's usage as the mechanical log keeps it: the input split
 *  into what was billed in full, read from the prompt cache and written
 *  to it, so a run's cache hit rate — and a regression in it — can be
 *  read from its records (agent_runs keeps only the sum). */
export interface UsageDelta {
  /** Every input token, cached or not (what agent_runs.input_tokens sums). */
  input: number;
  uncached: number;
  cache_read: number;
  cache_write: number;
  cache_write_5m: number;
  cache_write_1h: number;
  output: number;
  web_search: number;
  web_search_requests: number;
  cost_usd: number;
  model?: string;
  stop_reason?: string;
  stop_details_category?: string;
  message_id?: string;
  cache_miss_reason?: string;
  input_transformations?: { count: number; first_path?: string; reason?: string };
}

/** Pure. A response's usage split for the log, priced at `price`. */
export function usageDelta(usage: ModelUsage, price: ModelPrice, meta?: UsageMeta): UsageDelta {
  const iterations = Array.isArray(usage.iterations) && usage.iterations.length > 0 ? usage.iterations : null;
  let uncached = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWrite5m = 0;
  let cacheWrite1h = 0;
  let output = 0;
  if (iterations) {
    for (const it of iterations) {
      const cw = splitCacheWrite(it);
      uncached += pos(it.input_tokens);
      cacheRead += pos(it.cache_read_input_tokens);
      cacheWrite += cw.total;
      cacheWrite5m += cw.write5m;
      cacheWrite1h += cw.write1h;
      output += pos(it.output_tokens);
    }
  } else {
    const cw = splitCacheWrite(usage);
    uncached = pos(usage.input_tokens);
    cacheRead = pos(usage.cache_read_input_tokens);
    cacheWrite = cw.total;
    cacheWrite5m = cw.write5m;
    cacheWrite1h = cw.write1h;
    output = pos(usage.output_tokens);
  }
  const webSearch = pos(usage.server_tool_use?.web_search_requests);
  const pricedAt = meta?.model && isAgentModel(meta.model) ? AGENT_MODELS[meta.model] : price;
  return {
    input: uncached + cacheRead + cacheWrite,
    uncached,
    cache_read: cacheRead,
    cache_write: cacheWrite,
    cache_write_5m: cacheWrite5m,
    cache_write_1h: cacheWrite1h,
    output,
    web_search: webSearch,
    web_search_requests: webSearch,
    cost_usd: costAt(pricedAt, usage),
    ...(meta?.model ? { model: meta.model } : {}),
    ...(meta?.stopReason ? { stop_reason: meta.stopReason } : {}),
    ...(meta?.stopDetailsCategory ? { stop_details_category: meta.stopDetailsCategory } : {}),
    ...(meta?.messageId ? { message_id: meta.messageId } : {}),
    ...(meta?.cacheMissReason ? { cache_miss_reason: meta.cacheMissReason } : {}),
    ...(meta?.inputTransformations
      ? {
          input_transformations: {
            count: meta.inputTransformations.count,
            ...(meta.inputTransformations.firstPath ? { first_path: meta.inputTransformations.firstPath } : {}),
            ...(meta.inputTransformations.reason ? { reason: meta.inputTransformations.reason } : {}),
          },
        }
      : {}),
  };
}
