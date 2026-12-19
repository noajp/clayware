// Failure modes (P-29 growth loop, Stage 0 — ELE_ATHP-039).
//
// The growth loop's first mechanism: read the failure records the
// system ALREADY seals and aggregate them into per-Space failure
// modes. No new capture seams, no model calls — the records exist
// (run_events failures, agent_runs.failure_detail, integration_drafts
// failure_class, credential_uses test_failed, definition_tests fail
// verdicts); until now nothing ever read them together, so the same
// failure could recur forever without anyone — person or agent —
// seeing the pattern.
//
// Shape, after outcomeCollector.ts / verifierCalibration.ts: pure
// functions map source rows to occurrences and plan mode updates;
// a thin shell (aggregateFailureModes) does the DB round-trips for
// the automations tick. A per-surface cursor (failure_mode_cursors)
// makes the pass idempotent: a source row is counted exactly once,
// however many ticks run. State semantics: a mode is born `open`;
// a person moves it to `addressed` (Stage 2, with a regression test
// linked); any later occurrence of an addressed mode returns it to
// `regressed` — the mechanical form of "never the same failure
// twice". Birth and regression are appended to growth_events in the
// same pass.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isFailureClass } from "./definition.ts";

// ── Vocabulary ─────────────────────────────────────────────────────────

export type FailureSurface =
  | "run_event" | "failure_detail" | "draft"
  | "credential_test" | "definition_test" | "integration_test";

export type FailureModeState = "open" | "addressed" | "regressed";

/** One counted failure, normalised across surfaces. `class` always
 *  comes from the surface's fixed vocabulary (never free text);
 *  `subjectKey` is a stable identifier (integration id, definition
 *  id, draft name_key, tool name) — never prose. */
export interface FailureOccurrence {
  spaceId: string;
  surface: FailureSurface;
  class: string;
  subjectKey: string;
  sourceRef: string;
  at: string;
}

export interface FailureModeRow {
  id: string;
  activity_space_id: string;
  surface: FailureSurface;
  class: string;
  subject_key: string;
  occurrence_count: number;
  first_seen_at: string;
  last_seen_at: string;
  sample_refs: string[];
  state: FailureModeState;
  addressed_by: string | null;
  regression_test_id: string | null;
}

export const FAILURE_MODE_COLUMNS =
  "id, activity_space_id, surface, class, subject_key, occurrence_count, first_seen_at, last_seen_at, sample_refs, state, addressed_by, regression_test_id";

const SAMPLE_REF_CAP = 5;
const CODE_SHAPE = /^[a-z][a-z0-9_]*$/;

/** Pure. The natural key of a mode — one row per (Space, surface,
 *  class, subject). */
export function failureModeKey(o: {
  spaceId: string; surface: FailureSurface; class: string; subjectKey: string;
}): string {
  return `${o.spaceId}|${o.surface}|${o.class}|${o.subjectKey}`;
}

// ── Source-row mapping (pure) ──────────────────────────────────────────

export interface RunEventFailureRow {
  id: string;
  run_id: string;
  activity_space_id: string;
  kind?: string | null;
  outcome?: string | null;
  error_class: string | null;
  tool_name: string | null;
  at: string;
}

/** A run_events failure row (or non-ok tool_result row, EVO-08). The class is
 *  the event's CHECK-bound error_class vocabulary; the subject is the tool
 *  that failed, or the run itself when the failure was not a tool's. */
export function occurrenceFromRunEvent(row: RunEventFailureRow): FailureOccurrence | null {
  if (row.kind === "tool_result") {
    if (!row.outcome || row.outcome === "ok") return null;
    return {
      spaceId: row.activity_space_id,
      surface: "run_event",
      class: row.error_class ?? (row.outcome === "schema_violation" ? "schema_violation" : "tool_error"),
      subjectKey: row.tool_name ?? "tool",
      sourceRef: row.run_id,
      at: row.at,
    };
  }
  return {
    spaceId: row.activity_space_id,
    surface: "run_event",
    class: row.error_class ?? "unknown",
    subjectKey: row.tool_name ?? "run",
    sourceRef: row.run_id,
    at: row.at,
  };
}

export interface FailureDetailRow {
  id: string;
  /** Null for a personal (Space-less) run. */
  activity_space_id: string | null;
  element_id: string | null;
  failure_detail: unknown;
  finished_at: string | null;
  created_at: string;
}

/** A settled run's failure_detail (failurePolicy's seal: class /
 *  policy / layer). An unsealed or misshapen detail maps to nothing —
 *  the aggregation counts sealed records, not guesses. */
export function occurrenceFromFailureDetail(row: FailureDetailRow): FailureOccurrence | null {
  // failure_modes is per-Space. A personal run has no Space to file
  // under, and letting its null into the modes read made PostgREST
  // refuse the whole pass (invalid uuid "null") — the cursor never
  // advanced, so the every-minute tick failed the same way forever.
  if (!row.activity_space_id) return null;
  const d = row.failure_detail;
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const cls = (d as { class?: unknown }).class;
  if (!isFailureClass(cls)) return null;
  return {
    spaceId: row.activity_space_id,
    surface: "failure_detail",
    class: cls,
    subjectKey: row.element_id ?? "run",
    sourceRef: row.id,
    at: row.finished_at ?? row.created_at,
  };
}

export interface DraftFailureRow {
  id: string;
  activity_space_id: string;
  name_key: string;
  failure_class: string | null;
  updated_at: string;
}

/** A terminally closed draft (failed / rerouted / superseded). The
 *  class is whatever the close sealed — the test-round vocabulary or
 *  the close vocabulary; anything not code-shaped is bucketed as
 *  `unclassified` rather than trusted as a class of its own. */
export function occurrenceFromDraft(row: DraftFailureRow): FailureOccurrence | null {
  if (!row.failure_class) return null;
  return {
    spaceId: row.activity_space_id,
    surface: "draft",
    class: CODE_SHAPE.test(row.failure_class) ? row.failure_class : "unclassified",
    subjectKey: row.name_key,
    sourceRef: row.id,
    at: row.updated_at,
  };
}

export interface CredentialTestRow {
  id: string;
  activity_space_id: string;
  integration_id: string | null;
  site_credential_id: string | null;
  run_id: string | null;
  detail: string | null;
  created_at: string;
}

/** A credential_uses test_failed row. The audit writer seals a fixed
 *  code in detail ('auth_failed'); anything else counts under the
 *  surface's own name rather than as invented vocabulary. */
export function occurrenceFromCredentialTest(row: CredentialTestRow): FailureOccurrence {
  return {
    spaceId: row.activity_space_id,
    surface: "credential_test",
    class: row.detail && CODE_SHAPE.test(row.detail) ? row.detail : "test_failed",
    subjectKey: row.integration_id ?? row.site_credential_id ?? "once",
    sourceRef: row.run_id ?? row.id,
    at: row.created_at,
  };
}

export interface DefinitionTestRow {
  id: string;
  definition_id: string;
  activity_space_id: string;
  last_result: unknown;
  last_run_id: string | null;
  last_run_at: string | null;
}

/** A definition test whose latest settled verdict failed. A pass —
 *  or a test never run — maps to nothing. */
export function occurrenceFromDefinitionTest(row: DefinitionTestRow): FailureOccurrence | null {
  const r = row.last_result;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const rec = r as { outcome?: unknown; classification?: unknown };
  if (rec.outcome !== "fail" || !row.last_run_at) return null;
  return {
    spaceId: row.activity_space_id,
    surface: "definition_test",
    class: typeof rec.classification === "string" && CODE_SHAPE.test(rec.classification)
      ? rec.classification
      : "fail",
    subjectKey: row.definition_id,
    sourceRef: row.last_run_id ?? row.id,
    at: row.last_run_at,
  };
}

// ── The state machine (pure) ───────────────────────────────────────────

export interface ModePlan {
  spaceId: string;
  surface: FailureSurface;
  class: string;
  subjectKey: string;
  occurrenceCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleRefs: string[];
  state: FailureModeState;
  /** Growth-ledger kinds this application appends, in order. */
  events: ("failure_mode_opened" | "failure_mode_regressed")[];
  newOccurrences: number;
}

/**
 * Pure. Apply a batch of occurrences (one mode's, any order) to the
 * mode's current row — or to nothing, when the mode is new. The
 * transitions are the whole semantics:
 *   (none)     + occurrence → open,      ledger: failure_mode_opened
 *   addressed  + occurrence → regressed, ledger: failure_mode_regressed
 *   open / regressed + occurrence → state unchanged, no ledger entry
 * Sample refs keep the newest SAMPLE_REF_CAP source ids.
 */
export function applyOccurrences(
  existing: FailureModeRow | null,
  occurrences: readonly FailureOccurrence[],
): ModePlan | null {
  if (occurrences.length === 0) return null;
  const sorted = [...occurrences].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const first = sorted[0];
  const refs = [
    ...(existing?.sample_refs ?? []),
    ...sorted.map((o) => o.sourceRef),
  ].slice(-SAMPLE_REF_CAP);
  const events: ModePlan["events"] = [];
  let state: FailureModeState = existing?.state ?? "open";
  if (!existing) events.push("failure_mode_opened");
  else if (existing.state === "addressed") {
    state = "regressed";
    events.push("failure_mode_regressed");
  }
  return {
    spaceId: first.spaceId,
    surface: first.surface,
    class: first.class,
    subjectKey: first.subjectKey,
    occurrenceCount: (existing?.occurrence_count ?? 0) + sorted.length,
    firstSeenAt: existing && existing.first_seen_at < first.at ? existing.first_seen_at : first.at,
    lastSeenAt: existing && existing.last_seen_at > sorted[sorted.length - 1].at
      ? existing.last_seen_at
      : sorted[sorted.length - 1].at,
    sampleRefs: refs,
    state,
    events,
    newOccurrences: sorted.length,
  };
}

// ── Cursor (pure) ──────────────────────────────────────────────────────

export interface SurfaceCursor { lastAt: string; lastId: string }

export const EPOCH_CURSOR: SurfaceCursor = { lastAt: "1970-01-01T00:00:00.000Z", lastId: "" };

/** Pure. Whether a source row sits strictly after the cursor — the
 *  (at, id) watermark that makes the pass count each row once. */
export function isAfterCursor(at: string, id: string, cursor: SurfaceCursor): boolean {
  return at > cursor.lastAt || (at === cursor.lastAt && id > cursor.lastId);
}

// ── The pass (thin DB shell) ───────────────────────────────────────────

export interface FailureAggregationResult {
  occurrences: number;
  modesTouched: number;
  opened: number;
  regressed: number;
}

const SURFACE_FETCH_LIMIT = 1000;

interface SurfaceSource {
  surface: FailureSurface;
  timeOf: (row: never) => string;
  fetch: (admin: SupabaseClient, cursor: SurfaceCursor) => Promise<Record<string, unknown>[]>;
  map: (row: never) => FailureOccurrence | null;
}

async function readRows(
  label: string,
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<Record<string, unknown>[]> {
  const { data, error } = await query;
  if (error) throw new Error(`failureModes: ${label} read failed: ${error.message}`);
  return (data ?? []) as Record<string, unknown>[];
}

// The gte pre-filter keeps each scan bounded; isAfterCursor does the
// exact (at, id) comparison in code, where it is testable.
const SOURCES: SurfaceSource[] = [
  {
    surface: "run_event",
    timeOf: (r: RunEventFailureRow) => r.at,
    fetch: (admin, cursor) => readRows("run_events", admin.from("run_events")
      .select("id, run_id, activity_space_id, kind, outcome, error_class, tool_name, at")
      .or("kind.eq.failure,and(kind.eq.tool_result,outcome.neq.ok)")
      .gte("at", cursor.lastAt)
      .order("at", { ascending: true }).order("id", { ascending: true })
      .limit(SURFACE_FETCH_LIMIT)),
    map: (r: RunEventFailureRow) => occurrenceFromRunEvent(r),
  },
  {
    surface: "failure_detail",
    timeOf: (r: FailureDetailRow) => r.finished_at ?? r.created_at,
    fetch: (admin, cursor) => readRows("agent_runs", admin.from("agent_runs")
      .select("id, activity_space_id, element_id, failure_detail, finished_at, created_at")
      .not("failure_detail", "is", null)
      .gte("finished_at", cursor.lastAt)
      .order("finished_at", { ascending: true }).order("id", { ascending: true })
      .limit(SURFACE_FETCH_LIMIT)),
    map: (r: FailureDetailRow) => occurrenceFromFailureDetail(r),
  },
  {
    surface: "draft",
    timeOf: (r: DraftFailureRow) => r.updated_at,
    fetch: (admin, cursor) => readRows("integration_drafts", admin.from("integration_drafts")
      .select("id, activity_space_id, name_key, failure_class, updated_at")
      .in("status", ["failed", "rerouted", "superseded"])
      .not("failure_class", "is", null)
      .gte("updated_at", cursor.lastAt)
      .order("updated_at", { ascending: true }).order("id", { ascending: true })
      .limit(SURFACE_FETCH_LIMIT)),
    map: (r: DraftFailureRow) => occurrenceFromDraft(r),
  },
  {
    surface: "credential_test",
    timeOf: (r: CredentialTestRow) => r.created_at,
    fetch: (admin, cursor) => readRows("credential_uses", admin.from("credential_uses")
      .select("id, activity_space_id, integration_id, site_credential_id, run_id, detail, created_at")
      .eq("event", "test_failed")
      .gte("created_at", cursor.lastAt)
      .order("created_at", { ascending: true }).order("id", { ascending: true })
      .limit(SURFACE_FETCH_LIMIT)),
    map: (r: CredentialTestRow) => occurrenceFromCredentialTest(r),
  },
  {
    surface: "definition_test",
    timeOf: (r: DefinitionTestRow) => r.last_run_at ?? "",
    fetch: (admin, cursor) => readRows("definition_tests", admin.from("definition_tests")
      .select("id, definition_id, activity_space_id, last_result, last_run_id, last_run_at")
      .not("last_result", "is", null)
      .not("last_run_at", "is", null)
      .gte("last_run_at", cursor.lastAt)
      .order("last_run_at", { ascending: true }).order("id", { ascending: true })
      .limit(SURFACE_FETCH_LIMIT)),
    map: (r: DefinitionTestRow) => occurrenceFromDefinitionTest(r),
  },
];

async function loadCursor(admin: SupabaseClient, surface: FailureSurface): Promise<SurfaceCursor> {
  const { data, error } = await admin.from("failure_mode_cursors")
    .select("last_at, last_id").eq("surface", surface).maybeSingle();
  if (error) throw new Error(`failureModes: cursor read failed: ${error.message}`);
  if (!data) return EPOCH_CURSOR;
  const row = data as { last_at: string; last_id: string };
  return { lastAt: row.last_at, lastId: row.last_id };
}

/**
 * One aggregation pass, over every surface or only those named. Idempotent: the cursor
 * advances over every fetched row (mapped or not), so a second pass
 * over the same world counts nothing twice. Throws on DB failure —
 * the tick wraps sections in try/catch, like every other pass.
 */
export async function aggregateFailureModes(
  admin: SupabaseClient,
  now: Date,
  surfaces?: readonly FailureSurface[],
): Promise<FailureAggregationResult> {
  const result: FailureAggregationResult = { occurrences: 0, modesTouched: 0, opened: 0, regressed: 0 };
  for (const source of SOURCES) {
    if (surfaces && !surfaces.includes(source.surface)) continue;
    const cursor = await loadCursor(admin, source.surface);
    const rows = await source.fetch(admin, cursor);
    const fresh = rows.filter((r) => isAfterCursor(
      source.timeOf(r as never), String((r as { id: unknown }).id), cursor));
    if (fresh.length === 0) continue;

    const occurrences: FailureOccurrence[] = [];
    for (const row of fresh) {
      const occ = source.map(row as never);
      if (occ) occurrences.push(occ);
    }

    if (occurrences.length > 0) {
      const groups = new Map<string, FailureOccurrence[]>();
      for (const occ of occurrences) {
        const key = failureModeKey(occ);
        groups.set(key, [...(groups.get(key) ?? []), occ]);
      }
      const spaceIds = [...new Set(occurrences.map((o) => o.spaceId))];
      const { data: modeRows, error: modeError } = await admin.from("failure_modes")
        .select(FAILURE_MODE_COLUMNS).in("activity_space_id", spaceIds).eq("surface", source.surface);
      if (modeError) throw new Error(`failureModes: modes read failed: ${modeError.message}`);
      const existingByKey = new Map<string, FailureModeRow>();
      for (const m of (modeRows ?? []) as unknown as FailureModeRow[]) {
        existingByKey.set(failureModeKey({
          spaceId: m.activity_space_id, surface: m.surface, class: m.class, subjectKey: m.subject_key,
        }), m);
      }

      for (const [key, group] of groups) {
        const plan = applyOccurrences(existingByKey.get(key) ?? null, group);
        if (!plan) continue;
        const { data: upserted, error: upsertError } = await admin.from("failure_modes")
          .upsert({
            activity_space_id: plan.spaceId,
            surface: plan.surface,
            class: plan.class,
            subject_key: plan.subjectKey,
            occurrence_count: plan.occurrenceCount,
            first_seen_at: plan.firstSeenAt,
            last_seen_at: plan.lastSeenAt,
            sample_refs: plan.sampleRefs,
            state: plan.state,
            updated_at: now.toISOString(),
          }, { onConflict: "activity_space_id,surface,class,subject_key" })
          .select("id").single();
        if (upsertError) throw new Error(`failureModes: mode upsert failed: ${upsertError.message}`);
        const modeId = (upserted as { id: string }).id;
        result.modesTouched += 1;
        result.occurrences += plan.newOccurrences;
        for (const kind of plan.events) {
          const { error: eventError } = await admin.from("growth_events").insert({
            activity_space_id: plan.spaceId,
            kind,
            subject_type: "failure_mode",
            subject_id: modeId,
            source_ref: group[0].sourceRef,
            detail: {
              surface: plan.surface, class: plan.class, subject_key: plan.subjectKey,
              occurrences: plan.newOccurrences, occurrence_count: plan.occurrenceCount,
            },
          });
          if (eventError) throw new Error(`failureModes: growth event insert failed: ${eventError.message}`);
          if (kind === "failure_mode_opened") result.opened += 1;
          else result.regressed += 1;
        }
      }
    }

    const lastRow = fresh[fresh.length - 1];
    const { error: cursorError } = await admin.from("failure_mode_cursors")
      .upsert({
        surface: source.surface,
        last_at: source.timeOf(lastRow as never),
        last_id: String((lastRow as { id: unknown }).id),
      }, { onConflict: "surface" });
    if (cursorError) throw new Error(`failureModes: cursor advance failed: ${cursorError.message}`);
  }
  return result;
}
