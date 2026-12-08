// CM-15: External runner delegation tools (`listDelegatedElements`, `delegateToRunner`).
// Distinct from P-35 `handoff` (which hands work between Clayware tasks): these
// mark an Element with `runner = 'claude-code'` so external MCP/CLI agents pick
// it up and Clayware's in-app driveEngine leaves it alone.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EXTERNAL_RUNNER_KINDS = ["claude-code", "clayware"] as const;
export type ExternalRunnerKind = (typeof EXTERNAL_RUNNER_KINDS)[number];

export const RUNNER_READ_TOOLS: ToolDef[] = [
  {
    name: "listDelegatedElements",
    description:
      "外部ランナー（例: claude-code）に委任されている未完了の Element 一覧を返す。外部エージェントが自分の担当作業を拾うときや、委任中の作業を確認するときに使う。",
    input_schema: {
      type: "object",
      properties: {
        runner: { type: "string", enum: ["claude-code"], description: "絞り込む外部ランナー名（既定は claude-code）" },
        spaceId: { type: "string", description: "対象 Space の UUID（省略時は閲覧可能な全 Space）" },
        limit: { type: "number", description: "取得上限（既定 25、最大 100）" },
      },
      additionalProperties: false,
    },
  },
];

export const RUNNER_WRITE_TOOLS: ToolDef[] = [
  {
    name: "delegateToRunner",
    description:
      "重いコード作業などの Element を外部ランナー（claude-code）へ委任する、または Clayware 内実行（clayware）へ戻す。P-35 の handoff（Element 間の引き継ぎ）とは別で、実行主体（runner 列）を切り替える。claude-code に委任された Element は駆動エンジンが自動で拾わなくなる。",
    input_schema: {
      type: "object",
      properties: {
        elementId: { type: "string", description: "対象 Element の UUID" },
        runner: { type: "string", enum: ["claude-code", "clayware"], description: "委任先ランナー（claude-code = 外部、clayware = アプリ内実行に戻す）" },
        note: { type: "string", description: "外部ランナーへ伝える補足メモ（任意。Element のコメントとして残る）" },
      },
      required: ["elementId", "runner"],
      additionalProperties: false,
    },
  },
];

export const RUNNER_TOOLS: ToolDef[] = [...RUNNER_READ_TOOLS, ...RUNNER_WRITE_TOOLS];
export const RUNNER_TOOL_NAMES = new Set(RUNNER_TOOLS.map((t) => t.name));

/** Pure (CM-15). True when an Element is delegated to an external runner
 *  that Clayware's in-app driveEngine must NOT claim or start. */
export function isExternallyDelegatedRunner(runner: string | null | undefined): boolean {
  return runner === "claude-code";
}

export async function runRunnerTool(
  db: SupabaseClient,
  name: string,
  input: Record<string, unknown>,
  actor: BoardActor,
  spaceId: string | null = null,
): Promise<ToolResult> {
  try {
    if (name === "listDelegatedElements") {
      const runner = typeof input.runner === "string" && input.runner.trim() ? input.runner.trim() : "claude-code";
      const targetSpace = typeof input.spaceId === "string" && UUID.test(input.spaceId.trim()) ? input.spaceId.trim() : spaceId;
      const limit = typeof input.limit === "number" && input.limit > 0 ? Math.min(Math.floor(input.limit), 100) : 25;
      let q = db
        .from("elements")
        .select("id, title, display_id, status, priority, runner, object_id, updated_at, objects(activity_space_id, name)")
        .eq("runner", runner)
        .in("status", ["todo", "in_progress", "in_review"])
        .order("updated_at", { ascending: false })
        .limit(limit);
      if (targetSpace) q = q.eq("objects.activity_space_id", targetSpace);
      const { data, error } = await q;
      if (error) return { ok: false, error: error.message };
      const rows = ((data ?? []) as Record<string, unknown>[]).filter((r) => {
        if (!targetSpace) return true;
        const obj = r.objects as { activity_space_id?: string | null } | { activity_space_id?: string | null }[] | null;
        const sid = Array.isArray(obj) ? obj[0]?.activity_space_id : obj?.activity_space_id;
        return !sid || sid === targetSpace;
      });
      return { ok: true, data: rows, meta: { rows: rows.length } };
    }

    if (name === "delegateToRunner") {
      const elementId = typeof input.elementId === "string" ? input.elementId.trim() : "";
      if (!UUID.test(elementId)) return { ok: false, error: "elementId は UUID で渡してください" };
      const runner = input.runner === "claude-code" || input.runner === "clayware" ? input.runner : null;
      if (!runner) return { ok: false, error: "runner は claude-code または clayware を指定してください" };
      const runnerVal = runner === "clayware" ? null : runner;
      const { data, error } = await db
        .from("elements")
        .update({ runner: runnerVal, updated_at: new Date().toISOString() })
        .eq("id", elementId)
        .select("id, title, display_id, status, runner")
        .maybeSingle();
      if (error) return { ok: false, error: error.message };
      if (!data) return { ok: false, error: "Element が見つからないか、変更権限がありません" };
      const note = typeof input.note === "string" ? input.note.trim().slice(0, 2000) : "";
      if (note) {
        await db.from("element_comments").insert({
          element_id: elementId,
          content: `[runner:${runner}] ${note}`,
          author_id: actor.userId ?? null,
          author_kind: "ai_agent",
          author_name: actor.agent,
        });
      }
      return { ok: true, data, meta: { rows: 1 } };
    }

    return { ok: false, error: `Unknown runner tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
