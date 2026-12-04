// Shared turn/run task plan steps (CUX-06 & CUX-20):
// Used by both Element execution (`record_plan`) and Copilot chat (`record_plan`).
// Pure: no I/O.

import type { ToolDef } from "./boardTools.ts";

export type PlanStepStatus = "todo" | "in_progress" | "done";

export interface PlanStep {
  title: string;
  status: PlanStepStatus;
}

const VALID_STATUSES = new Set<PlanStepStatus>(["todo", "in_progress", "done"]);
const MAX_PLAN_STEPS = 12;
const MAX_TITLE_CHARS = 240;

/**
 * Pure. Normalizes `record_plan` input steps: accepts both the structured
 * `{ title, status }` shape (CUX-06) and legacy plain strings (`status: "todo"`).
 * Drops blank entries and caps at 12 items.
 */
export function normalizePlanSteps(raw: unknown): PlanStep[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanStep[] = [];
  for (const item of raw) {
    if (out.length >= MAX_PLAN_STEPS) break;
    if (typeof item === "string") {
      const title = item.trim().slice(0, MAX_TITLE_CHARS);
      if (title) out.push({ title, status: "todo" });
      continue;
    }
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const rec = item as { title?: unknown; status?: unknown };
      const title = typeof rec.title === "string" ? rec.title.trim().slice(0, MAX_TITLE_CHARS) : "";
      if (!title) continue;
      const st = typeof rec.status === "string" && VALID_STATUSES.has(rec.status as PlanStepStatus)
        ? (rec.status as PlanStepStatus)
        : "todo";
      out.push({ title, status: st });
    }
  }
  return out;
}

/** Pure. Serializes plan steps for a `'plan'` step detail. */
export function serializePlanStepDetail(steps: readonly PlanStep[]): string {
  return JSON.stringify({ steps });
}

/** Shared `record_plan` tool definition for Copilot chat and Element execution. */
export const CHAT_RECORD_PLAN_TOOL: ToolDef = {
  name: "record_plan",
  description:
    "3 手以上かかる作業の計画と進み具合を画面に固定表示する。呼ぶたびに全体の steps を渡す（最新が正）。1〜2 手の短い依頼では呼ばない。",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        description: "手順の配列。呼ぶたびに全体を渡す",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "手順の短い題" },
            status: {
              type: "string",
              enum: ["todo", "in_progress", "done"],
              description: "todo（未着手）/ in_progress（作業中）/ done（完了）",
            },
          },
          required: ["title", "status"],
          additionalProperties: false,
        },
      },
    },
    required: ["steps"],
    additionalProperties: false,
  },
};
