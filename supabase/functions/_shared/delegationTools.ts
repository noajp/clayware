// Clay handing work to Element runs — Claude's Agent tool on the Activity
// tree. A subagent there is a run of Clayware's own engine on an Element:
// it works in its own context, leaves its record on the Element (steps,
// report comment, artifacts), and its report is read back with
// getRunReport. One level only: the tool is the chat driver's, never
// offered to an Element's run, a Portfolio conversation or an outside
// agent, so delegated runs do not delegate in turn.
//
// A start is exactly the one a person's click makes (web agentData's
// startAgentRun): the queued row inserted as the person, then handed to
// the engine with their session — so RLS decides what may be started,
// and the run works with the person's reach, as it would from the board.
// The engine-side work is injected (DelegationDeps) so this file stays
// testable without a database or a network.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resolveElementId, type ToolDef } from "./boardTools.ts";

/** The most runs one call may start. */
export const MAX_RUNS_PER_CALL = 5;

/** The statuses that hold an Element: a run in one of them is its open
 *  run, and a second is not started beside it. awaiting_input is a run
 *  resting on a person's answer — still the Element's run. */
export const OPEN_RUN_STATUSES = ["queued", "running", "awaiting_approval", "paused", "awaiting_input"] as const;

export const START_RUNS_TOOL: ToolDef = {
  name: "startElementRuns",
  description:
    "Element の仕事を Clayware の AI 実行に任せる（サブエージェント）。任せた実行はそれぞれ自分の文脈で動き、経過・完了報告・成果物を Element に残す。" +
    "時間のかかる調査や作成、並べて進められる複数の仕事、Element として記録に残したい仕事に使い、この会話の中では待たずに次へ進む。結果は getRunReport で読む。" +
    `1 回に ${MAX_RUNS_PER_CALL} 件まで。instruction は任せる人への補足（Element の説明に無い条件・締め切り・出力の形）。` +
    "mode: execute は仕事を最後まで行う（既定）、reply は Element への問いかけに答えるだけ。weight は使うモデルの重さ（light・standard・heavy）。" +
    "すでに実行中の Element は busy として返す（2 本目は始めない）。",
  input_schema: {
    type: "object",
    properties: {
      runs: {
        type: "array",
        maxItems: MAX_RUNS_PER_CALL,
        items: {
          type: "object",
          properties: {
            elementId: { type: "string", description: "任せる Element の id（UUID か ELE-NNN の表示 id）" },
            instruction: { type: "string", description: "任せる相手への補足（任意）" },
            mode: { type: "string", enum: ["execute", "reply"], description: "execute（既定）か reply" },
            weight: { type: "string", enum: ["light", "standard", "heavy"], description: "使うモデルの重さ（任意。light=速い・安い、heavy=難しい仕事向け）" },
          },
          required: ["elementId"],
          additionalProperties: false,
        },
      },
    },
    required: ["runs"],
    additionalProperties: false,
  },
};

export interface StartRequest { elementId: string; instruction?: string; mode?: "execute" | "reply"; weight?: "light" | "standard" | "heavy" }

/** Pure. The call's requests, or why the call cannot be made at all. */
export function parseStartRequests(input: Record<string, unknown>): { requests: StartRequest[] } | { error: string } {
  const runs = Array.isArray(input.runs) ? input.runs as Record<string, unknown>[] : [];
  if (runs.length === 0) return { error: "runs に任せる Element を 1 件以上渡してください" };
  if (runs.length > MAX_RUNS_PER_CALL) return { error: `1 回に任せられるのは ${MAX_RUNS_PER_CALL} 件までです` };
  const seen = new Set<string>();
  const requests: StartRequest[] = [];
  for (const r of runs) {
    const elementId = String(r?.elementId ?? "").trim();
    if (!elementId || seen.has(elementId)) continue;
    seen.add(elementId);
    const instruction = typeof r.instruction === "string" && r.instruction.trim() ? r.instruction.trim().slice(0, 4_000) : undefined;
    const mode = r.mode === "reply" ? "reply" : "execute";
    const weight = r.weight === "light" || r.weight === "standard" || r.weight === "heavy" ? r.weight : undefined;
    if (mode === "reply" && !instruction) return { error: `reply では instruction（問いかけ）が必要です（${elementId}）` };
    requests.push({ elementId, ...(instruction ? { instruction } : {}), mode, ...(weight ? { weight } : {}) });
  }
  return { requests };
}

export interface StartedRun { elementId: string; displayId: string | null; title: string; runId: string; mode: "execute" | "reply" }
export interface StartOutcome {
  started: StartedRun[];
  busy: { elementId: string; title: string; runId: string; status: string }[];
  refused: { elementId: string; reason: string }[];
}

export interface DelegationDeps {
  /** The person's own client: RLS decides what they may start. */
  db: SupabaseClient;
  userId: string;
  /** Hands a queued run to the engine (POST run-agent with the person's
   *  session). True when the engine took it. */
  startEngine(runId: string): Promise<boolean>;
}

/**
 * Starts the requested runs, one at a time, the way a person's click
 * does. Never throws: every request lands in started, busy or refused,
 * with a reason the model can say. A run the engine did not take is
 * closed (cancelled, with why) so it never holds its Element.
 */
export async function startElementRuns(deps: DelegationDeps, requests: StartRequest[]): Promise<StartOutcome> {
  const out: StartOutcome = { started: [], busy: [], refused: [] };
  for (const req of requests) {
    try {
      const id = await resolveElementId(deps.db, req.elementId);
      if (!id) { out.refused.push({ elementId: req.elementId, reason: "Element が見つかりません（見えないか、存在しません）" }); continue; }
      const { data: el } = await deps.db.from("elements").select("id, title, display_id, status").eq("id", id).maybeSingle();
      const element = el as { id: string; title: string; display_id: string | null; status: string | null } | null;
      if (!element) { out.refused.push({ elementId: req.elementId, reason: "Element が見つかりません" }); continue; }
      if (req.mode !== "reply" && (element.status === "done" || element.status === "cancelled")) {
        out.refused.push({ elementId: req.elementId, reason: `「${element.title}」は ${element.status} です。やり直すなら Element の状態を戻してから任せる` });
        continue;
      }
      const { data: open } = await deps.db.from("agent_runs").select("id, status")
        .eq("element_id", id).in("status", [...OPEN_RUN_STATUSES]).order("created_at", { ascending: false }).limit(1);
      const openRun = ((open ?? []) as { id: string; status: string }[])[0];
      if (openRun) { out.busy.push({ elementId: id, title: element.title, runId: openRun.id, status: openRun.status }); continue; }
      if (req.weight) await deps.db.from("elements").update({ ai_weight: req.weight }).eq("id", id);
      const { data: row, error } = await deps.db.from("agent_runs").insert({
        element_id: id, triggered_from: "clay", triggered_by: deps.userId, status: "queued",
        mode: req.mode ?? "execute", prompt: req.instruction ?? null,
      }).select("id").single();
      if (error || !row) {
        // One open run per Element: another start won the race.
        if ((error as { code?: string } | null)?.code === "23505") {
          out.busy.push({ elementId: id, title: element.title, runId: "", status: "queued" });
        } else {
          out.refused.push({ elementId: req.elementId, reason: `実行を作れませんでした: ${error?.message ?? "不明な理由"}` });
        }
        continue;
      }
      const runId = (row as { id: string }).id;
      const taken = await deps.startEngine(runId).catch(() => false) || await deps.startEngine(runId).catch(() => false);
      if (!taken) {
        await deps.db.from("agent_runs").update({ status: "cancelled", finished_at: new Date().toISOString(), error: "エンジンに渡せませんでした（Clay からの開始）" })
          .eq("id", runId).eq("status", "queued");
        out.refused.push({ elementId: req.elementId, reason: "エンジンが実行を受け取れませんでした。少し待ってからもう一度任せる" });
        continue;
      }
      out.started.push({ elementId: id, displayId: element.display_id, title: element.title, runId, mode: req.mode ?? "execute" });
    } catch (e) {
      out.refused.push({ elementId: req.elementId, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Pure. The tool result the model reads: what started, what was
 *  already running, what could not start — and how to read back. */
export function startOutcomeText(o: StartOutcome): string {
  return JSON.stringify({
    ...o,
    next: o.started.length
      ? "任せた実行は裏で進む。結果や進み具合は getRunReport（runId）で読む。人には、何を任せたかと、Element の画面で経過が見えることを伝える。"
      : undefined,
  });
}
