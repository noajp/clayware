// Summarize a Note into a structured Ticket recap (Loop-style).
// Request:  { title: string; plainText: string }
// Response: {
//   overview: string;
//   decisions:    { title: string; detail?: string }[];
//   action_items: { title: string; owner?: string; due?: string }[];
//   questions:    { title: string; detail?: string }[];
//   participants: { name: string; role?: string }[];
//   summary:      string;   // one-line fallback
// }
// Uses Claude tool_use for schema-guaranteed JSON output.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clayAllowed, callerClient, PLAN_REFUSAL } from "../_shared/plan.ts";
import { askJson, BUDGET_REFUSAL_PAYLOAD, BudgetSpentError, ModelCallError } from "../_shared/modelCall.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `あなたはビジネスドキュメントを構造化する抽出アシスタントです。

与えられた Note (会議メモ / 企画書 / 進捗報告 など) から、Brief として残す構造化情報を積極的に抽出してください。

出力ルール:
- 日本語で返す
- overview: 1〜2 行、事実ベースで簡潔に
- summary: 1 行 (80 文字程度) の要約
- decisions: 本文中で "〜することにした" "〜で合意" "〜に決めた" 等で示された確定方針。強い合意を示す記述があれば拾う
- action_items: 誰かが実行するタスク。「〜する必要がある」「宿題」「次回までに」「要対応」等も含む。owner/due は記載があれば埋め、無ければ null で良い
- questions: 未解決の疑問、懸念、ヒアリング事項、"要検討" "未定" "懸念" 等のフラグ
- participants: 本文内で主張・発言・決定した主体 (明示されてる場合のみ)

抽出の姿勢:
- 本文から読み取れる項目は積極的に拾う (曖昧な示唆でもタスク候補になり得るなら action_items に入れる)
- 全くの創作はしない。本文にない固有名詞・数値・日付を出さない
- 空配列を返すのは本文にその種の内容が本当に無い時だけ
- 決定事項と Action Items は混同しない: 決定=確定した方針、Action=誰かが実行するタスク`;

interface RequestBody {
  title?: string;
  plainText?: string;
}

interface Decision  { title: string; detail?: string | null }
interface Action    { title: string; owner?: string | null; due?: string | null }
interface Question  { title: string; detail?: string | null }
interface Participant { name: string; role?: string | null }
interface StructuredOutput {
  overview: string;
  decisions: Decision[];
  action_items: Action[];
  questions: Question[];
  participants: Participant[];
  summary: string;
}

// Tool schema — Claude is forced to call this, giving us typed JSON.
const tool = {
  name: "emit_brief_recap",
  description: "Emit the structured brief recap extracted from the note.",
  input_schema: {
    type: "object",
    properties: {
      overview:     { type: "string", description: "1〜2行の事実ベース概要" },
      summary:      { type: "string", description: "1行の要約 (80文字程度)" },
      decisions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title:  { type: "string" },
            detail: { type: ["string", "null"] },
          },
          required: ["title"],
        },
      },
      action_items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            owner: { type: ["string", "null"], description: "担当者名 / 空欄可" },
            due:   { type: ["string", "null"], description: "期限 (原文記述のまま)" },
          },
          required: ["title"],
        },
      },
      questions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title:  { type: "string" },
            detail: { type: ["string", "null"] },
          },
          required: ["title"],
        },
      },
      participants: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string" },
            role: { type: ["string", "null"] },
          },
          required: ["name"],
        },
      },
    },
    required: ["overview", "summary", "decisions", "action_items", "questions", "participants"],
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
    const plainText = (body.plainText ?? "").trim();

    if (!plainText && !title) {
      return jsonResponse({ error: "title or plainText is required" }, 400);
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

    const userPrompt = `タイトル: ${title || "(未定)"}\n\n本文:\n${plainText || "(本文なし)"}`;

    const { data: output } = await askJson<StructuredOutput>({
      apiKey: anthropicKey,
      model: "claude-haiku-5-5",
      maxTokens: 2048,
      system: SYSTEM_PROMPT,
      schemaDescription: tool.description,
      schema: tool.input_schema,
      user: userPrompt,
      admin,
      spaceId,
      userId,
      mode: "summarize",
    });

    // Normalise nulls to undefined to simplify client rendering.
    const normalised: StructuredOutput = {
      overview: output.overview ?? "",
      summary: output.summary ?? "",
      decisions: (output.decisions ?? []).map((d) => ({
        title: d.title,
        detail: d.detail ?? undefined,
      })),
      action_items: (output.action_items ?? []).map((a) => ({
        title: a.title,
        owner: a.owner ?? undefined,
        due: a.due ?? undefined,
      })),
      questions: (output.questions ?? []).map((q) => ({
        title: q.title,
        detail: q.detail ?? undefined,
      })),
      participants: (output.participants ?? []).map((p) => ({
        name: p.name,
        role: p.role ?? undefined,
      })),
    };

    return jsonResponse(normalised);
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
