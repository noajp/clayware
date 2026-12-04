// Shared single-shot structured JSON call helper (UND-12 / UND-04).
// Uses Anthropic Messages API with `output_config.format` (type: "json_schema"),
// handles refusal & max_tokens explicitly, checks monthly budget when admin+userId
// are supplied, computes cost via aiPricing.costOf, and records usage to note_ai_usage.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { costOf, type AgentModel, type ModelUsage } from "./aiPricing.ts";
import { loadMonthlyBudget } from "./budget.ts";

export const BUDGET_REFUSAL_PAYLOAD = {
  error: "This month's AI budget is used up. The Space's owner can raise it in Settings.",
  code: "ai_budget_spent",
} as const;

export class BudgetSpentError extends Error {
  readonly code = "ai_budget_spent";
  constructor() {
    super(BUDGET_REFUSAL_PAYLOAD.error);
    this.name = "BudgetSpentError";
  }
}

export class ModelCallError extends Error {
  readonly status: number;
  readonly stopReason?: string;
  constructor(message: string, status = 502, stopReason?: string) {
    super(message);
    this.name = "ModelCallError";
    this.status = status;
    this.stopReason = stopReason;
  }
}

export type StructuredUsageMode =
  | "structure"
  | "complete"
  | "propose"
  | "edit"
  | "summarize"
  | "draft_object"
  | "paraphrase"
  | "strategy_gap"
  | "code_changes"
  | "generate_icon"
  | "generate_widget"
  | "other";

export type EffortLevel = "low" | "medium" | "high" | "max";

/**
 * Normalizes a JSON schema for Anthropic structured outputs (`output_config.format`):
 * every object gets `additionalProperties: false` and all properties listed in `required`,
 * and unsupported array length bounds (`minItems`/`maxItems`) are stripped.
 */
export function strictJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictJsonSchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (key === "maxItems" || key === "minItems") continue;
    out[key] = strictJsonSchema(value);
  }
  if (out.type === "object" && out.properties && typeof out.properties === "object") {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties as Record<string, unknown>);
  }
  return out;
}

export interface AskJsonArgs {
  apiKey: string;
  model: AgentModel;
  system: string;
  user: string;
  schema: Record<string, unknown>;
  schemaDescription?: string;
  maxTokens?: number;
  effort?: EffortLevel;
  timeoutMs?: number;
  admin?: SupabaseClient | null;
  spaceId?: string | null;
  userId?: string | null;
  mode?: StructuredUsageMode;
  fetchImpl?: typeof fetch;
}

export interface AskJsonResult<T> {
  data: T;
  usage: ModelUsage;
  costUsd: number;
  model: AgentModel;
  stopReason: string | null;
}

interface MessagesResponse {
  content?: Array<{ type: string; text?: string }>;
  stop_reason?: string | null;
  usage?: ModelUsage;
}

/**
 * Single-shot structured JSON call via Anthropic Messages API `output_config.format`.
 */
export async function askJson<T>(args: AskJsonArgs): Promise<AskJsonResult<T>> {
  const {
    apiKey,
    model,
    system,
    user,
    schema,
    schemaDescription,
    maxTokens = 2048,
    effort,
    timeoutMs = 90_000,
    admin = null,
    spaceId = null,
    userId = null,
    mode,
    fetchImpl = fetch,
  } = args;

  if (admin && userId) {
    const snap = await loadMonthlyBudget(admin, { spaceId, userId });
    if (snap.spent >= snap.budget) throw new BudgetSpentError();
  }

  const outputConfig: Record<string, unknown> = {
    format: { type: "json_schema", schema: strictJsonSchema(schema) },
  };
  if (effort) outputConfig.effort = effort;

  const fullSystem = schemaDescription ? `${system}\n\n出力: ${schemaDescription}` : system;

  const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system: fullSystem,
      output_config: outputConfig,
      messages: [{ role: "user", content: user }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const detail = await response.text().then((t) => t.slice(0, 300), () => "");
    throw new ModelCallError(`The model returned ${response.status}${detail ? `: ${detail}` : ""}`, 502);
  }

  const result = (await response.json()) as MessagesResponse;
  const usage: ModelUsage = result.usage ?? {};
  const costUsd = costOf(model, usage);
  const stopReason = result.stop_reason ?? null;

  if (admin && userId && mode && costUsd > 0) {
    const { error } = await admin.from("note_ai_usage").insert({
      activity_space_id: spaceId,
      user_id: userId,
      mode,
      model,
      cost_usd: costUsd,
    });
    if (error) console.error(`[modelCall:${mode}] usage not recorded`, error.message);
  }

  if (stopReason === "refusal") {
    throw new ModelCallError("The model declined this request.", 422, stopReason);
  }
  if (stopReason === "max_tokens") {
    throw new ModelCallError("The answer was too long to finish. Try again with less text.", 502, stopReason);
  }

  const text = result.content?.find((b) => b.type === "text")?.text ?? "";
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") {
      return { data: parsed as T, usage, costUsd, model, stopReason };
    }
  } catch {
    // falls through to structured error
  }
  throw new ModelCallError("The model returned no structured answer.", 502, stopReason ?? undefined);
}
