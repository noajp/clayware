// run-agent/index.ts から逐語で切り出した共通配管（Stage 3）。
// 振る舞いは移行前と同一。index.ts はここから再輸出し、既存の import 元は無変更。

import { type ActiveConstraintFact, constraintOfferCandidate, constraintOfferText } from "../../_shared/constraintDrafts.ts";
import {
  type DefinitionCandidate,
  type DefinitionScope,
  resolveDefinition,
  resolveDefinitionWithScope,
} from "../../_shared/definitionResolution.ts";
export { type DefinitionScope, resolveDefinitionWithScope };
import { harnessIndexLines } from "../../_shared/harnessTools.ts";
import { loadMemoryContext } from "../../_shared/memoryDb.ts";
import { type ProposedReading, parseProposedReadings, readingsDecision } from "../../_shared/readingsGate.ts";
import { parseRunVerdict } from "../../_shared/runVerdict.ts";
import { runStrategyTool } from "../../_shared/strategyTools.ts";
import { delegationOf } from "../advance.ts";
import { addStep } from "./runLifecycle.ts";
import { type TaskContext } from "../context.ts";
import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { type BoundMeasureInfo, type Run } from "../index.ts";

/**
 * Lands a run's pending proposals on their measures, through the given
 * person's client — RLS decides, and the readings trigger records each
 * with source 'agent' and that person as its recorder. Only proposals
 * still waiting to land are attempted (at finish, the ones the gate just
 * validated; at acceptance, the ones held for it). A failure marks the
 * proposal write-failed and steps the run; it never fails the run, never
 * blocks a close, and never falls back to the service role — bypassing
 * RLS to land a Portfolio's success number is precisely what the gate
 * exists to prevent.
 */
export async function applyReadings(admin: SupabaseClient, runId: string, proposals: ProposedReading[], db: SupabaseClient, by: string): Promise<ProposedReading[]> {
  const now = new Date().toISOString();
  const out: ProposedReading[] = [];
  for (const p of proposals) {
    if (p.applied || (p.heldReason !== null && p.heldReason !== "awaiting-acceptance")) { out.push(p); continue; }
    const { data, error } = await db.from("intents")
      .update({ actual_value: p.value, measured_at: now })
      .eq("id", p.measureId).eq("kind", "measure")
      .setHeader("x-alcon-reading-source", "agent")
      .select("id");
    if (error || !data?.length) {
      const { data: m } = await admin.from("intents").select("title").eq("id", p.measureId).maybeSingle();
      await addStep(admin, runId, "status", `成功条件「${(m as { title?: string } | null)?.title ?? p.measureId}」の報告を記録できませんでした`, error?.message ?? null);
      out.push({ ...p, heldReason: "write-failed" });
      continue;
    }
    out.push({ ...p, applied: true, appliedAt: now, appliedBy: by, heldReason: null });
  }
  return out;
}

/**
 * A person accepted an Element's work by closing it done: the readings its
 * latest finished run held for that acceptance land now, through the
 * closer's client — the same act that accepts the work accepts its
 * numbers. Only the latest finished run's proposals can land: a re-run
 * supersedes an older run's, which stay held forever. The verdict is
 * re-read from the run's row — it cannot have changed since it was sealed.
 */
export async function applyHeldReadings(a: { admin: SupabaseClient; userDb: SupabaseClient; user: { id: string } }, elementId: string): Promise<void> {
  const { admin, userDb, user } = a;
  const { data: runs } = await admin.from("agent_runs")
    .select("id, verdict, proposed_readings")
    .eq("element_id", elementId).not("finished_at", "is", null)
    .order("finished_at", { ascending: false }).limit(1);
  const latest = (runs ?? [])[0] as { id: string; verdict: unknown; proposed_readings: unknown } | undefined;
  if (!latest) return;
  const proposals = parseProposedReadings(latest.proposed_readings);
  if (!proposals?.some((p) => !p.applied && p.heldReason === "awaiting-acceptance")) return;
  const decision = readingsDecision({
    verdict: parseRunVerdict(latest.verdict), delegation: await elementDelegation(userDb, elementId), elementClosed: true,
  });
  if (decision !== "apply") return;
  const next = await applyReadings(admin, latest.id, proposals, userDb, user.id);
  await admin.from("agent_runs").update({ proposed_readings: next }).eq("id", latest.id);
}

/** The active constraints on one target (B6's landing reads): the
 *  truth table, read through the caller's client — member RLS is the
 *  field of view, and a read failure (or a database without the
 *  table yet) yields none rather than failing work about to start. */
export async function loadActiveConstraints(
  db: SupabaseClient, scope: "definition" | "strategy", targetId: string,
): Promise<ActiveConstraintFact[]> {
  try {
    const column = scope === "definition" ? "target_definition_id" : "target_strategy_id";
    const { data, error } = await db.from("planning_constraints")
      .select("id, draft_id, constraint_text, signature, derived_from, activated_at")
      .eq("status", "active").eq(column, targetId)
      .order("activated_at", { ascending: true });
    if (error) return [];
    return ((data ?? []) as { id: string; draft_id: string; constraint_text: string; signature: string; derived_from: string; activated_at: string }[])
      .map((r) => ({
        id: r.id, draftId: r.draft_id, text: r.constraint_text, signature: r.signature,
        derivedFrom: r.derived_from as ActiveConstraintFact["derivedFrom"], activatedAt: r.activated_at,
      }));
  } catch { return []; }
}

/**
 * B6's conversational offer, once per draft (the promotion pattern):
 * the Space's oldest awaiting-review, never-offered draft is claimed
 * by stamping offered_at first — the update wins or the offer is
 * not made — so two conversations cannot both raise the same draft.
 * Returns the offer text for the opening, or null.
 */
export async function constraintOfferForConversation(
  userDb: SupabaseClient, admin: SupabaseClient, spaceId: string,
): Promise<string | null> {
  const { data } = await userDb.from("constraint_drafts")
    .select("id, constraint_text, target_definition_id, target_strategy_id, offered_at, created_at")
    .eq("activity_space_id", spaceId).eq("status", "awaiting_review").is("offered_at", null)
    .order("created_at", { ascending: true }).limit(5);
  const rows = (data ?? []) as { id: string; constraint_text: string | null; target_definition_id: string | null; target_strategy_id: string | null; offered_at: string | null; created_at: string }[];
  if (!rows.length) return null;
  const nameOf = new Map<string, string>();
  const defIds = [...new Set(rows.map((r) => r.target_definition_id).filter((x): x is string => !!x))];
  const stratIds = [...new Set(rows.map((r) => r.target_strategy_id).filter((x): x is string => !!x))];
  if (defIds.length) {
    const { data: defs } = await userDb.from("definitions").select("id, name").in("id", defIds);
    for (const d of (defs ?? []) as { id: string; name: string }[]) nameOf.set(d.id, d.name);
  }
  if (stratIds.length) {
    const { data: strats } = await userDb.from("strategies").select("id, name").in("id", stratIds);
    for (const s of (strats ?? []) as { id: string; name: string }[]) nameOf.set(s.id, s.name);
  }
  const candidate = constraintOfferCandidate(rows.map((r) => ({
    id: r.id,
    text: r.constraint_text ?? "",
    targetName: (r.target_definition_id ? nameOf.get(r.target_definition_id) : r.target_strategy_id ? nameOf.get(r.target_strategy_id) : undefined) ?? "対象",
    offeredAt: r.offered_at,
  })));
  if (!candidate) return null;
  const { data: stamped } = await admin.from("constraint_drafts")
    .update({ offered_at: new Date().toISOString() })
    .eq("id", candidate.id).is("offered_at", null).select("id").maybeSingle();
  if (!stamped) return null;
  return constraintOfferText(candidate);
}

/** The definition an Element follows: its own, else the first enabled of its
 *  Portfolios', else the Space's default (as direction, like strategy).
 *  A disabled definition is skipped as if its slot were empty. */
export async function loadDefinition(userDb: SupabaseClient, elementId: string): Promise<{ definition: { id: string; name: string; body: string; scope: DefinitionScope } | null; skippedDisabled: string[] }> {
  const { data: el } = await userDb.from("elements").select("definition_id, object_id").eq("id", elementId).maybeSingle();
  const ownId = (el as { definition_id?: string | null } | null)?.definition_id ?? null;
  const portfolioDefIds: string[] = [];
  let spaceDefaultId: string | null = null;
  if (el?.object_id) {
    const [{ data: links }, { data: obj }] = await Promise.all([
      userDb.from("strategy_objects").select("strategy_id").eq("object_id", el.object_id),
      userDb.from("objects").select("activity_space_id").eq("id", el.object_id).maybeSingle(),
    ]);
    const ids = ((links ?? []) as { strategy_id: string }[]).map((l) => l.strategy_id);
    if (ids.length) {
      const { data: s } = await userDb.from("strategies").select("definition_id").in("id", ids).not("definition_id", "is", null);
      for (const r of (s ?? []) as { definition_id: string }[]) {
        if (r.definition_id && !portfolioDefIds.includes(r.definition_id)) portfolioDefIds.push(r.definition_id);
      }
    }
    const spaceId = (obj as { activity_space_id?: string | null } | null)?.activity_space_id ?? null;
    if (spaceId) {
      const { data: sp } = await userDb.from("activity_spaces").select("default_definition_id").eq("id", spaceId).maybeSingle();
      spaceDefaultId = (sp as { default_definition_id?: string | null } | null)?.default_definition_id ?? null;
    }
  }
  const allIds = [...new Set([ownId, ...portfolioDefIds, spaceDefaultId].filter((x): x is string => !!x))];
  const byId = new Map<string, DefinitionCandidate>();
  if (allIds.length) {
    const { data: rows } = await userDb.from("definitions").select("id, name, enabled").in("id", allIds);
    for (const r of (rows ?? []) as DefinitionCandidate[]) byId.set(r.id, r);
  }
  const resolved = resolveDefinitionWithScope({ ownId, portfolioIds: portfolioDefIds, spaceDefaultId, byId });
  if (!resolved.id || !resolved.scope) return { definition: null, skippedDisabled: resolved.skippedDisabled };
  const { data: d } = await userDb.from("definitions").select("name, body").eq("id", resolved.id).maybeSingle();
  if (!d) return { definition: null, skippedDisabled: resolved.skippedDisabled };
  return { definition: { id: resolved.id, ...(d as { name: string; body: string }), scope: resolved.scope }, skippedDisabled: resolved.skippedDisabled };
}

/** Loads enabled harnesses in a Space for an unbound Element run's opening index. */
export async function loadSpaceHarnessIndex(userDb: SupabaseClient, spaceId: string | null | undefined): Promise<string> {
  if (!spaceId) return "";
  const [{ data: defs }, { data: sp }] = await Promise.all([
    userDb.from("definitions").select("id, name, body").eq("activity_space_id", spaceId).eq("enabled", true).order("name").limit(60),
    userDb.from("activity_spaces").select("default_definition_id").eq("id", spaceId).maybeSingle(),
  ]);
  const defaultId = (sp as { default_definition_id?: string | null } | null)?.default_definition_id ?? null;
  return harnessIndexLines((defs ?? []) as { id: string; name: string; body?: string | null }[], defaultId);
}

/** The measures a run on this Element may report readings for: those of
 *  the Portfolios linked to its Object — the same set the verifier judges
 *  the finish against. */
export async function loadBoundMeasures(userDb: SupabaseClient, elementId: string): Promise<BoundMeasureInfo[]> {
  const { data: el } = await userDb.from("elements").select("object_id").eq("id", elementId).maybeSingle();
  if (!el?.object_id) return [];
  const { data: links } = await userDb.from("strategy_objects").select("strategy_id").eq("object_id", el.object_id);
  const ids = [...new Set(((links ?? []) as { strategy_id: string }[]).map((l) => l.strategy_id))];
  if (!ids.length) return [];
  const [{ data: measures }, { data: strategies }] = await Promise.all([
    userDb.from("intents").select("id, title, unit, direction, target_value, actual_value, strategy_id").in("strategy_id", ids).eq("kind", "measure").is("superseded_by_intent_id", null),
    userDb.from("strategies").select("id, name").in("id", ids),
  ]);
  const nameOf = new Map(((strategies ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]));
  return ((measures ?? []) as { id: string; title: string; unit: string | null; direction: string | null; target_value: number | null; actual_value: number | null; strategy_id: string }[])
    .map((m) => ({
      id: m.id, title: m.title, strategyId: m.strategy_id, strategyName: nameOf.get(m.strategy_id) ?? "",
      unit: m.unit, direction: m.direction, targetValue: m.target_value, actualValue: m.actual_value,
    }));
}

/** The delegation of the Portfolios an Element's Object serves. */
export async function elementDelegation(userDb: SupabaseClient, elementId: string): Promise<"manual" | "auto"> {
  const { data: el } = await userDb.from("elements").select("object_id").eq("id", elementId).maybeSingle();
  if (!el?.object_id) return "manual";
  const { data: links } = await userDb.from("strategy_objects").select("strategy_id").eq("object_id", el.object_id);
  const ids = ((links ?? []) as { strategy_id: string }[]).map((l) => l.strategy_id);
  if (ids.length === 0) return "manual";
  const { data: strategies } = await userDb.from("strategies").select("delegation").in("id", ids);
  return delegationOf((strategies ?? []) as { delegation: string | null }[]);
}

/** What the Elements this one waits on left behind: their latest report, their
 *  outputs and what people said on them — the hand-off from the earlier step.
 *  Read with the starter's JWT; capped so a long chain cannot flood the prompt. */
export async function loadUpstream(userDb: SupabaseClient, ids: string[]): Promise<TaskContext["upstream"]> {
  if (ids.length === 0) return [];
  const [els, runs, arts, comments] = await Promise.all([
    userDb.from("elements").select("id, display_id, title, status").in("id", ids),
    userDb.from("agent_runs").select("element_id, result, created_at").in("element_id", ids).not("result", "is", null).order("created_at", { ascending: false }),
    userDb.from("agent_artifacts").select("element_id, title, content, updated_at").in("element_id", ids).order("updated_at", { ascending: false }),
    userDb.from("element_comments").select("element_id, author_name, author_kind, content, created_at").in("element_id", ids).eq("author_kind", "human").order("created_at", { ascending: false }).limit(30),
  ]);
  let room = 24_000;
  const take = (text: string, max: number) => {
    const t = text.slice(0, Math.min(max, Math.max(0, room)));
    room -= t.length;
    return t.length < text.length ? `${t}…（以下略）` : t;
  };
  return ((els.data ?? []) as { id: string; display_id: string | null; title: string; status: string | null }[]).map((e) => {
    const report = ((runs.data ?? []) as { element_id: string; result: unknown }[]).find((r) => r.element_id === e.id)?.result;
    const reportText = typeof report === "string" ? report : report ? JSON.stringify(report) : "";
    return {
      display_id: e.display_id, title: e.title, status: e.status,
      report: reportText ? take(reportText, 3_000) : null,
      artifacts: ((arts.data ?? []) as { element_id: string; title: string; content: string | null }[])
        .filter((a) => a.element_id === e.id).slice(0, 2)
        .map((a) => ({ title: a.title, content: take(a.content ?? "", 8_000) })),
      comments: ((comments.data ?? []) as { element_id: string; author_name: string | null; content: string | null }[])
        .filter((c) => c.element_id === e.id).slice(0, 3).reverse()
        .map((c) => ({ author: c.author_name ?? "不明", content: take(c.content ?? "", 1_200) })),
    };
  });
}

export async function loadContext(userDb: SupabaseClient, run: Run, integrations: TaskContext["integrations"], tables: string[] | null, boundMeasures: readonly BoundMeasureInfo[] = []): Promise<TaskContext> {
  const { data: el } = await userDb.from("elements")
    .select("id, display_id, title, description, status, priority, due_date, labels, object_id").eq("id", run.element_id).single();
  if (!el) throw new Error("対象の Element が見つかりません。");
  const [subs, comments, runs, artifacts, obj, links, edges] = await Promise.all([
    userDb.from("elements").select("id, title, status").eq("parent_id", run.element_id).order("order_index").order("seq_number"),
    userDb.from("element_comments").select("author_name, author_kind, content, created_at").eq("element_id", run.element_id).order("created_at", { ascending: false }).limit(15),
    userDb.from("agent_runs").select("created_at, status, summary").eq("element_id", run.element_id).neq("id", run.id).order("created_at", { ascending: false }).limit(3),
    userDb.from("agent_artifacts").select("title").eq("element_id", run.element_id).order("created_at"),
    el?.object_id ? userDb.from("objects").select("name").eq("id", el.object_id).maybeSingle() : Promise.resolve({ data: null }),
    el?.object_id ? userDb.from("strategy_objects").select("strategy_id").eq("object_id", el.object_id) : Promise.resolve({ data: [] }),
    userDb.from("element_edges").select("from_element").eq("to_element", run.element_id).eq("edge_type", "depends_on").limit(6),
  ]);
  const upstream = await loadUpstream(userDb, ((edges.data ?? []) as { from_element: string }[]).map((e) => e.from_element));
  const initiatives: TaskContext["initiatives"] = [];
  for (const l of ((links.data ?? []) as { strategy_id: string }[]).slice(0, 3)) {
    const r = await runStrategyTool(userDb, "getInitiative", { id: l.strategy_id });
    if (r.ok) {
      const d = r.data as { name: string; description: string | null; intents: { kind: string | null; title: string; status: string | null }[] };
      initiatives.push({ name: d.name, description: d.description, intents: (d.intents ?? []).slice(0, 12) });
    }
  }
  const ctx: TaskContext = {
    mode: run.mode === "reply" ? "reply" : "execute",
    prompt: run.prompt,
    element: {
      id: el.id, display_id: el.display_id, title: el.title, description: el.description, status: el.status,
      priority: el.priority, due_date: el.due_date, labels: Array.isArray(el.labels) ? el.labels : [],
    },
    objectName: (obj.data as { name?: string } | null)?.name ?? null,
    subElements: (subs.data ?? []).map((s: { id: string; title: string; status: string | null }) => ({ id: s.id, title: s.title, done: s.status === "done" })),
    initiatives,
    measures: boundMeasures.map((m) => ({ id: m.id, title: m.title, strategyName: m.strategyName, unit: m.unit, target: m.targetValue, current: m.actualValue })),
    comments: ((comments.data ?? []) as { author_name: string | null; author_kind: string; content: string; created_at: string }[]).reverse()
      .map((c) => ({ author: c.author_name ?? "不明", kind: c.author_kind, content: c.content ?? "", at: c.created_at.slice(0, 16).replace("T", " ") })),
    previousRuns: ((runs.data ?? []) as { created_at: string; status: string; summary: string | null }[])
      .map((r) => ({ at: r.created_at.slice(0, 16).replace("T", " "), status: r.status, summary: r.summary })),
    artifacts: ((artifacts.data ?? []) as { title: string }[]).map((x) => x.title),
    upstream,
    integrations,
    tables,
    today: new Date().toISOString().slice(0, 10),
  };
  // Memory (PR3): what past work taught, relevant to this Element. Read
  // through the person's client (RLS is the scope) and funnelled
  // through loadMemoryContext, so retrieval can be switched off at
  // this one call site without touching capture. A failure here is a
  // run without memories, never a failed run.
  const mem = await loadMemoryContext(userDb, {
    query: [el.title, el.description ?? ""].join(" "),
    spaceId: run.activity_space_id, elementId: run.element_id, includePersonal: false,
  }).catch(() => null);
  if (mem) { ctx.memories = mem.text; ctx.memoryUsedIds = mem.usedIds; }
  return ctx;
}
