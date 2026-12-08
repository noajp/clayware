import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import { checkHarness, definitionReading, parseDefinition, type Diagnostic } from "./definition.ts";
import { estimateTokens } from "./memoryRetrieve.ts";

// Harnesses as skills: how a kind of work is carried out, readable from any
// entry. A harness is a row of `definitions` in a Space; the AI lists them by
// name and loads one's body when the work in front of it matches. Writing a
// Portfolio's own harness stays writeInitiativeDefinition.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const HARNESS_TOOLS: ToolDef[] = [
  {
    name: "listHarnesses",
    description: "Space のハーネス（仕事のやり方の定義）の一覧。名前と目的の 1 行だけを返す。official は Clayware の公式カタログから入れたもの、spaceDefault はその Space の既定。いまの仕事に合うものがあれば readHarness で本文を読み、それに従う。spaceId を省くと見られる全 Space のもの。",
    input_schema: {
      type: "object",
      properties: { spaceId: { type: "string", description: "この Space のハーネスに絞る（Space UUID）" } },
      additionalProperties: false,
    },
  },
  {
    name: "readHarness",
    description: "ハーネスの本文（Markdown）と、エンジンがどう読むか（reads / missing）を返す。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "ハーネスの UUID（listHarnesses の id）" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "listHarnessTests",
    description: "ハーネスに紐づく定義テスト（definition_tests）の一覧と最新の合否結果を返す。改善前後で回帰がないか確認するときに使う。",
    input_schema: {
      type: "object",
      properties: {
        definitionId: { type: "string", description: "対象ハーネスの UUID（listHarnesses の id）" },
      },
      required: ["definitionId"],
      additionalProperties: false,
    },
  },
];

const BODY_HINT = "本文は Markdown。「# 目的」は必須。ほかに「# 進め方」「# 分け方」「# 止める条件」「# 使うコネクタ」「# 成果物の型」「# 点検」などの見出しを使う。";

/** Writing a Space's harnesses. A harness changes how Clayware's AI works in
 *  the Space, so it is checked as it is saved, the way the app's editor does:
 *  an error refuses the save, warnings and hints come back with the result. */
export const HARNESS_WRITE_TOOLS: ToolDef[] = [
  {
    name: "createHarness",
    description: `Space に新しいハーネス（仕事のやり方の定義）を作る。保存の前にアプリと同じ検査を通し、エラーがあれば保存せずに直し方を返す。${BODY_HINT} 作る前に、何を作るかを本人に確かめる。`,
    input_schema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "Space の UUID（listHarnesses の spaceId、getMe の spaces にある activity_space_id）" },
        name: { type: "string", description: "ハーネスの名前" },
        body: { type: "string", description: "本文（Markdown）" },
        enabled: { type: "boolean", description: "作成直後に有効にするか（既定は true。外部スキルの取り込みや下書き確認では false を渡す）" },
      },
      required: ["spaceId", "name", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "updateHarness",
    description: `Space のハーネスの名前や本文を書き換える。その Space で Clayware の AI がどう働くかが変わるので、何をどう変えるかを本人に示して了解を得てから行う。保存の前にアプリと同じ検査を通し、エラーがあれば保存しない。${BODY_HINT}`,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ハーネスの UUID（listHarnesses の id）" },
        name: { type: "string", description: "新しい名前（変えないときは省く）" },
        body: { type: "string", description: "新しい本文の全体（変えないときは省く）" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "setElementHarness",
    description: "Element にハーネス（definitionId。外すときは null）と AI の重さ（aiWeight: light / standard / heavy。既定に戻すときは null）を結び付ける。同じ Space の有効なハーネスだけ指定できる。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "対象 Element の UUID" },
        definitionId: { type: ["string", "null"], description: "結び付けるハーネスの UUID（外すときは null）" },
        aiWeight: { type: ["string", "null"], enum: ["light", "standard", "heavy", null], description: "AI の重さ（light / standard / heavy、省略時は変更しない）" },
      },
      required: ["elementId"],
      additionalProperties: false,
    },
  },
  {
    name: "runHarnessTests",
    description: "ハーネスに登録された定義テスト（definition_tests）を対象に、テスト実行の候補と直近結果を返す。特定の testId を渡せば 1 件、省略時はそのハーネスのテスト全体を対象にする。",
    input_schema: {
      type: "object",
      properties: {
        definitionId: { type: "string", description: "対象ハーネスの UUID（listHarnesses の id）" },
        testId: { type: "string", description: "1 件だけ絞って確認・起動したい場合のテスト UUID（省略時は全テスト）" },
      },
      required: ["definitionId"],
      additionalProperties: false,
    },
  },
];

const MAX_BODY = 40_000;

/** Pure. The check a save must pass: the errors that refuse it, and the rest to report. */
export function harnessSaveCheck(body: string): { errors: Diagnostic[]; notes: Diagnostic[] } {
  const all = checkHarness(parseDefinition(body));
  return { errors: all.filter((d) => d.severity === "error"), notes: all.filter((d) => d.severity !== "error") };
}

/** Pure. A refused save, in words the AI can act on. */
export function harnessRefusal(errors: Diagnostic[]): string {
  return `ハーネスに直すところがあるため保存していません。\n${errors.map((d) => `- ${d.code} ${d.message}${d.fix ? ` ${d.fix}` : ""}`).join("\n")}`;
}

function textArg(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`${label} を渡してください`);
  if (v.length > max) throw new Error(`${label} は ${max} 文字までです`);
  return v;
}

/** Pure. The one line a harness is listed with: its goal's first line,
 *  augmented with `whenToUse` when authored (harness-skill-format-and-import). */
export function harnessSummary(body: string): string {
  const parsed = parseDefinition(body);
  const firstLine = (s: string) => s.split("\n").map((l) => l.replace(/^[-*]\s*/, "").trim()).find(Boolean) ?? "";
  const goal = firstLine(parsed.sections.goal);
  const when = firstLine(parsed.sections.whenToUse);
  const combined = goal && when ? `${goal}（${when}）` : (goal || when);
  return combined.slice(0, 140);
}

export const HARNESS_INDEX_MAX_LINES = 30;
export const HARNESS_INDEX_TOKEN_BUDGET = 800;

/**
 * Pure. Renders an index of enabled harnesses for an unbound Element run's
 * opening message (harness-index-in-context): up to 30 lines and 800 tokens.
 * Space-default harness is ordered first and tagged with （既定）.
 */
export function harnessIndexLines(
  defs: readonly { id: string; name: string; body?: string | null; summary?: string | null }[],
  spaceDefaultId: string | null = null,
): string {
  if (!defs.length) return "";
  const ordered = [...defs].sort((a, b) =>
    Number(b.id === spaceDefaultId) - Number(a.id === spaceDefaultId)
    || a.name.localeCompare(b.name)
  );
  const lines: string[] = [];
  let tokens = 0;
  for (const d of ordered) {
    if (lines.length >= HARNESS_INDEX_MAX_LINES) break;
    const summary = (d.summary ?? harnessSummary(d.body ?? "")).trim();
    const defMark = spaceDefaultId && d.id === spaceDefaultId ? "（既定）" : "";
    const line = `- ${d.name}${summary ? ` — ${summary}` : ""} [id: ${d.id}]${defMark}`;
    const cost = estimateTokens(line);
    if (lines.length > 0 && tokens + cost > HARNESS_INDEX_TOKEN_BUDGET) break;
    tokens += cost;
    lines.push(line);
  }
  return lines.join("\n");
}

export async function runHarnessTool(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  try {
    switch (name) {
      case "listHarnesses": {
        let q = db.from("definitions").select("id, name, body, activity_space_id, source_id").eq("enabled", true).order("name").limit(200);
        if (input.spaceId) {
          const spaceId = String(input.spaceId);
          if (!UUID.test(spaceId)) return { ok: false, error: "spaceId は UUID で渡してください" };
          q = q.eq("activity_space_id", spaceId);
        }
        const { data, error } = await q;
        if (error) throw error;
        const spaceIds = [...new Set(((data ?? []) as { activity_space_id: string | null }[]).map((d) => d.activity_space_id).filter(Boolean))] as string[];
        const defaults = new Set<string>();
        if (spaceIds.length) {
          const { data: spaces } = await db.from("activity_spaces").select("default_definition_id").in("id", spaceIds);
          for (const s of (spaces ?? []) as { default_definition_id: string | null }[]) if (s.default_definition_id) defaults.add(s.default_definition_id);
        }
        // Official: added from Clayware's own catalog (Discover), as the app's list marks it.
        const list = ((data ?? []) as { id: string; name: string; body: string; activity_space_id: string | null; source_id: string | null }[]).map((d) => ({
          id: d.id, name: d.name, summary: harnessSummary(d.body ?? ""), spaceId: d.activity_space_id,
          ...(d.source_id ? { official: true } : {}), ...(defaults.has(d.id) ? { spaceDefault: true } : {}),
        }));
        return { ok: true, data: list, meta: { rows: list.length } };
      }
      case "readHarness": {
        const id = String(input.id ?? "").trim();
        if (!UUID.test(id)) return { ok: false, error: "id は UUID で渡してください（listHarnesses の id）" };
        const { data, error } = await db.from("definitions").select("id, name, body, enabled").eq("id", id).maybeSingle();
        if (error) throw error;
        if (!data) return { ok: false, error: "ハーネスが見つかりません" };
        if (!(data as { enabled: boolean }).enabled) return { ok: false, error: `ハーネス「${(data as { name: string }).name}」は無効化されています` };
        const body = String((data as { body: string }).body ?? "");
        return { ok: true, data: { id, name: (data as { name: string }).name, body, reading: definitionReading(parseDefinition(body)) } };
      }
      case "createHarness": {
        const spaceId = String(input.spaceId ?? "").trim();
        if (!UUID.test(spaceId)) return { ok: false, error: "spaceId は UUID で渡してください" };
        const harnessName = textArg(input.name, "name", 200).trim();
        const body = textArg(input.body, "body", MAX_BODY);
        const check = harnessSaveCheck(body);
        if (check.errors.length) return { ok: false, error: harnessRefusal(check.errors) };
        const createdBy = actor?.userId ?? (await db.auth.getUser()).data.user?.id ?? null;
        const enabled = input.enabled === false ? false : true;
        const { data, error } = await db.from("definitions")
          .insert({ activity_space_id: spaceId, name: harnessName, body, enabled, created_by: createdBy })
          .select("id, enabled").single();
        if (error) throw error;
        const row = data as { id: string; enabled: boolean };
        return { ok: true, data: { id: row.id, name: harnessName, enabled: row.enabled, notes: check.notes, reading: definitionReading(parseDefinition(body)) } };
      }
      case "updateHarness": {
        const id = String(input.id ?? "").trim();
        if (!UUID.test(id)) return { ok: false, error: "id は UUID で渡してください（listHarnesses の id）" };
        const patch: Record<string, unknown> = {};
        if (input.name !== undefined) patch.name = textArg(input.name, "name", 200).trim();
        if (input.body !== undefined) patch.body = textArg(input.body, "body", MAX_BODY);
        if (!Object.keys(patch).length) return { ok: false, error: "name か body を渡してください" };
        const { data: current, error: readError } = await db.from("definitions").select("id, name, body").eq("id", id).maybeSingle();
        if (readError) throw readError;
        if (!current) return { ok: false, error: "ハーネスが見つかりません" };
        const previousName = String((current as { name: string }).name);
        const body = typeof patch.body === "string" ? patch.body : String((current as { body: string }).body ?? "");
        const check = harnessSaveCheck(body);
        if (patch.body !== undefined && check.errors.length) return { ok: false, error: harnessRefusal(check.errors) };
        const { data, error } = await db.from("definitions").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select("id, name");
        if (error) throw error;
        if (!data?.length) return { ok: false, error: "このハーネスを書き換える権限がありません" };
        return { ok: true, data: { id, name: (data[0] as { name: string }).name, previousName, notes: check.notes, reading: definitionReading(parseDefinition(body)) } };
      }
      case "setElementHarness": {
        const elementId = String(input.elementId ?? "").trim();
        if (!UUID.test(elementId)) return { ok: false, error: "elementId は UUID で渡してください" };
        const hasDef = Object.prototype.hasOwnProperty.call(input, "definitionId");
        const hasWeight = Object.prototype.hasOwnProperty.call(input, "aiWeight");
        if (!hasDef && !hasWeight) return { ok: false, error: "definitionId か aiWeight のどちらかを渡してください" };

        const { data: el, error: elErr } = await db
          .from("elements")
          .select("id, title, object_id, objects(activity_space_id)")
          .eq("id", elementId)
          .maybeSingle();
        if (elErr) throw elErr;
        if (!el) return { ok: false, error: "Element が見つからないか、見る権限がありません" };
        const obj = (el as { objects?: { activity_space_id?: string | null } | { activity_space_id?: string | null }[] | null }).objects;
        const elSpaceId = (Array.isArray(obj) ? obj[0]?.activity_space_id : obj?.activity_space_id) ?? null;

        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        let harnessName: string | null = null;
        if (hasDef) {
          if (input.definitionId === null) {
            patch.definition_id = null;
          } else {
            const defId = String(input.definitionId ?? "").trim();
            if (!UUID.test(defId)) return { ok: false, error: "definitionId は UUID または null で渡してください" };
            const { data: def, error: defErr } = await db
              .from("definitions")
              .select("id, name, enabled, activity_space_id")
              .eq("id", defId)
              .maybeSingle();
            if (defErr) throw defErr;
            if (!def) return { ok: false, error: "ハーネスが見つからないか、見る権限がありません" };
            const d = def as { id: string; name: string; enabled: boolean; activity_space_id: string | null };
            if (!d.enabled) return { ok: false, error: `ハーネス「${d.name}」は無効化されています` };
            if (elSpaceId && d.activity_space_id && d.activity_space_id !== elSpaceId) {
              return { ok: false, error: "別の Space のハーネスは結び付けられません" };
            }
            patch.definition_id = d.id;
            harnessName = d.name;
          }
        }
        if (hasWeight) {
          if (input.aiWeight === null) {
            patch.ai_weight = null;
          } else if (input.aiWeight === "light" || input.aiWeight === "standard" || input.aiWeight === "heavy") {
            patch.ai_weight = input.aiWeight;
          } else {
            return { ok: false, error: "aiWeight は light / standard / heavy / null のいずれかを渡してください" };
          }
        }
        const { data: updated, error: upErr } = await db
          .from("elements")
          .update(patch)
          .eq("id", elementId)
          .select("id, title, definition_id, ai_weight");
        if (upErr) throw upErr;
        if (!updated?.length) return { ok: false, error: "この Element を書き換える権限がありません" };
        return {
          ok: true,
          data: {
            ...(updated[0] as Record<string, unknown>),
            ...(harnessName ? { harnessName } : {}),
          },
        };
      }
      case "listHarnessTests": {
        const defId = String(input.definitionId ?? "").trim();
        if (!UUID.test(defId)) return { ok: false, error: "definitionId は UUID で渡してください" };
        const { data, error } = await db
          .from("definition_tests")
          .select("id, name, source_run_label, source_run_status, tainted, captured_at, last_result, last_run_id, last_run_at")
          .eq("definition_id", defId)
          .order("captured_at", { ascending: false })
          .limit(50);
        if (error) throw error;
        const rows = (data ?? []) as Record<string, unknown>[];
        return { ok: true, data: rows, meta: { rows: rows.length } };
      }
      case "runHarnessTests": {
        const defId = String(input.definitionId ?? "").trim();
        if (!UUID.test(defId)) return { ok: false, error: "definitionId は UUID で渡してください" };
        const testId = typeof input.testId === "string" && input.testId.trim() ? input.testId.trim() : null;
        if (testId && !UUID.test(testId)) return { ok: false, error: "testId は UUID で渡してください" };
        let q = db
          .from("definition_tests")
          .select("id, name, definition_id, last_result, last_run_at")
          .eq("definition_id", defId)
          .order("captured_at", { ascending: false })
          .limit(20);
        if (testId) q = q.eq("id", testId);
        const { data, error } = await q;
        if (error) throw error;
        const tests = (data ?? []) as { id: string; name: string; last_result: unknown; last_run_at: string | null }[];
        if (!tests.length) return { ok: false, error: "対象の定義テストが見つかりませんでした" };
        return {
          ok: true,
          data: {
            definitionId: defId,
            testIds: tests.map((t) => t.id),
            tests: tests.map((t) => ({ id: t.id, name: t.name, lastResult: t.last_result, lastRunAt: t.last_run_at })),
            note: "ハーネス画面のテスト欄または run-agent definitionTest.launch から各テストを実行できます。",
          },
          meta: { rows: tests.length },
        };
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
