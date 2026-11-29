import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import {
  DEFINITION_CONTRACT, DEFINITION_SECTIONS, SECTION_META, nextOrder, publishGaps, readDefinition, statusPatch, withSection,
  type DefinitionSection, type FunctionDefinition, type FunctionStatus,
} from "./sustainmentDefinition.ts";

// Sustainments and their functions' definition documents (contract
// `sustainment/v0`, PRODUCT.md §9.4), for an entry without a browser: an FDE
// or Athena building a company's business apps over MCP or the REST API.
// The shape is checked by the page's own pure functions
// (sustainmentDefinition.ts is web/src/Function/sustainment/definition.ts),
// and every call runs with the caller's JWT, so RLS draws the same line the
// page does: members read and add, drafts are any member's to edit, and
// publishing or taking a function back to a draft is for whoever made it or
// the Space's owner. As on the page, only a draft is edited. RLS refuses a change by matching no row; that is reported as a
// refusal, never as a save.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEFINITION = 100_000;

const SECTIONS_HINT = `sections は節の名前 → 行の配列。節は ${
  DEFINITION_SECTIONS.map((s) => `${s}（${SECTION_META[s].hint}）`).join("・")
}。行は人が読める短い文。会社の業務の中身（科目・税率・締め日など）はここに書く。`;

const sectionsSchema = {
  type: "object",
  description: SECTIONS_HINT,
  properties: Object.fromEntries(DEFINITION_SECTIONS.map((s) => [s, { type: "array", items: { type: "string" } }])),
  additionalProperties: false,
};

export const SUSTAINMENT_READ_TOOLS: ToolDef[] = [
  {
    name: "listSustainments",
    description: "Sustainment（会社ごとに作る業務アプリ。経理・CRM など）の一覧と、それぞれの機能（請求・経費など）の名前と状態（draft / published）。spaceId を省くと見られる全 Space のもの。",
    input_schema: {
      type: "object",
      properties: { spaceId: { type: "string", description: "Space の UUID（listMyDomains の activity_space_id。省略可）" } },
      additionalProperties: false,
    },
  },
  {
    name: "getSustainmentFunction",
    description: `Sustainment の機能を 1 つ、定義書（契約 ${DEFINITION_CONTRACT}）ごと返す。definition は intent（誰が何のために使うか）と sections。publishGaps は公開の前に書き足すことで、空なら公開できる。`,
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "機能の UUID（listSustainments の functions[].id）" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export const SUSTAINMENT_WRITE_TOOLS: ToolDef[] = [
  {
    name: "createSustainment",
    description: "Space に Sustainment（会社ごとの業務アプリ）を作る。中の機能は createSustainmentFunction で足す。作る前に、何を作るかを本人に確かめる。",
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID（listMyDomains の activity_space_id）" },
        name: { type: "string", description: "名前（例：経理）" },
        description: { type: "string", description: "何のためのものか（1〜2 文、省略可）" },
      },
      required: ["spaceId", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "createSustainmentFunction",
    description: `Sustainment に機能（請求・経費など）を下書きとして足す。定義書の intent と sections を一緒に渡せる。${SECTIONS_HINT}`,
    input_schema: {
      type: "object",
      properties: {
        sustainmentId: { type: "string", description: "Sustainment の UUID（listSustainments の id）" },
        name: { type: "string", description: "機能の名前（例：請求）" },
        differences: { type: "string", description: "この会社で違うところ（チームの言葉で、省略可）" },
        intent: { type: "string", description: "誰が何のために使うか（省略可）" },
        sections: sectionsSchema,
      },
      required: ["sustainmentId", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "updateSustainmentFunction",
    description: `機能の名前・違い・定義書を書き換える。sections は渡した節だけを丸ごと置き換え、渡さない節はそのまま残す。書き換えられるのは下書きだけ。公開済みのものは setSustainmentFunctionStatus で下書きに戻してから。${SECTIONS_HINT}`,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "機能の UUID" },
        name: { type: "string" },
        differences: { type: "string", description: "空文字で消す" },
        intent: { type: "string" },
        sections: sectionsSchema,
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "setSustainmentFunctionStatus",
    description: "機能を公開する（published）か、下書きに戻す（draft）。公開は画面と同じ検査（intent・things・commitments か facts）を通り、足りなければ何を書き足すかを返して公開しない。公開と下書きへの戻しは作った人か Space の owner だけ。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "機能の UUID" },
        status: { type: "string", enum: ["published", "draft"] },
      },
      required: ["id", "status"],
      additionalProperties: false,
    },
  },
];

export const SUSTAINMENT_TOOLS: ToolDef[] = [...SUSTAINMENT_READ_TOOLS, ...SUSTAINMENT_WRITE_TOOLS];
export const SUSTAINMENT_TOOL_NAMES = new Set(SUSTAINMENT_TOOLS.map((t) => t.name));

/** What a change RLS refused says (the page's NOT_ALLOWED, in the tools' words). */
export const NOT_ALLOWED = "この変更は許可されていません（not allowed）。作った人か Space の owner だけが変えられます。";

function uuidArg(v: unknown, label: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!UUID.test(s)) throw new Error(`${label} は UUID で渡してください`);
  return s;
}

function textArg(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${label} を渡してください`);
  if (v.length > max) throw new Error(`${label} は ${max} 文字までです`);
  return v.trim();
}

/**
 * Pure. The definition with the caller's intent and sections laid over it:
 * a section given replaces that section's lines (blank lines dropped), one
 * not given stays. An unknown section, or lines that are not text, are
 * refused with what is accepted, so the caller can correct the call.
 */
export function applyDefinitionInput(base: FunctionDefinition, input: { intent?: unknown; sections?: unknown }): FunctionDefinition {
  let def = base;
  if (input.intent !== undefined) {
    if (typeof input.intent !== "string") throw new Error("intent は文字列で渡してください");
    def = { ...def, intent: input.intent.trim() };
  }
  if (input.sections !== undefined) {
    const raw = input.sections;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("sections は節の名前 → 行の配列のオブジェクトで渡してください");
    const known = new Set<string>(DEFINITION_SECTIONS);
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!known.has(key)) throw new Error(`節「${key}」はありません。使える節: ${DEFINITION_SECTIONS.join(", ")}`);
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new Error(`節「${key}」は文字列の配列で渡してください`);
      def = withSection(def, key as DefinitionSection, value as string[]);
    }
  }
  if (JSON.stringify(def).length > MAX_DEFINITION) throw new Error(`定義書は ${MAX_DEFINITION} 文字までです`);
  return def;
}

/** Pure. A refused publish, in words the caller can act on. */
export function publishRefusal(gaps: readonly string[]): string {
  return `公開の前に書き足すことがあるため、公開していません。\n${gaps.map((g) => `- ${g}`).join("\n")}`;
}

type FunctionRow = {
  id: string; activity_space_id: string; sustainment_id: string; name: string; differences: string | null;
  definition: unknown; status: FunctionStatus; published_at: string | null; created_by: string | null; updated_at: string;
};

/** Pure. A function as the tools return it: its definition read through the page's reader. */
export function functionView(row: FunctionRow) {
  const definition = readDefinition(row.definition);
  return {
    id: row.id,
    sustainmentId: row.sustainment_id,
    spaceId: row.activity_space_id,
    name: row.name,
    differences: row.differences,
    status: row.status,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    definition,
    publishGaps: publishGaps(definition),
  };
}

const FUNCTION_COLUMNS = "id, activity_space_id, sustainment_id, name, differences, definition, status, published_at, created_by, updated_at, order_index";

async function readFunction(db: SupabaseClient, id: string): Promise<FunctionRow | null> {
  const { data, error } = await db.from("sustainment_functions").select(FUNCTION_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as FunctionRow | null) ?? null;
}

const FUNCTION_NOT_FOUND = "機能が見つかりません（not found。ないか、見る権限がありません）";

/** What a write that lost a race says: the row changed after it was read. */
export const CHANGED_MEANWHILE = "読んだあとに、この機能が変わりました。getSustainmentFunction で読み直してから、もう一度書いてください。";

/**
 * Writes `patch` only onto the row as `current` read it: the same
 * updated_at, and still a draft when `draftOnly`. Each write is decided on
 * what was read (the sections kept, the publish check), so a change in
 * between — another session's sections, someone publishing it — is not
 * overwritten; the caller is told to read again. A row that is unchanged
 * yet matched nothing, or failed RLS's check (42501), was refused.
 */
async function writeIfUnchanged(
  db: SupabaseClient, current: FunctionRow, patch: Record<string, unknown>, opts: { draftOnly: boolean },
): Promise<ToolResult> {
  let q = db.from("sustainment_functions").update(patch).eq("id", current.id).eq("updated_at", current.updated_at);
  if (opts.draftOnly) q = q.eq("status", "draft");
  const { data, error } = await q.select(FUNCTION_COLUMNS);
  if (error) {
    if ((error as { code?: string }).code === "42501") return { ok: false, error: NOT_ALLOWED };
    throw error;
  }
  if (data?.length) return { ok: true, data: functionView(data[0] as FunctionRow) };
  const now = await readFunction(db, current.id);
  if (!now) return { ok: false, error: FUNCTION_NOT_FOUND };
  if (now.updated_at !== current.updated_at || now.status !== current.status) return { ok: false, error: CHANGED_MEANWHILE };
  return { ok: false, error: NOT_ALLOWED };
}

async function callerId(db: SupabaseClient, actor?: BoardActor): Promise<string> {
  const id = actor?.userId ?? (await db.auth.getUser()).data.user?.id ?? null;
  if (!id) throw new Error("誰として書くかが分かりません。ログインし直してください");
  return id;
}

export async function runSustainmentTool(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  try {
    switch (name) {
      case "listSustainments": {
        let q = db.from("sustainments").select("id, activity_space_id, name, description, order_index, created_at")
          .order("order_index", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).limit(200);
        if (input.spaceId !== undefined) q = q.eq("activity_space_id", uuidArg(input.spaceId, "spaceId"));
        const { data, error } = await q;
        if (error) throw error;
        const rows = (data ?? []) as { id: string; activity_space_id: string; name: string; description: string | null }[];
        const functions = new Map<string, { id: string; name: string; status: FunctionStatus }[]>();
        if (rows.length) {
          const { data: fns, error: fnError } = await db.from("sustainment_functions")
            .select("id, sustainment_id, name, status, order_index, created_at")
            .in("sustainment_id", rows.map((r) => r.id))
            .order("order_index", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true });
          if (fnError) throw fnError;
          for (const f of (fns ?? []) as { id: string; sustainment_id: string; name: string; status: FunctionStatus }[]) {
            functions.set(f.sustainment_id, [...(functions.get(f.sustainment_id) ?? []), { id: f.id, name: f.name, status: f.status }]);
          }
        }
        const list = rows.map((r) => ({
          id: r.id, spaceId: r.activity_space_id, name: r.name, description: r.description, functions: functions.get(r.id) ?? [],
        }));
        return { ok: true, data: list, meta: { rows: list.length } };
      }
      case "getSustainmentFunction": {
        const row = await readFunction(db, uuidArg(input.id, "id"));
        if (!row) return { ok: false, error: FUNCTION_NOT_FOUND };
        return { ok: true, data: functionView(row) };
      }
      case "createSustainment": {
        const spaceId = uuidArg(input.spaceId, "spaceId");
        const sustainmentName = textArg(input.name, "name", 200);
        const description = typeof input.description === "string" && input.description.trim() ? input.description.trim() : null;
        const createdBy = await callerId(db, actor);
        const { data: existing, error: readError } = await db.from("sustainments").select("order_index").eq("activity_space_id", spaceId);
        if (readError) throw readError;
        const { data, error } = await db.from("sustainments").insert({
          activity_space_id: spaceId,
          name: sustainmentName,
          description,
          order_index: nextOrder((existing ?? []) as { order_index: number | null }[]),
          created_by: createdBy,
        }).select("id, activity_space_id, name, description").single();
        if (error) throw error;
        const row = data as { id: string; activity_space_id: string; name: string; description: string | null };
        return { ok: true, data: { id: row.id, spaceId: row.activity_space_id, name: row.name, description: row.description, functions: [] } };
      }
      case "createSustainmentFunction": {
        const sustainmentId = uuidArg(input.sustainmentId, "sustainmentId");
        const fnName = textArg(input.name, "name", 200);
        const definition = applyDefinitionInput(readDefinition({}), input);
        const createdBy = await callerId(db, actor);
        const { data: parent, error: parentError } = await db.from("sustainments").select("id, activity_space_id").eq("id", sustainmentId).maybeSingle();
        if (parentError) throw parentError;
        if (!parent) return { ok: false, error: "Sustainment が見つかりません（not found。ないか、見る権限がありません）" };
        const { data: siblings, error: siblingError } = await db.from("sustainment_functions").select("order_index").eq("sustainment_id", sustainmentId);
        if (siblingError) throw siblingError;
        const differences = typeof input.differences === "string" && input.differences.trim() ? input.differences.trim() : null;
        const { data, error } = await db.from("sustainment_functions").insert({
          activity_space_id: (parent as { activity_space_id: string }).activity_space_id,
          sustainment_id: sustainmentId,
          name: fnName,
          template_key: null,
          differences,
          definition,
          order_index: nextOrder((siblings ?? []) as { order_index: number | null }[]),
          created_by: createdBy,
        }).select(FUNCTION_COLUMNS).single();
        if (error) throw error;
        return { ok: true, data: functionView(data as FunctionRow) };
      }
      case "updateSustainmentFunction": {
        const id = uuidArg(input.id, "id");
        const current = await readFunction(db, id);
        if (!current) return { ok: false, error: FUNCTION_NOT_FOUND };
        // As on the page, a published function is changed as a draft:
        // what runs stays what the team checked until it is published again.
        if (current.status === "published") {
          return { ok: false, error: "公開済みの機能は書き換えられません。setSustainmentFunctionStatus で下書き（draft）に戻してから書き換え、もう一度公開してください" };
        }
        const patch: Record<string, unknown> = {};
        if (input.name !== undefined) patch.name = textArg(input.name, "name", 200);
        if (input.differences !== undefined) {
          if (typeof input.differences !== "string") throw new Error("differences は文字列で渡してください");
          patch.differences = input.differences.trim() || null;
        }
        if (input.intent !== undefined || input.sections !== undefined) {
          patch.definition = applyDefinitionInput(readDefinition(current.definition), input);
        }
        if (!Object.keys(patch).length) return { ok: false, error: "name・differences・intent・sections のどれかを渡してください" };
        return await writeIfUnchanged(db, current, patch, { draftOnly: true });
      }
      case "setSustainmentFunctionStatus": {
        const id = uuidArg(input.id, "id");
        const status = input.status;
        if (status !== "published" && status !== "draft") throw new Error("status は published か draft で渡してください");
        const current = await readFunction(db, id);
        if (!current) return { ok: false, error: FUNCTION_NOT_FOUND };
        if (status === "published") {
          const gaps = publishGaps(readDefinition(current.definition));
          if (gaps.length) return { ok: false, error: publishRefusal(gaps) };
        }
        // RLS keeps publishing to whoever made it or the owner: a member's
        // update of a draft to published fails its check (42501), and a
        // published row they may not change matches nothing.
        return await writeIfUnchanged(db, current, statusPatch(status), { draftOnly: false });
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
