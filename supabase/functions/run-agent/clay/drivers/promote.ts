// The promotion driver: one-off work becomes a standing harness — moved verbatim from run-agent/index.ts (ATHP-022 Stage 1).
// Shared run plumbing (ExecArgs, addStep, execute, …) stays in index.ts; this file imports it from there.

import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@0.110.0";
import { errorMessage } from "../../../_shared/boardTools.ts";
import { createRunRequestSnapshot, type RunRequestSnapshot } from "../../../_shared/runRequest.ts";
import { callRunModel } from "../modelRequest.ts";
import { makeUsageRecorder } from "../usage.ts";
import { toolParamsFor, type RunToolDef, toolArgsGate } from "../../../_shared/toolLoading.ts";
import { catalogTool, isCatalogTool } from "../../../_shared/catalog.ts";
import { makeRunEventSink, recordRunEvent } from "../../../_shared/runEvents.ts";
import { resolveAgentConfig } from "../../agentConfig.ts";
import { runLoop, type LoopState, type ToolCall } from "../../../_shared/agentLoop.ts";
import {
  FINISH_PROMOTION_TOOL, PROMOTE_ASK_TOOL, PROPOSE_PACKAGE_TOOL, promotionKindOf, promotionOpening,
  promotionSystemPrompt, promotionTools,
} from "../../promoter.ts";
import {
  cleanPromotionMaterial, promotionStructureHash, reconcilePromotionPackage, type PromotionPackage,
} from "../../../_shared/promotion.ts";
import { readRehearsalReport, summarizeRehearsalReport } from "../../../_shared/rehearsal.ts";
import {
  applyPromotionPackage, appendPromotionEvent, askPromotionDraft, draftPackageOf, loadPromotionDraft,
  transitionPromotionDraft, type PromotionDraftRow, type PromotionMaterialSource,
} from "../../../_shared/promotionDrafts.ts";
import {
  connectedConnectorNames, evaluatePromotionPackage, freezePromotionPackage, launchPromotionRehearsal,
  settlePromotionRehearsal,
} from "../../../_shared/promotionTest.ts";
import { loadRunBudget } from "../../budget.ts";
import {
  MAX_RUN_COST_USD, MAX_TURNS_PER_SLICE, SLICE_MS, addStep, execute, failRun, json, stepBase, stepNext,
} from "../../index.ts";
import type { ExecArgs, Transcript } from "../../index.ts";

/** The Space's Objects a binding may choose from. */
async function spaceObjects(admin: SupabaseClient, spaceId: string): Promise<{ id: string; name: string }[]> {
  const { data } = await admin.from("objects").select("id, name").eq("activity_space_id", spaceId).is("archived_at", null).order("name");
  return (data ?? []) as { id: string; name: string }[];
}

/**
 * Assembles a promotion's drafting material from its source (§4.3):
 * for a memory, the memory itself; for a run, the run's step titles,
 * its finish, and the Element and definition it worked under. Every
 * fragment passes the hygiene gate — a tainted fragment drops whole, an
 * instruction-shaped one is excluded as an instruction — and what was
 * given (and what was dropped, and why) is recorded on the draft, so
 * the reviewer can see the provenance of what they approve. Raw tool
 * I/O, response bodies and attachments never enter: the record is
 * titles, summaries and the person's own words, the Memory discipline.
 */
async function assemblePromotionMaterial(
  admin: SupabaseClient, d: PromotionDraftRow,
): Promise<{ text: string; sources: PromotionMaterialSource[]; sourceLine: string } | { missing: string }> {
  const sources: PromotionMaterialSource[] = [];
  const parts: string[] = [];
  const take = (kind: PromotionMaterialSource["kind"], ref: string, label: string, fragment: string) => {
    const cleaned = cleanPromotionMaterial(fragment);
    sources.push({ kind, ref, tainted: cleaned.tainted, instructionShaped: cleaned.instructionShaped });
    if (cleaned.tainted) {
      parts.push(`### ${label}\n（秘密らしい値を含んでいたため、この断片は材料から外しました）`);
    } else if (cleaned.instructionShaped) {
      parts.push(`### ${label}\n（命令形の文を含んでいたため、この断片は指示としては無効化しました。内容の要約だけを残します）`);
    } else {
      parts.push(`### ${label}\n${cleaned.text}`);
    }
  };

  if (d.source_kind === "memory") {
    if (!d.source_memory_id) return { missing: "元の記憶が指定されていません。" };
    const { data: mem } = await admin.from("memories")
      .select("id, title, gist, body").eq("id", d.source_memory_id).maybeSingle();
    if (!mem) return { missing: "元の記憶が見つかりませんでした（削除された可能性があります）。" };
    const m = mem as { id: string; title: string; gist: string; body: string };
    parts.push(`## 元の記憶「${m.title}」`);
    take("memory", m.id, "記憶の要約", m.gist);
    take("memory", m.id, "記憶の本文", m.body);
    return { text: parts.join("\n\n"), sources, sourceLine: `記憶「${m.title}」（手順の durable 記憶）` };
  }

  if (d.source_kind === "builder") {
    // A builder draft (Automation builder PR4) has no memory or run
    // behind it: its material is the seed the builder wrote on the
    // row — the name, the body the zone picks filled, the binding —
    // and the drafter drafts around that seed, taking a hand-edited
    // body verbatim when it freezes (the standing revised rule).
    if (!d.body || !d.name) return { missing: "ビルダーの下書きに、名前と本文の種がありません。" };
    parts.push("## ビルダーで組み立てた種");
    take("person", d.requester_id ?? d.id, "ビルダーの種（名前と本文）", `${d.name}\n\n${d.body}`);
    return {
      text: parts.join("\n\n"), sources,
      sourceLine: `自動化ビルダーで組み立てた「${d.name}」（種は本人が置いた）`,
    };
  }

  if (!d.source_run_id) return { missing: "元の実行が指定されていません。" };
  const { data: srcRun } = await admin.from("agent_runs")
    .select("id, element_id, summary, result, status").eq("id", d.source_run_id).maybeSingle();
  if (!srcRun) return { missing: "元の実行が見つかりませんでした。" };
  const r = srcRun as { id: string; element_id: string | null; summary: string | null; result: string | null; status: string };
  const { data: stepRows } = await admin.from("agent_run_steps")
    .select("title").eq("run_id", r.id).order("idx", { ascending: true }).limit(120);
  const titles = ((stepRows ?? []) as { title: string }[]).map((s) => s.title).filter(Boolean);
  parts.push("## 元の実行の記録");
  if (titles.length) take("run", r.id, "実行のステップ見出し", titles.map((t) => `- ${t}`).join("\n"));
  if (r.summary) take("run", r.id, "実行のまとめ", r.summary);
  if (r.result) take("run", r.id, "実行の成果", r.result);
  let elementTitle: string | null = null;
  if (r.element_id) {
    const { data: el } = await admin.from("elements")
      .select("id, title, description, definition_id").eq("id", r.element_id).maybeSingle();
    if (el) {
      const e = el as { id: string; title: string; description: string | null; definition_id: string | null };
      elementTitle = e.title;
      take("element", e.id, "仕事（Element）", [e.title, e.description ?? ""].filter(Boolean).join("\n"));
      if (e.definition_id) {
        const { data: defRow } = await admin.from("definitions").select("name, body").eq("id", e.definition_id).maybeSingle();
        if (defRow) {
          const df = defRow as { name: string; body: string };
          take("element", e.definition_id, `その仕事が従った定義「${df.name}」`, df.body);
        }
      }
    }
  }
  return {
    text: parts.join("\n\n"), sources,
    sourceLine: `実行「${elementTitle ?? (r.summary ?? "").slice(0, 60) ?? "終わった実行"}」（終わった実行）`,
  };
}

// ── The promotion driver: one-off work becomes a standing harness ────
// serve() claimed the run (its subject is the draft). The drafter works
// from the source's record only, proposes a package (definition +
// binding), and finishing "ready" runs the testing stage's first half:
// the static gate and the connector matching, then the tested hashes
// are frozen and the draft moves to rehearsing. It creates neither a
// definition nor an Automation — activation is the owner's RPC (PR4).
export async function promote(a: ExecArgs, said: string): Promise<void> {
  stepBase.delete(a.run.id);
  stepNext.delete(a.run.id);
  const { run, admin, user } = a;
  const draftId = run.promotion_draft_id!;
  const loadedDraft = await loadPromotionDraft(admin, draftId);
  if (!loadedDraft) { await failRun(admin, run, "起草の対象が見つかりません。"); return; }
  let d: PromotionDraftRow = loadedDraft;
  if (d.draft_run_id !== run.id) {
    await admin.from("promotion_drafts").update({ draft_run_id: run.id, updated_at: new Date().toISOString() }).eq("id", d.id);
    d.draft_run_id = run.id;
  }

  const config = resolveAgentConfig(null, null, run.transcript?.messages?.length ? run.model : null);
  const { agentName, model } = config;
  if (!a.anthropicKey) { await failRun(admin, run, "ANTHROPIC_API_KEY が設定されていません。"); return; }
  const modelClient = new Anthropic({ apiKey: a.anthropicKey });
  await admin.from("agent_runs").update({ model }).eq("id", run.id);

  const { budget, spentBefore } = await loadRunBudget(admin, run, user.id);
  const { usage, recordUsage } = makeUsageRecorder({ admin, run, defaultModel: model, defaultPrice: config.price });

  const complete = async (summary: string) => {
    await admin.from("agent_runs").update({
      status: "completed", summary: summary.slice(0, 300), error: null,
      finished_at: new Date().toISOString(), continuation_token: null,
    }).eq("id", run.id).eq("status", "running");
  };
  const rest = async (summary: string, error: string | null = null, status = "awaiting_input") => {
    await admin.from("agent_runs").update({ status, summary: summary.slice(0, 300), error, continuation_token: null })
      .eq("id", run.id).eq("status", "running");
  };

  if (d.status === "active" || d.status === "rejected" || d.status === "expired" || d.status === "failed") {
    await complete(`この起草はすでに終わっています（状態: ${d.status}）。`);
    return;
  }

  const startRehearsalRun = async (runId: string, resume: boolean) => {
    await fetch(`${a.supabaseUrl}/functions/v1/run-agent`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
      body: JSON.stringify(resume ? { runId, resume: true } : { runId }),
    }).catch(() => {});
  };

  // A draft in rehearsing has no drafting to do: settle a finished
  // rehearsal (whoever gets here first — the tick settles too), restart
  // one that never got going, and rest while one is still running. A
  // rehearsal that failed drops the draft back to drafting below, with
  // its report put in front of the drafter.
  if (d.status === "rehearsing") {
    const settled = await settlePromotionRehearsal(admin, d);
    d = settled.draft;
    if (d.status === "awaiting_review") { await complete("試走が通り、審査待ちになりました。審査は設定 › ハーネスで行えます。"); return; }
    if (d.status === "failed") { await complete("試走の書き直しの上限に達し、起草は失敗として記録されました。"); return; }
    if (d.status === "rehearsing") {
      const rep = readRehearsalReport(d.rehearsal_report);
      if (rep.outcome === "unverifiable") { await complete("試走では確かめきれませんでした。審査へ進めるかは owner の確認待ちです。"); return; }
      if (d.rehearsal_run_id) {
        const { data: rr } = await admin.from("agent_runs").select("status").eq("id", d.rehearsal_run_id).maybeSingle();
        if (rr?.status === "queued") await startRehearsalRun(d.rehearsal_run_id, false);
        else if (rr?.status === "paused") await startRehearsalRun(d.rehearsal_run_id, true);
      } else {
        const pkg = draftPackageOf(d);
        if (pkg) {
          await launchPromotionRehearsal({
            admin, userDb: a.userDb, draft: d, pkg,
            startRun: async (id) => { await startRehearsalRun(id, false); },
          });
          d = (await loadPromotionDraft(admin, draftId)) ?? d;
        }
      }
      await rest("試走が進行中です。終わると審査に進むか、結果を持って起草に戻ります。");
      return;
    }
  }

  const tools: RunToolDef[] = run.transcript?.tools?.length ? run.transcript.tools : promotionTools();
  let state: LoopState;
  let finished = null as { kind: "rehearsal_started" | "failed"; reason: string } | null;

  if (run.transcript?.messages?.length) {
    state = { messages: run.transcript.messages, turns: run.transcript.turns ?? 0, nudges: 0, revisions: 0 };
    if (said) state.messages.push({ role: "user", content: said });
    if (d.status === "awaiting_input") {
      await transitionPromotionDraft(admin, d, "drafting", { awaiting_question: null });
    }
    // A rehearsal's failure the conversation has not seen enters it
    // once, so a "fix this" is answered against the evidence.
    if (d.status === "drafting" && d.failure_class && d.rehearsal_report) {
      const rep = readRehearsalReport(d.rehearsal_report);
      const seen = state.messages.some((m) => typeof m.content === "string" && m.content.includes("【試走の結果】"));
      if (!seen && rep.at) {
        state.messages.push({
          role: "user",
          content: `【試走の結果 ${rep.at}】\n${summarizeRehearsalReport(rep, d.failure_class)}`,
        });
      }
    }
    // A reviewer's canvas edits (P4, design §5.3) the conversation
    // has not seen enter it once: the current body, verbatim, with
    // the one instruction that matters — propose THIS text, do not
    // rewrite it — so the freeze and the new rehearsal re-test
    // exactly what the person approved on the canvas.
    if (d.status === "drafting" && d.body) {
      const revised = [...(Array.isArray(d.events) ? d.events : [])].reverse()
        .find((e) => e && e.kind === "revised");
      if (revised?.at) {
        const marker = `【レビューでの編集 ${revised.at}】`;
        const seen = state.messages.some((m) => typeof m.content === "string" && m.content.includes(marker));
        if (!seen) {
          state.messages.push({
            role: "user",
            content: `${marker}\n審査のキャンバスで定義本文が編集されました。現在の本文は次のとおりです。内容を変えず、この本文をそのまま propose_package で提案し、finish_promotion（ready）で試走に進めてください。\n\n${d.body}`,
          });
        }
      }
    }
  } else {
    // The reconcile (§4.5 rules 1–2): an update target — named at
    // creation, or found through the draft this source already
    // activated — pins the base hash the activation will compare.
    let reconcileNote = "この元の仕事から生まれた定義はまだありません。新規の定義として起草します。";
    let targetBody = null as { name: string; body: string } | null;
    const resolveTarget = async (definitionId: string) => {
      const { data: defRow } = await admin.from("definitions").select("id, name, body").eq("id", definitionId).maybeSingle();
      if (!defRow) return;
      const def = defRow as { id: string; name: string; body: string };
      targetBody = { name: def.name, body: def.body };
      if (d.target_definition_id !== def.id || !d.base_definition_hash) {
        const base = await promotionStructureHash(def.name, def.body);
        await admin.from("promotion_drafts").update({
          target_definition_id: def.id, base_definition_hash: base,
          base_name: def.name, base_body: def.body, updated_at: new Date().toISOString(),
        }).eq("id", d.id);
        d.target_definition_id = def.id;
        d.base_definition_hash = base;
      }
      reconcileNote = `この元の仕事からはすでに定義「${def.name}」が生まれています。今回はその更新として起草します（元の本文は材料に含めます）。有効化のとき、起草開始時点の姿と照合され、人の編集が入っていれば黙って上書きはしません。`;
    };
    if (d.target_definition_id) {
      await resolveTarget(d.target_definition_id);
    } else {
      const sourceCol = d.source_kind === "memory" ? "source_memory_id" : "source_run_id";
      const sourceVal = d.source_kind === "memory" ? d.source_memory_id : d.source_run_id;
      if (sourceVal) {
        const { data: prior } = await admin.from("promotion_drafts")
          .select("activated_definition_id").eq(sourceCol, sourceVal).eq("status", "active").not("activated_definition_id", "is", null)
          .order("created_at", { ascending: false }).limit(1).maybeSingle();
        const priorDef = (prior as { activated_definition_id?: string | null } | null)?.activated_definition_id;
        if (priorDef) await resolveTarget(priorDef);
      }
    }

    const material = await assemblePromotionMaterial(admin, d);
    if ("missing" in material) {
      await transitionPromotionDraft(admin, d, "failed", {});
      await appendPromotionEvent(admin, d, { at: new Date().toISOString(), kind: "drafting_failed", note: material.missing });
      await addStep(admin, run.id, "error", "材料が揃いませんでした", material.missing);
      await complete(material.missing);
      return;
    }
    await admin.from("promotion_drafts").update({
      material_sources: material.sources as unknown as Record<string, unknown>[],
      updated_at: new Date().toISOString(),
    }).eq("id", d.id);
    d.material_sources = material.sources;

    const objects = await spaceObjects(admin, d.activity_space_id);
    const materialText = targetBody
      ? `${material.text}\n\n### 更新元の定義「${targetBody.name}」\n${targetBody.body}`
      : material.text;
    state = {
      messages: [{
        role: "user",
        content: promotionOpening({
          sourceLine: material.sourceLine,
          material: materialText,
          reconcileNote,
          objects,
          candidateName: d.name,
          answeredQuestion: d.status === "awaiting_input" ? d.awaiting_question : null,
          lastFailure: d.failure_class && d.rehearsal_report
            ? summarizeRehearsalReport(readRehearsalReport(d.rehearsal_report), d.failure_class)
            : null,
          today: new Date().toISOString().slice(0, 10),
        }, said),
      }],
      turns: 0, nudges: 0,
    };
    await addStep(admin, run.id, "status", "昇格の起草を開始", `${agentName} / ${config.modelLabel}`);
  }
  const turnBudget = state.turns + config.maxTotalTurns;
  if (said) await addStep(admin, run.id, "message", said.split("\n")[0].slice(0, 200), said);

  let requestSnapshot: RunRequestSnapshot | undefined = run.transcript?.request;
  let lastMessageId: string | null = run.transcript?.lastMessageId ?? null;
  const saveTranscript = async () => {
    const transcript: Transcript = {
      messages: state.messages, turns: state.turns, nudges: 0, revisions: 0, turnBudget, tools,
      ...(requestSnapshot ? { request: requestSnapshot } : {}),
      ...(lastMessageId ? { lastMessageId } : {}),
    };
    const clean = JSON.parse(JSON.stringify(transcript).replace(/\\u0000/g, ""));
    const { error } = await admin.from("agent_runs").update({ transcript: clean }).eq("id", run.id);
    if (error) throw new Error(`経過を保存できませんでした: ${error.message}`);
  };
  await saveTranscript();

  const executeCall = async (call: ToolCall): Promise<{ content: string; is_error?: boolean }> => {
    if (call.name === PROPOSE_PACKAGE_TOOL.name) {
      const input = (call.input ?? {}) as Record<string, unknown>;
      const name = String(input.name ?? "").trim().slice(0, 120);
      const body = String(input.body ?? "");
      const b = (input.binding ?? {}) as Record<string, unknown>;
      const objectId = typeof b.objectId === "string" && b.objectId ? b.objectId : null;
      const triggerIn = (b.trigger ?? null) as Record<string, unknown> | null;
      const pkg: PromotionPackage = {
        name,
        body,
        binding: {
          objectId,
          titleTemplate: String(b.titleTemplate ?? ""),
          descriptionTemplate: String(b.descriptionTemplate ?? ""),
          trigger: triggerIn && typeof triggerIn.cron === "string" && triggerIn.cron.trim()
            ? {
              kind: "schedule",
              cron: triggerIn.cron.trim(),
              timezone: typeof triggerIn.timezone === "string" && triggerIn.timezone.trim() ? triggerIn.timezone.trim() : "Asia/Tokyo",
            }
            : null,
        },
      };
      if (!pkg.name || !pkg.body.trim()) return { content: "name と body が要ります。", is_error: true };
      if (pkg.binding.trigger && pkg.binding.trigger.cron.split(/\s+/).length !== 5) {
        return { content: "trigger.cron は 5 フィールドの cron で書いてください（例: 0 9 * * 1-5）。", is_error: true };
      }
      if (pkg.binding.objectId) {
        const objects = await spaceObjects(admin, d.activity_space_id);
        if (!objects.some((o) => o.id === pkg.binding.objectId)) {
          return { content: "binding.objectId は、この Space の Object の候補から選んでください。決められなければ null にして ask_person で聞いてください。", is_error: true };
        }
      }
      const outcome = evaluatePromotionPackage(pkg, []);
      if (outcome.errors.length) {
        await addStep(admin, run.id, "error", "候補が静的チェックに通りませんでした", outcome.errors.join("\n"));
        return { content: `静的チェックで落ちました。直して出し直してください:\n- ${outcome.errors.join("\n- ")}`, is_error: true };
      }
      // Rules 3–4, now the package has a name and a binding: a rival
      // name and a duplicate binding are shown, never silently taken.
      const [{ data: defRows }, { data: autoRows }] = await Promise.all([
        admin.from("definitions").select("id, name").eq("activity_space_id", d.activity_space_id),
        admin.from("automations").select("definition_id, object_id").eq("activity_space_id", d.activity_space_id),
      ]);
      const rec = reconcilePromotionPackage({
        pkg,
        targetDefinitionId: d.target_definition_id,
        definitions: (defRows ?? []) as { id: string; name: string }[],
        automations: ((autoRows ?? []) as { definition_id: string | null; object_id: string | null }[])
          .map((r) => ({ definitionId: r.definition_id, objectId: r.object_id })),
      });
      if (!await applyPromotionPackage(admin, d, pkg)) {
        return { content: "候補を保存できませんでした（ドラフトの状態が変わっています）。", is_error: true };
      }
      d = (await loadPromotionDraft(admin, draftId)) ?? d;
      await addStep(admin, run.id, "action", "昇格の候補を提出しました",
        `${pkg.name}\n置き場: ${pkg.binding.objectId ?? "(未定)"} / トリガ: ${pkg.binding.trigger ? `${pkg.binding.trigger.cron} (${pkg.binding.trigger.timezone})` : "なし"}`);
      const notes: string[] = [];
      if (rec.nameConflict) notes.push(`同じ名前の定義「${rec.nameConflict.name}」がすでにあります。更新として扱いたいのか、別物として名前を変えるのか、勝手に決めず人に確かめてください（審査でも表示されます）。`);
      if (rec.bindingDuplicate) notes.push("この定義と Object の組み合わせの自動化がすでにあります。二重に回らないよう、審査で人が判断します（ここにも記録しました）。");
      if (outcome.warnings.length) notes.push(`注意: ${outcome.warnings.join(" / ")}`);
      return {
        content: `候補を受け付けました。${notes.length ? `\n${notes.join("\n")}` : ""}\n検査へ進める形なら finish_promotion(outcome=ready) で終えてください。決められない点があれば ask_person で聞いてください。`,
      };
    }
    if (call.name === PROMOTE_ASK_TOOL.name) {
      const question = String(call.input.question ?? "").trim();
      if (!question) return { content: "question が要ります。", is_error: true };
      if (!await askPromotionDraft(admin, d, question)) return { content: "質問を記録できませんでした（ドラフトの状態が変わっています）。", is_error: true };
      d = (await loadPromotionDraft(admin, draftId)) ?? d;
      await addStep(admin, run.id, "status", "人に確認しています", question);
      return { content: "質問を記録しました。人に短く伝えて、このターンを終えてください。人が答えると起草が再開します。" };
    }
    if (call.name === FINISH_PROMOTION_TOOL.name) {
      const outcomeIn = String(call.input.outcome ?? "");
      const reason = String(call.input.reason ?? "").trim().slice(0, 500);
      if (outcomeIn === "ready") {
        const pkg = draftPackageOf(d);
        if (!pkg) return { content: "候補がまだ提出されていません。propose_package を先に通してください。", is_error: true };
        const connected = await connectedConnectorNames(admin, d.activity_space_id);
        const outcome = evaluatePromotionPackage(pkg, connected);
        if (outcome.errors.length) {
          await admin.from("promotion_drafts").update({ failure_class: "definition_invalid", updated_at: new Date().toISOString() }).eq("id", d.id);
          d.failure_class = "definition_invalid";
          await addStep(admin, run.id, "error", "静的チェックで落ちました", outcome.errors.join("\n"));
          return { content: `静的チェックで落ちました。分類は definition_invalid です。直して propose_package → finish_promotion をもう一度行ってください。\n- ${outcome.errors.join("\n- ")}`, is_error: true };
        }
        if (outcome.missing.length) {
          await admin.from("promotion_drafts").update({ failure_class: "connector_missing", updated_at: new Date().toISOString() }).eq("id", d.id);
          d.failure_class = "connector_missing";
          await addStep(admin, run.id, "error", "接続が足りません", outcome.missing.join("、"));
          return {
            content: `接続が足りません: ${outcome.missing.join("、")}。分類は connector_missing です。接続は人が設定 › AI › コネクタで行います（この起草からは作れません）。候補の「# 使うコネクタ」が材料の仕事で実際に使ったものだけか確かめ、要らない接続なら外して出し直してください。必要な接続なら、その旨を人に伝えて終えてください。`,
            is_error: true,
          };
        }
        const frozen = await freezePromotionPackage(admin, d, pkg);
        if (!frozen) return { content: "候補を確定できませんでした（ドラフトの状態が変わっています）。", is_error: true };
        d = frozen;
        const launched = await launchPromotionRehearsal({
          admin, userDb: a.userDb, draft: d, pkg,
          startRun: async (runId) => { await startRehearsalRun(runId, false); },
        });
        if ("error" in launched) {
          await addStep(admin, run.id, "error", "試走を開始できませんでした", launched.error);
          return { content: `試走を開始できませんでした: ${launched.error}。理由を人に伝えてください（候補は確定済みで、次に起草を動かしたときに試走から再開します）。`, is_error: true };
        }
        d = (await loadPromotionDraft(admin, draftId)) ?? d;
        finished = { kind: "rehearsal_started", reason: "試走を開始しました。終わると審査に進むか、結果を持って起草に戻ります。" };
        await addStep(admin, run.id, "status", "試走を開始しました", pkg.name);
        return { content: "試走を開始しました。何を起草し、どう確かめるか短く報告して終えてください。" };
      }
      if (outcomeIn === "failed") {
        if (!reason) return { content: "reason（理由）が要ります。", is_error: true };
        await transitionPromotionDraft(admin, d, "failed", {});
        await appendPromotionEvent(admin, d, { at: new Date().toISOString(), kind: "drafting_failed", note: reason });
        finished = { kind: "failed", reason };
        await addStep(admin, run.id, "status", "起草を諦めました", reason);
        return { content: "記録しました。理由を短く伝えて終えてください。" };
      }
      return { content: "outcome は ready / failed のいずれかです。", is_error: true };
    }
    return { content: `この起草では使えない道具です: ${call.name}`, is_error: true };
  };

  const cache = { cache_control: { type: "ephemeral" as const } };
  const toolParams = toolParamsFor(tools, cache, false);
  requestSnapshot = requestSnapshot ?? createRunRequestSnapshot({
    model,
    systemText: promotionSystemPrompt(agentName),
    effort: "low",
    enableContextEditing: false,
    envFeatures: Deno.env.get("CLAY_RUN_FEATURES"),
  });
  const deadline = Date.now() + SLICE_MS;
  const sliceSignal = () => AbortSignal.timeout(Math.max(deadline - Date.now(), 1));

  const outcome = await runLoop(state, {
    events: makeRunEventSink(admin, run, (name) => catalogTool(name)?.input_schema),
    argumentsProblem: toolArgsGate(tools, (name) => (isCatalogTool(name) ? "full" : "missing")),
    callModel: async (messages) => {
      const { turn, raw: res, snapshot: nextSnap } = await callRunModel({
        client: modelClient,
        model,
        snapshot: requestSnapshot!,
        toolParams,
        messages,
        signal: sliceSignal(),
        lastMessageId,
        includeDiagnostics: true,
        onBaselineFallback: async (fallback, reason) => {
          requestSnapshot = fallback;
          await addStep(admin, run.id, "status", "拡張した呼び出しが断られたため、基本の呼び出しで続けます", reason);
        },
        onResponseIds: ({ messageId }) => { if (messageId) lastMessageId = messageId; },
      });
      requestSnapshot = nextSnap;
      const blocks = (res.content ?? []) as { type: string; text?: string }[];
      const words = blocks.filter((b) => b.type === "text" && b.text?.trim()).map((b) => b.text!.trim()).join("\n\n");
      if (words && blocks.some((b) => b.type === "tool_use")) await addStep(admin, run.id, "reply", words.split("\n")[0].slice(0, 200), words);
      return turn;
    },
    kindOf: promotionKindOf,
    needsApproval: () => false,
    execute: (call) => executeCall(call),
    onUsage: recordUsage,
    onSliceAbort: ({ sliceAborts, gaveUp }) => {
      void recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id, kind: "failure",
        errorClass: "timeout", payload: { phase: "slice_abort", attempt: sliceAborts, gave_up: gaveUp },
      });
    },
    afterTurn: () => saveTranscript(),
    budgetExceeded: () => spentBefore + usage.cost >= budget || usage.cost >= MAX_RUN_COST_USD,
    cancelled: async () => {
      const { data } = await admin.from("agent_runs").select("status").eq("id", run.id).maybeSingle();
      return data?.status === "cancelled";
    },
  }, { maxTurnsThisCall: MAX_TURNS_PER_SLICE, maxTotalTurns: turnBudget, deadline });

  await saveTranscript();
  switch (outcome.kind) {
    case "children":
    case "deferred":
      await failRun(admin, run, "このドライバでは子タスク待機・繰越を使えません。");
      return;
    case "finished": {
      if (finished?.kind === "rehearsal_started") {
        await addStep(admin, run.id, "reply", outcome.finish.summary, outcome.finish.message);
        await rest(finished.reason);
        return;
      }
      if (finished) {
        await addStep(admin, run.id, "reply", outcome.finish.summary, outcome.finish.message);
        await complete(finished.reason);
        return;
      }
      await rest(outcome.finish.summary);
      await addStep(admin, run.id, "reply", outcome.finish.summary, outcome.finish.message);
      return;
    }
    case "yield": {
      const token = crypto.randomUUID();
      const { data: armed } = await admin.from("agent_runs").update({ continuation_token: token, continuation_count: run.continuation_count + 1 })
        .eq("id", run.id).eq("status", "running").select("id").maybeSingle();
      if (!armed) return;
      await fetch(`${a.supabaseUrl}/functions/v1/run-agent`, {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: `Bearer ${a.jwt}` },
        body: JSON.stringify({ runId: run.id, continue: true, token }),
      }).catch(async (e) => rest("続きを開始できませんでした", errorMessage(e), "paused"));
      return;
    }
    case "approval":
      await rest("承認が要る操作は起草ではできません", "承認が要る操作は起草ではできません", "paused");
      return;
    case "limit":
      await rest("この発言への作業が上限に達しました。続けるには、もう一度話しかけてください。");
      return;
    case "budget": {
      const why = usage.cost >= MAX_RUN_COST_USD
        ? `この起草の上限（$${MAX_RUN_COST_USD}）に達しました。`
        : run.activity_space_id ? "この Space の今月の AI 予算の上限に達しました。" : "今月の AI 予算（個人）の上限に達しました。";
      await rest("予算の上限に達しました", why, "paused");
      await addStep(admin, run.id, "error", "予算の上限に達しました", why);
      return;
    }
    case "cancelled":
      await addStep(admin, run.id, "status", "停止しました");
      return;
    case "refusal":
      await rest("モデルがこの依頼を断りました", outcome.detail.slice(0, 300));
      return;
  }
}
