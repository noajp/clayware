// One usage recorder for every driver in run-agent (EVO-02).
//
// Updates agent_runs.{input_tokens, output_tokens, cost_usd} and appends
// the structured `usage` event to run_events with the token split
// (uncached / cache_read / cache_write_5m / cache_write_1h), response
// model, stop_reason, message_id, and optional cache/thinking diagnostics.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  AGENT_MODELS,
  costAt,
  isAgentModel,
  totalUsageTokens,
  usageDelta,
  type ModelPrice,
  type ModelUsage,
  type UsageMeta,
} from "../../_shared/aiPricing.ts";
import { recordRunEvent } from "../../_shared/runEvents.ts";

export interface UsageTotals {
  input: number;
  output: number;
  cost: number;
}

export interface UsageRecorder {
  usage: UsageTotals;
  recordUsage: (u: ModelUsage, meta?: UsageMeta) => Promise<void>;
  getUsage: () => UsageTotals;
}

/** Extracts response metadata (model, id, stop_reason, stop_details, diagnostics)
 *  from an Anthropic Messages API response or final streamed message. */
export function responseUsageMeta(
  // deno-lint-ignore no-explicit-any
  res: any,
  extra?: Partial<UsageMeta>,
): UsageMeta {
  const stopCategory = typeof res?.stop_details?.category === "string" ? res.stop_details.category : null;
  const cacheMiss = typeof res?.diagnostics?.cache_miss_reason === "string"
    ? res.diagnostics.cache_miss_reason
    : typeof res?.cache_miss_reason === "string"
    ? res.cache_miss_reason
    : null;
  const rawTransforms = Array.isArray(res?.input_transformations) ? res.input_transformations : null;
  const inputTransformations = rawTransforms && rawTransforms.length > 0
    ? {
        count: rawTransforms.length,
        firstPath: typeof rawTransforms[0]?.path === "string" ? rawTransforms[0].path : null,
        reason: typeof rawTransforms[0]?.reason === "string"
          ? rawTransforms[0].reason
          : typeof rawTransforms[0]?.type === "string"
          ? rawTransforms[0].type
          : null,
      }
    : null;
  return {
    model: typeof res?.model === "string" ? res.model : extra?.model ?? null,
    messageId: typeof res?.id === "string" ? res.id : extra?.messageId ?? null,
    stopReason: typeof res?.stop_reason === "string" ? res.stop_reason : extra?.stopReason ?? null,
    stopDetailsCategory: stopCategory ?? extra?.stopDetailsCategory ?? null,
    cacheMissReason: cacheMiss ?? extra?.cacheMissReason ?? null,
    inputTransformations: inputTransformations ?? extra?.inputTransformations ?? null,
  };
}

export function makeUsageRecorder(args: {
  admin: SupabaseClient;
  run: { id: string; activity_space_id: string | null; input_tokens: number; output_tokens: number; cost_usd: number };
  defaultModel: string;
  defaultPrice: ModelPrice;
}): UsageRecorder {
  const { admin, run, defaultModel, defaultPrice } = args;
  const totals: UsageTotals = {
    input: run.input_tokens,
    output: run.output_tokens,
    cost: Number(run.cost_usd || 0),
  };

  const recordUsage = async (u: ModelUsage, meta?: UsageMeta) => {
    const modelName = meta?.model || defaultModel;
    const price = meta?.model && isAgentModel(meta.model) ? AGENT_MODELS[meta.model] : defaultPrice;
    const tokens = totalUsageTokens(u);
    const delta = usageDelta(u, price, { ...meta, model: modelName });
    totals.input += tokens.input;
    totals.output += tokens.output;
    totals.cost = Math.round((totals.cost + costAt(price, u)) * 1_000_000) / 1_000_000;
    await admin.from("agent_runs").update({
      input_tokens: totals.input,
      output_tokens: totals.output,
      cost_usd: totals.cost,
    }).eq("id", run.id);
    void recordRunEvent(admin, {
      runId: run.id,
      spaceId: run.activity_space_id,
      kind: "usage",
      payload: { usage_delta: delta },
    });
  };

  return {
    usage: totals,
    recordUsage,
    getUsage: () => totals,
  };
}
