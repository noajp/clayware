// The mechanical action log (P-22): what a run did, recorded by code —
// never by the model. One writer for every entry: the run drivers'
// dispatch seam and lifecycle points, the catalog executor, and the
// MCP measurement path all append through here, so the record's shape
// cannot drift by entry.
//
// What an event may carry is fixed by the design: machine-derived
// fields only. Argument records are summaries (key names, types,
// lengths, hashes — summarizeArgs below), never values; a secret-shaped
// key loses even its length. Free text appears nowhere except the
// failure event's error_class, a fixed vocabulary. Model prose (step
// titles, finish summaries, error message bodies) is display material
// for agent_run_steps, and is never copied here.
//
// Writing is best-effort by contract: a failed append is counted and
// logged to the console, never thrown — the work a run exists for does
// not stop because its log could not be written. The degraded state is
// visible mechanically instead: countEventWriteFailures() for the
// tick's health check, and the heartbeat signal kind
// `log_write_degraded`.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { scrubText } from "./memoryScrub.ts";
import type { LoopEventSink, ToolCall } from "./agentLoop.ts";

export const RUN_EVENT_KINDS = [
  "run_started", "run_finished", "tool_call", "tool_result", "step_transition",
  "usage", "verdict_sealed", "failure", "approval_stop",
  "measurement_opened", "measurement_closed",
] as const;
export type RunEventKind = (typeof RUN_EVENT_KINDS)[number];

/** The fixed vocabulary a failure may be classed as — never raw text. */
export const ERROR_CLASSES = [
  "balance", "key", "rate_limit", "overloaded", "provider",
  "schema_violation", "denied_by_policy", "tool_error", "timeout", "unknown",
] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];

/** The marker every schema-violation refusal begins with: the dispatch
 *  seam classifies a call's outcome by it, the way the loop's result
 *  text is the only thing that crosses back from the executor. */
export const SCHEMA_VIOLATION_PREFIX = "引数の形式が正しくありません";

/**
 * Pure. Class a failure from whatever text a layer produced, into the
 * fixed vocabulary. Order matters: the specific money/key/rate shapes
 * first, the generic provider shapes next, and anything unrecognised
 * is `unknown` — a class is a filing, not a diagnosis.
 */
export function errorClassOf(text: string | null | undefined): ErrorClass {
  const t = (text ?? "").toLowerCase();
  if (!t) return "unknown";
  if (t.includes(SCHEMA_VIOLATION_PREFIX) || t.includes("schema_violation")) return "schema_violation";
  if (/credit balance|残高|billing|insufficient funds|payment required|\b402\b/.test(t)) return "balance";
  if (/api key|apiキー|unauthorized|\b401\b|\b403\b|invalid.*key|認証.*(失敗|エラー)/.test(t)) return "key";
  if (/rate.?limit|too many requests|\b429\b|レート/.test(t)) return "rate_limit";
  if (/overloaded|\b529\b|capacity/.test(t)) return "overloaded";
  // "Request was aborted." is the SDK's word for a call its signal cut
  // off — the slice deadline's (agentLoop.isSliceAbort): a timeout.
  if (/timeout|timed out|deadline|aborted|時間切れ|タイムアウト/.test(t)) return "timeout";
  if (/denied|拒否|not available to this connection|read-only/.test(t)) return "denied_by_policy";
  if (/\b5\d\d\b|provider|overloaded_error|api_error|connection error|fetch failed/.test(t)) return "provider";
  return "unknown";
}

// ── Argument summaries ────────────────────────────────────────────────
//
// The one shape an argument record may take, shared by run_events, the
// chat's step detail and the measurement path, so a secret dropped in
// one place is dropped in all of them (HG-7). A value becomes its type,
// its length, and — for strings of 16+ chars only — the head of its
// sha-256. Short values get no hash: a hash of a short value is a
// dictionary waiting to be walked. A key whose name is secret-shaped
// (or whose schema property says so) is `{t:"redacted"}`: no length,
// no hash, no children — the fact a value existed is all that stands.

export type ArgSummary =
  | { t: "string"; len: number; hash?: string }
  | { t: "number" | "boolean" | "null" | "undefined" }
  | { t: "array"; len: number; items?: ArgSummary }
  | { t: "object"; keys: Record<string, ArgSummary> }
  | { t: "redacted" };

const SECRET_KEY = /(secret|token|password|passwd|api[-_]?key|apikey|authorization|credential|private[-_]?key|cookie|session[-_]?id)/i;

/** Pure. Whether a key's name alone marks its value as a secret. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

async function sha256Head(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

type SchemaProps = Record<string, { type?: string; format?: string }> | undefined;

function schemaPropsOf(schema: unknown): SchemaProps {
  if (!schema || typeof schema !== "object") return undefined;
  const props = (schema as { properties?: unknown }).properties;
  return props && typeof props === "object" ? (props as SchemaProps) : undefined;
}

function schemaMarksSecret(prop: { type?: string; format?: string } | undefined): boolean {
  return prop?.format === "password";
}

// Depth is the Space's log verbosity, counted in object levels below
// the argument object itself: depth 1 shows the top level's keys with
// their values' shapes (a nested object collapses to an empty `keys`),
// depth 2 expands one level further. Scalars are leaves — their shape
// (type, length, hash) is shown at any depth.
async function summarizeValue(v: unknown, budget: number, props: SchemaProps, key: string | null): Promise<ArgSummary> {
  if (key !== null && (isSecretKey(key) || schemaMarksSecret(props?.[key]))) return { t: "redacted" };
  if (typeof v === "string") {
    const out: { t: "string"; len: number; hash?: string } = { t: "string", len: v.length };
    if (v.length >= 16) out.hash = await sha256Head(v);
    return out;
  }
  if (typeof v === "number") return { t: "number" };
  if (typeof v === "boolean") return { t: "boolean" };
  if (v === null) return { t: "null" };
  if (v === undefined) return { t: "undefined" };
  if (Array.isArray(v)) {
    const out: { t: "array"; len: number; items?: ArgSummary } = { t: "array", len: v.length };
    if (budget > 0 && v.length) out.items = await summarizeValue(v[0], budget - 1, undefined, null);
    return out;
  }
  if (typeof v === "object") {
    const keys: Record<string, ArgSummary> = {};
    if (budget > 0) {
      const childProps = props && key !== null ? schemaPropsOf(props[key]) : props;
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        keys[k] = await summarizeValue(val, budget - 1, childProps, k);
      }
    }
    return { t: "object", keys };
  }
  return { t: "undefined" };
}

/**
 * The mechanical summary of one call's arguments. `depth` is the
 * Space's log verbosity (1 standard, 2 detailed). Async only because
 * string hashes are sha-256; the sync twin below renders the same
 * shape without hashes for the step detail, which is display material.
 */
export async function summarizeArgs(
  input: Record<string, unknown>, schema?: unknown, depth = 1,
): Promise<Record<string, ArgSummary>> {
  const props = schemaPropsOf(schema);
  const out: Record<string, ArgSummary> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    out[k] = await summarizeValue(v, depth - 1, props, k);
  }
  return out;
}

function summarizeValueSync(v: unknown, budget: number, props: SchemaProps, key: string | null): ArgSummary {
  if (key !== null && (isSecretKey(key) || schemaMarksSecret(props?.[key]))) return { t: "redacted" };
  if (typeof v === "string") return { t: "string", len: v.length };
  if (typeof v === "number") return { t: "number" };
  if (typeof v === "boolean") return { t: "boolean" };
  if (v === null) return { t: "null" };
  if (v === undefined) return { t: "undefined" };
  if (Array.isArray(v)) {
    const out: { t: "array"; len: number; items?: ArgSummary } = { t: "array", len: v.length };
    if (budget > 0 && v.length) out.items = summarizeValueSync(v[0], budget - 1, undefined, null);
    return out;
  }
  if (typeof v === "object") {
    const keys: Record<string, ArgSummary> = {};
    if (budget > 0) {
      const childProps = props && key !== null ? schemaPropsOf(props[key]) : props;
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        keys[k] = summarizeValueSync(val, budget - 1, childProps, k);
      }
    }
    return { t: "object", keys };
  }
  return { t: "undefined" };
}

/** Pure. The step detail's rendering of a call's arguments: the summary
 *  shape as compact JSON — never the raw input (HG-7). */
export function renderArgsSummary(input: Record<string, unknown>, schema?: unknown, depth = 1): string {
  const props = schemaPropsOf(schema);
  const out: Record<string, ArgSummary> = {};
  for (const [k, v] of Object.entries(input ?? {})) out[k] = summarizeValueSync(v, depth - 1, props, k);
  return JSON.stringify({ args: out });
}

/**
 * Pure. A free-text excerpt that may stand on a display surface: the
 * memory scrub's judgement (memoryScrub.ts) — a text carrying a
 * secret's shape is dropped whole, never masked, the same rule the
 * memory distillation lives by.
 */
export function scrubbedExcerpt(text: string | null | undefined, maxLen = 8000): string | null {
  if (!text) return null;
  const s = String(text);
  if (!scrubText(s).clean) return null;
  return s.slice(0, maxLen);
}

// ── The writer ────────────────────────────────────────────────────────

export interface RunEventInput {
  runId: string;
  /** The run's Space; resolved from the run row when not passed. */
  spaceId?: string | null;
  kind: RunEventKind;
  toolName?: string | null;
  argsSummary?: Record<string, ArgSummary> | null;
  outcome?: string | null;
  errorClass?: ErrorClass | null;
  durationMs?: number | null;
  payload?: Record<string, unknown> | null;
}

// Sequence numbers are read from the table once per run per invocation
// and counted here after — the step writer's discipline (run-agent's
// stepBase/stepNext), because a turn's tools run at the same time and
// each event must not cost a read before its write.
const seqBase = new Map<string, Promise<number>>();
const seqNext = new Map<string, number>();

async function nextSeq(admin: SupabaseClient, runId: string): Promise<number> {
  if (!seqBase.has(runId)) {
    seqBase.set(runId, Promise.resolve(admin.from("run_events").select("seq").eq("run_id", runId).order("seq", { ascending: false }).limit(1).maybeSingle())
      .then(({ data }) => ((data as { seq?: number } | null)?.seq ?? -1) + 1));
  }
  const base = await seqBase.get(runId)!;
  const idx = seqNext.get(runId) ?? base;
  seqNext.set(runId, idx + 1);
  return idx;
}

/** Test seam: forget the cached sequence state (a fresh invocation). */
export function resetRunEventSeqCache(): void {
  seqBase.clear();
  seqNext.clear();
}

let writeFailures = 0;
/** How many appends this invocation failed to land (the tick's and the
 *  tests' handle on a silently degrading log). */
export function countEventWriteFailures(): number {
  return writeFailures;
}

const spaceOfRun = new Map<string, Promise<string | null>>();
async function resolveSpaceId(admin: SupabaseClient, runId: string): Promise<string | null> {
  if (!spaceOfRun.has(runId)) {
    spaceOfRun.set(runId, Promise.resolve(admin.from("agent_runs").select("activity_space_id").eq("id", runId).maybeSingle())
      .then(({ data }) => (data as { activity_space_id?: string | null } | null)?.activity_space_id ?? null)
      .catch(() => null));
  }
  return await spaceOfRun.get(runId)!;
}

/**
 * Append one event. Never throws and never returns the row: the caller
 * is doing work that matters more than its record. A run outside any
 * Space cannot be filed (activity_space_id is the record's scope), so
 * its events are skipped — the same runs whose steps nobody outside
 * the starter can read.
 */
export async function recordRunEvent(admin: SupabaseClient, input: RunEventInput): Promise<void> {
  try {
    const spaceId = input.spaceId ?? (await resolveSpaceId(admin, input.runId));
    if (!spaceId) return;
    const seq = await nextSeq(admin, input.runId);
    const { error } = await admin.from("run_events").insert({
      run_id: input.runId,
      activity_space_id: spaceId,
      seq,
      kind: input.kind,
      tool_name: input.toolName ?? null,
      args_summary: input.argsSummary ?? null,
      outcome: input.outcome ?? null,
      error_class: input.errorClass ?? null,
      duration_ms: input.durationMs ?? null,
      payload: input.payload ?? null,
    });
    if (error) {
      writeFailures++;
      console.error("run-events: append failed", input.kind, error.message);
    }
  } catch (e) {
    writeFailures++;
    console.error("run-events: append failed", input.kind, e instanceof Error ? e.message : e);
  }
}

// ── Space log settings ────────────────────────────────────────────────

export interface RunLogSettings { verbosity: 1 | 2; retentionDays: number; summaryNotify: boolean }

export const DEFAULT_LOG_SETTINGS: RunLogSettings = { verbosity: 1, retentionDays: 90, summaryNotify: true };

const settingsCache = new Map<string, Promise<RunLogSettings>>();

/** A Space's log settings, read once per invocation. A database
 *  without the columns yet (pre-migration) reads as the defaults. */
export function loadRunLogSettings(admin: SupabaseClient, spaceId: string | null): Promise<RunLogSettings> {
  if (!spaceId) return Promise.resolve(DEFAULT_LOG_SETTINGS);
  if (!settingsCache.has(spaceId)) {
    settingsCache.set(spaceId, Promise.resolve(
      admin.from("activity_spaces").select("log_verbosity, log_retention_days, log_summary_notify").eq("id", spaceId).maybeSingle(),
    ).then(({ data }) => {
      const row = data as { log_verbosity?: string; log_retention_days?: number; log_summary_notify?: boolean } | null;
      if (!row) return DEFAULT_LOG_SETTINGS;
      return {
        verbosity: row.log_verbosity === "detailed" ? 2 : 1,
        retentionDays: typeof row.log_retention_days === "number" ? row.log_retention_days : 90,
        summaryNotify: row.log_summary_notify !== false,
      } satisfies RunLogSettings;
    }).catch(() => DEFAULT_LOG_SETTINGS));
  }
  return settingsCache.get(spaceId)!;
}

// ── Lifecycle helpers ─────────────────────────────────────────────────

/** The TC case a run belongs to, when it does: the run's Element lives
 *  in the test-case Object (prefix TC) and its display id names the
 *  case — derived mechanically, never configured. */
export async function caseIdOfRun(admin: SupabaseClient, elementId: string | null): Promise<string | null> {
  if (!elementId) return null;
  try {
    const { data: el } = await admin.from("elements").select("display_id, object_id").eq("id", elementId).maybeSingle();
    const row = el as { display_id?: string; object_id?: string } | null;
    if (!row?.object_id || !row.display_id) return null;
    const { data: obj } = await admin.from("objects").select("prefix").eq("id", row.object_id).maybeSingle();
    if ((obj as { prefix?: string } | null)?.prefix !== "TC") return null;
    return row.display_id.replace(/^ELE_/, "");
  } catch {
    return null;
  }
}

export interface RunRowForEvents {
  id: string;
  activity_space_id?: string | null;
  element_id?: string | null;
  mode?: string | null;
}

/** run_started, once per run however many slices drive it: the check
 *  is the record itself, so a continuation never duplicates it.
 *  Optional `explicitCaseId` stamps a case_id when a run has no element_id
 *  (e.g. isolated eval runs in EVO-05). */
export async function recordRunStarted(
  admin: SupabaseClient, run: RunRowForEvents, entry: string, explicitCaseId?: string | null,
): Promise<void> {
  try {
    const { data } = await admin.from("run_events").select("id").eq("run_id", run.id).eq("kind", "run_started").limit(1);
    if ((data ?? []).length) return;
  } catch { /* a missing table is the writer's failure path, below */ }
  const caseId = explicitCaseId?.trim() || await caseIdOfRun(admin, run.element_id ?? null);
  await recordRunEvent(admin, {
    runId: run.id, spaceId: run.activity_space_id ?? null, kind: "run_started",
    payload: { entry, mode: run.mode ?? null, ...(caseId ? { case_id: caseId } : {}) },
  });
}

export interface RunTallies { steps: number; toolCalls: number; failures: number }

/** A run's mechanical tallies from its own events — the run_finished
 *  payload and the template summary both read these, so the numbers a
 *  person sees are the numbers the record holds. */
export async function runEventTallies(admin: SupabaseClient, runId: string): Promise<RunTallies> {
  const count = async (kind: RunEventKind): Promise<number> => {
    const { count: n } = await admin.from("run_events").select("id", { count: "exact", head: true }).eq("run_id", runId).eq("kind", kind);
    return n ?? 0;
  };
  const [steps, toolCalls, failures] = await Promise.all([count("step_transition"), count("tool_call"), count("failure")]);
  return { steps, toolCalls, failures };
}

/**
 * The run-end summary a person reads, generated from the record alone
 * (design §5): no model text enters it — the finish's own report lives
 * on the Element's comment thread, this is the log's account of the
 * run. Pure.
 */
export function renderRunSummary(r: {
  status: string; durationMs: number | null; tallies: RunTallies;
  costUsd: number | null; verdictResult?: string | null; failureClass?: string | null;
  caseId?: string | null;
}): string {
  const mins = r.durationMs !== null ? Math.max(0, Math.round(r.durationMs / 60000)) : null;
  const parts = [
    `状態: ${r.status}`,
    ...(mins !== null ? [`所要: 約${mins}分`] : []),
    `ツール ${r.tallies.toolCalls} 回`,
    `失敗 ${r.tallies.failures} 件`,
    ...(r.costUsd !== null ? [`コスト $${r.costUsd.toFixed(3)}`] : []),
    ...(r.verdictResult ? [`検証: ${r.verdictResult}`] : []),
    ...(r.failureClass ? [`失敗クラス: ${r.failureClass}`] : []),
    ...(r.caseId ? [`ケース: ${r.caseId}`] : []),
  ];
  return parts.join(" / ");
}

// ── The loop's event sink ─────────────────────────────────────────────

/** How a write-kind tool call cleared the permission gate (G8).
 *  Reads never carry a gate field in run_events.payload. */
export type ToolCallGate = "asked" | "policy" | "track-record" | "plan" | "delegation" | "none";

/**
 * The dispatch seam's sink (agentLoop.ts's LoopEventSink): every call
 * the loop hands to a driver's executor is filed as tool_call before
 * it runs and tool_result when it lands, with its duration. The
 * schema the summary is judged against is the caller's to resolve —
 * the catalog's for catalog tools, none for the rest.
 *
 * Optional `gateOf` classifies how a write-kind call cleared the gate;
 * returning null/undefined (e.g. for reads) omits `payload.gate`.
 */
export function makeRunEventSink(
  admin: SupabaseClient,
  run: RunRowForEvents,
  schemaOf?: (toolName: string) => unknown,
  gateOf?: (call: ToolCall) => ToolCallGate | null | undefined,
): LoopEventSink {
  const started = new Map<string, number>();
  return {
    async toolCall(call: ToolCall): Promise<void> {
      started.set(call.id, Date.now());
      const settings = await loadRunLogSettings(admin, run.activity_space_id ?? null);
      const argsSummary = await summarizeArgs(call.input ?? {}, schemaOf?.(call.name), settings.verbosity).catch(() => null);
      const gate = gateOf?.(call) ?? null;
      await recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id ?? null, kind: "tool_call",
        toolName: call.name, argsSummary,
        payload: gate ? { call_id: call.id, gate } : { call_id: call.id },
      });
    },
    async toolResult(call: ToolCall, outcome: { isError: boolean; content?: string }): Promise<void> {
      const t0 = started.get(call.id);
      const durationMs = t0 !== undefined ? Date.now() - t0 : null;
      started.delete(call.id);
      const violation = outcome.isError && (outcome.content ?? "").includes(SCHEMA_VIOLATION_PREFIX);
      await recordRunEvent(admin, {
        runId: run.id, spaceId: run.activity_space_id ?? null, kind: "tool_result",
        toolName: call.name,
        outcome: violation ? "schema_violation" : outcome.isError ? "error" : "ok",
        errorClass: outcome.isError ? (violation ? "schema_violation" : errorClassOf(outcome.content)) : null,
        durationMs,
        payload: { call_id: call.id },
      });
    },
  };
}
