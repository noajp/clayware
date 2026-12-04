// Draft an Clayware Object proposal + Elements from a Commit's structured content.
// Request:  {
//   title: string;
//   overview?: string;
//   summary?: string;
//   decisions?: { title: string; detail?: string }[];
//   action_items?: { title: string; owner?: string; due?: string }[];
// }
// Response: {
//   name: string;
//   description: string;
//   color?: string | null;
//   elements: { title: string; description?: string | null; priority?: string | null }[];
// }

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clayAllowed, callerClient, PLAN_REFUSAL } from "../_shared/plan.ts";
import { askJson, BUDGET_REFUSAL_PAYLOAD, BudgetSpentError, ModelCallError } from "../_shared/modelCall.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `あなたは Clayware の Object (構造単位) と Element (実行単位) をドラフト提案するアシスタントです。

Clayware の概念モデル:
- Object = 部門 / プロジェクト / 作戦 / 案件 など業界横断の容れ物
- Element = その中の最小の実行単位 (タスク / 案件 / 仕訳)
- Sub-element（Element の下に置く Element）はこの流れでは生成しない。Element までに留める

与えられた Brief (Note から抽出された構造化情報) を元に、以下を提案してください:

1. Object 自体:
   - name: 15-25 字程度の実務的な名前
   - description: 2〜3 行の概要 (平文)
   - color: 落ち着いた中間色の hex (e.g. #6B7280)。決められない時は null

2. Elements (Object に紐づく実行単位):
   - Commit の action_items が存在するなら、それぞれを Element として提案する
   - title は action_items の title をベースに簡潔化
   - description に owner や due の自然文を入れて良い (例: "担当: Noa / 期限: 1週間以内")
   - priority: 文脈から自然に判定 (低優先=low, 通常=medium, 高=high, 急ぎ=urgent)。迷ったら medium
   - action_items が空なら elements は空配列で良い

重要:
- 原文に無い情報を盛らない。action_items を水増ししない
- Sub-element は出さない`;

interface RequestBody {
  title?: string;
  overview?: string;
  summary?: string;
  decisions?: Array<{ title?: string; detail?: string | null }>;
  action_items?: Array<{ title?: string; owner?: string | null; due?: string | null }>;
}

type Priority = 'low' | 'medium' | 'high' | 'urgent';
interface ElementDraft {
  title: string;
  description: string | null;
  priority: Priority | null;
}
interface DraftOutput {
  name: string;
  description: string;
  color: string | null;
  elements: ElementDraft[];
}

const tool = {
  name: "emit_object_draft",
  description: "Draft an Clayware Object (+ nested Elements) proposal from the Brief content.",
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short actionable name, 15-25 chars" },
      description: { type: "string", description: "2-3 line description in plain Japanese" },
      color: { type: ["string", "null"], description: "Optional hex like #6B7280, or null" },
      elements: {
        type: "array",
        description: "Elements derived from the Commit's action items. Empty array if none.",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: ["string", "null"] },
            priority: {
              type: ["string", "null"],
              enum: ["low", "medium", "high", "urgent", null],
            },
          },
          required: ["title", "description", "priority"],
        },
      },
    },
    required: ["name", "description", "color", "elements"],
  },
};

const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = (await req.json()) as RequestBody & { spaceId?: unknown };
    const title = (body.title ?? "").trim();
    if (!title) {
      return jsonResponse({ error: "title is required" }, 400);
    }

    const caller = await callerClient(req);
    if (!caller) return jsonResponse({ error: "Sign in to use AI." }, 401);
    if (!(await clayAllowed(caller, body.spaceId))) return jsonResponse(PLAN_REFUSAL, 403);

    const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!anthropicKey) {
      return jsonResponse({ error: "ANTHROPIC_API_KEY not configured" }, 500);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const admin = supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
      : null;
    const spaceId = isUuid(body.spaceId) ? body.spaceId : null;
    let userId: string | null = null;
    if (admin) {
      const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
      const { data: who } = await admin.auth.getUser(token);
      userId = who?.user?.id ?? null;
    }

    const parts: string[] = [`タイトル: ${title}`];
    if (body.overview) parts.push(`Overview: ${body.overview}`);
    if (body.summary) parts.push(`Summary: ${body.summary}`);
    if (body.decisions?.length) {
      parts.push(
        "Decisions:\n" +
          body.decisions
            .filter((d) => d.title)
            .map((d) => `- ${d.title}${d.detail ? ` (${d.detail})` : ""}`)
            .join("\n")
      );
    }
    if (body.action_items?.length) {
      parts.push(
        "Action Items:\n" +
          body.action_items
            .filter((a) => a.title)
            .map((a) => {
              const meta = [a.owner, a.due].filter(Boolean).join(" / ");
              return `- ${a.title}${meta ? ` [${meta}]` : ""}`;
            })
            .join("\n")
      );
    }
    const userPrompt = parts.join("\n\n");

    const { data: output } = await askJson<DraftOutput>({
      apiKey: anthropicKey,
      model: "claude-haiku-5-5",
      // 8192 fits ~60 elements with room for name/description/color
      maxTokens: 8192,
      system: SYSTEM_PROMPT,
      schemaDescription: tool.description,
      schema: tool.input_schema,
      user: userPrompt,
      admin,
      spaceId,
      userId,
      mode: "draft_object",
    });

    return jsonResponse({
      name: output.name ?? "",
      description: output.description ?? "",
      color: output.color ?? null,
      elements: (output.elements ?? []).map((e) => ({
        title: e.title,
        description: e.description ?? null,
        priority: e.priority ?? null,
      })),
    });
  } catch (err) {
    if (err instanceof BudgetSpentError) return jsonResponse(BUDGET_REFUSAL_PAYLOAD, 402);
    if (err instanceof ModelCallError) return jsonResponse({ error: err.message }, err.status);
    console.error("Unhandled error", err);
    return jsonResponse({ error: (err as Error).message }, 500);
  }
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
