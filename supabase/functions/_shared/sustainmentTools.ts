import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { ToolDef, ToolResult } from "./boardTools.ts";

// Sustainment tools — the containers a Space builds for itself (the apps
// on its ModeRail), and the functions they start with. Creation goes
// through the create_sustainment RPC: it numbers order_index on the
// server, in the same statement that inserts, and lands the Sustainment
// and its initial functions in one transaction — the web's two inserts
// and its client-side numbering were neither atomic nor race-free. Every
// call runs with the caller's JWT, so the RLS on sustainments and
// sustainment_functions judges it exactly as it judges the app.

export const SUSTAINMENT_TOOLS: ToolDef[] = [
  {
    name: "listSustainments",
    description: "Space の Sustainment 一覧を order_index 順に返す。各 Sustainment に functions の総数（function_count）と公開済みの数（published_count）を付ける。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space（activity_space）UUID" },
      },
      required: ["spaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "createSustainment",
    description: "Space に新しい Sustainment を作成する。order_index はサーバ側で末尾に採番され、初期 functions は本体と原子的に作られる。functions は下書き（draft）で入り、公開はアプリ側の公開フローで行う。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space（activity_space）UUID" },
        name: { type: "string" },
        icon: { type: "string", description: "'glyph:<Name>' / 'lucide:<kebab-name>' / 絵文字" },
        description: { type: "string" },
        functions: {
          type: "array",
          description: "初期 functions（任意）。name が無ければ template_key が名前になる",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              icon: { type: "string" },
              template_key: { type: "string", description: "業務テンプレートのキー" },
              differences: { type: "string", description: "テンプレートとの差分" },
              definition: { type: "object", description: "定義文書（契約 sustainment/v0）。省略時は空" },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["spaceId", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSustainment",
    description: "Sustainment を更新（name / icon / description / orderIndex）。指定したフィールドだけ patch。orderIndex は並べ替えのときだけ指定する。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Sustainment UUID" },
        name: { type: "string" },
        icon: { type: "string" },
        description: { type: "string" },
        orderIndex: { type: "number", description: "並び順。指定しなければ変えない" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "deleteSustainment",
    description: "Sustainment を削除。配下の functions もまとめて消えるので必ず予告。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "Sustainment UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export const SUSTAINMENT_TOOL_NAMES = new Set(SUSTAINMENT_TOOLS.map((t) => t.name));

type SustainmentRow = {
  id: string;
  activity_space_id: string;
  name: string;
  icon: string | null;
  description: string | null;
  order_index: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const ROW_COLUMNS = "id, activity_space_id, name, icon, description, order_index, created_by, created_at, updated_at";

async function listSustainments(db: SupabaseClient, input: Record<string, unknown>): Promise<ToolResult> {
  const spaceId = String(input.spaceId ?? "");
  if (!spaceId) return { ok: false, error: "spaceId is required" };
  const { data, error } = await db
    .from("sustainments")
    .select(ROW_COLUMNS)
    .eq("activity_space_id", spaceId)
    .order("order_index", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as SustainmentRow[];
  const { data: fns, error: fnError } = await db
    .from("sustainment_functions")
    .select("sustainment_id, status")
    .eq("activity_space_id", spaceId);
  if (fnError) return { ok: false, error: fnError.message };
  const counts = new Map<string, { total: number; published: number }>();
  for (const f of (fns ?? []) as { sustainment_id: string; status: string }[]) {
    const c = counts.get(f.sustainment_id) ?? { total: 0, published: 0 };
    c.total += 1;
    if (f.status === "published") c.published += 1;
    counts.set(f.sustainment_id, c);
  }
  return {
    ok: true,
    data: rows.map((r) => ({
      ...r,
      function_count: counts.get(r.id)?.total ?? 0,
      published_count: counts.get(r.id)?.published ?? 0,
    })),
    meta: { rows: rows.length },
  };
}

async function createSustainment(db: SupabaseClient, input: Record<string, unknown>): Promise<ToolResult> {
  const spaceId = String(input.spaceId ?? "");
  const name = String(input.name ?? "").trim();
  if (!spaceId) return { ok: false, error: "spaceId is required" };
  if (!name) return { ok: false, error: "name is required" };
  const functions = Array.isArray(input.functions) ? input.functions : [];
  const { data, error } = await db.rpc("create_sustainment", {
    p_space_id: spaceId,
    p_name: name,
    p_icon: typeof input.icon === "string" ? input.icon : null,
    p_description: typeof input.description === "string" ? input.description : null,
    p_functions: functions,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, data, meta: { rows: 1 } };
}

async function updateSustainment(db: SupabaseClient, input: Record<string, unknown>): Promise<ToolResult> {
  const id = String(input.id ?? "");
  if (!id) return { ok: false, error: "id is required" };
  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = String(input.name ?? "").trim();
    if (!name) return { ok: false, error: "name must not be empty" };
    patch.name = name;
  }
  if (input.icon !== undefined) patch.icon = input.icon === null ? null : String(input.icon);
  if (input.description !== undefined) {
    const description = input.description === null ? "" : String(input.description).trim();
    patch.description = description || null;
  }
  if (input.orderIndex !== undefined) {
    if (typeof input.orderIndex !== "number" || !Number.isFinite(input.orderIndex)) {
      return { ok: false, error: "orderIndex must be a number" };
    }
    patch.order_index = input.orderIndex;
  }
  if (Object.keys(patch).length === 0) return { ok: false, error: "no fields to update" };
  const { data, error } = await db
    .from("sustainments")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(ROW_COLUMNS)
    .single();
  if (error) return { ok: false, error: error.message };
  return { ok: true, data, meta: { rows: 1 } };
}

async function deleteSustainment(db: SupabaseClient, input: Record<string, unknown>): Promise<ToolResult> {
  const id = String(input.id ?? "");
  if (!id) return { ok: false, error: "id is required" };
  const { error } = await db.from("sustainments").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: { id, deleted: true }, meta: { rows: 1 } };
}

export async function runSustainmentTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
): Promise<ToolResult> {
  switch (name) {
    case "listSustainments":
      return await listSustainments(db, input);
    case "createSustainment":
      return await createSustainment(db, input);
    case "updateSustainment":
      return await updateSustainment(db, input);
    case "deleteSustainment":
      return await deleteSustainment(db, input);
    default:
      return { ok: false, error: `Unknown tool: ${name}` };
  }
}
