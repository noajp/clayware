import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "../boardTools.ts";
import {
  allocate, allocationAddsUp, mergeReads, allocationsOf, approvalOf, approvalRoute, claimReadsRecords, evaluateNorms, isMatchSide, keptToView, matchProblems, projectMatches, quantityUnit, readDefinition, referenceProblems, rulesReadRecords,
  exportRowColumns, sameStored, sideProblems, SUBJECT_ID, totalsOf, unitColumnOf, viewCsv, viewParamProblem, viewRows,
  type Allocated, type ApprovalRoute, type ClaimProblem, type FieldDef, type FunctionDefinition, type IntakeDef, type NormContext, type NormOutcome, type ReadRule, type TypeDef, type ViewOptions, type ViewRecord, type ViewResult,
} from "./sustainmentDefinition.ts";

// The Sustainment ledger's entry (PRODUCT.md §9.3, §9.4): reading a
// published function's records, taking a source in through one of its
// definition's intakes, and the three things a record can be — a claim
// (assert), its confirmation (confirm), its reversal (reverse) — with a
// correction as a reversal and a new claim restating the original.
//
// The table (sustainment_records) is append-only and checks every insert
// itself; every write goes through the append_sustainment_records RPC with
// the caller's JWT, so RLS decides as it does for that person. What this
// file adds is what a call needs before the kernel sees it: a CSV read
// into rows, each row's cells read into the type's fields as the intake
// declares (amounts with their currency, days as yyyy-MM-dd), the key
// that keeps the same row from coming in twice, and the state of each
// claim read back from the records that point at it. Pure apart from
// runLedgerTool.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL = /^-?\d+(\.\d+)?$/;
const CURRENCY = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CSV = 2_000_000;
const MAX_ROWS = 5_000;
const MAX_ERRORS = 20;

export type RecordAction = "assert" | "confirm" | "reverse";
export type RecordSource = "person" | "ai" | "intake";
export type Stage = "claim" | "confirmed" | "reversed";

/** A row as the table stores it. */
export interface LedgerRow {
  id: string; seq: number; function_id: string; function_published_at: string;
  action: RecordAction; type_key: string | null; kind: string | null; fields: Record<string, unknown> | null;
  target_id: string | null; source: RecordSource; intake_key: string | null; row_key: string | null;
  occurred_on: string | null; recorded_at: string; recorded_by: string | null; agent: string | null; note: string | null;
  /** Where a claim read out of a file came from (sustainmentReading.ts). */
  evidence?: Record<string, unknown> | null;
  /** A confirmation's step in its type's approval (1 when the type has
   *  none), and whether it was the last step, which makes the claim
   *  confirmed. Rows from before approvals have neither: one confirmation,
   *  the last. */
  step?: number | null;
  final?: boolean | null;
  /** A claim's steps of its type's approval, when some step has a
   *  condition (approvalRoute); null: every step. */
  route?: number[] | null;
}

/** A record to append, as the RPC takes it. */
export interface NewRecord {
  action: RecordAction; source: RecordSource; type_key?: string; fields?: Record<string, unknown>;
  target_id?: string; intake_key?: string; row_key?: string; occurred_on?: string | null; note?: string;
  evidence?: Record<string, unknown>;
  route?: number[];
}

// ── Reading a source ────────────────────────────────────────────────────────

/** Pure. A CSV's rows of cells (RFC 4180: quoted cells may hold commas,
 *  line breaks and doubled quotes). A byte order mark is dropped, and a
 *  line with no cells at all is skipped. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    cell = "";
  };
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      cell += c;
      i++;
      continue;
    }
    if (c === '"' && cell === "") { quoted = true; i++; continue; }
    if (c === ",") { row.push(cell); cell = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      endRow();
      i += c === "\r" && src[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += c;
    i++;
  }
  if (quoted) throw new Error("CSV の引用符（\"）が閉じていません");
  if (cell !== "" || row.length) endRow();
  return rows;
}

/** Pure. A CSV with a header line, as one object per row: column → cell. */
export function csvObjects(text: string): Record<string, string>[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const names = header.map((h) => h.trim());
  return body.map((cells) => Object.fromEntries(names.map((n, i) => [n, cells[i] ?? ""])));
}

/** Pure. A written amount as a decimal string, or null. Spaces, currency
 *  signs and the grouping mark are dropped; `(1,000)` and a trailing minus
 *  read as negative. */
export function readAmount(raw: string, decimal: "." | "," = "."): string | null {
  let s = raw.trim().replace(/[\s \p{Sc}]/gu, "");
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.endsWith("-")) { negative = true; s = s.slice(0, -1); }
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  s = decimal === "," ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\.\d+$/.test(s)) return null;
  if (s.startsWith(".")) s = `0${s}`;
  s = s.replace(/^0+(?=\d)/, "");
  if (/^0(\.0+)?$/.test(s)) negative = false;
  return negative ? `-${s}` : s;
}

const isDay = (y: number, m: number, d: number): boolean => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const pad = (n: number, w: number) => String(n).padStart(w, "0");

/** Pure. A day's written form split into its tokens, as the definition's
 *  check reads it (sustainmentDefinition.ts): yyyy, MM, M, dd, d, and
 *  anything that is not a letter, with each of year, month and day once. */
export function dateFormatTokens(format: string): string[] | null {
  const tokens = format.match(/yyyy|MM?|dd?|[^A-Za-z]/g) ?? [];
  if (tokens.join("") !== format) return null;
  const count = (re: RegExp) => tokens.filter((t) => re.test(t)).length;
  return count(/^yyyy$/) === 1 && count(/^MM?$/) === 1 && count(/^dd?$/) === 1 ? tokens : null;
}

/** Pure. A written day as yyyy-MM-dd, or null. With a format (tokens
 *  yyyy, MM, M, dd, d), read as written there; without one, year, month,
 *  day separated by - / . or written as eight digits. */
export function readDay(raw: string, format?: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const tokens = format ? dateFormatTokens(format) : null;
  if (format && !tokens) return null;
  if (tokens) {
    const order: string[] = [];
    const re = tokens.map((t) => {
      if (t === "yyyy") { order.push("y"); return "(\\d{4})"; }
      if (/^MM?$/.test(t)) { order.push("m"); return t === "MM" ? "(\\d{2})" : "(\\d{1,2})"; }
      if (/^dd?$/.test(t)) { order.push("d"); return t === "dd" ? "(\\d{2})" : "(\\d{1,2})"; }
      return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    const hit = new RegExp(`^${re}$`).exec(s);
    if (!hit) return null;
    const at = (k: string) => Number(hit[order.indexOf(k) + 1]);
    [y, m, d] = [at("y"), at("m"), at("d")];
  } else {
    const hit = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (!hit) return null;
    [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  }
  return isDay(y, m, d) ? `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}` : null;
}

const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Pure. A quantity's cell split into its amount and the unit written
 *  after it (`800 kg`, `4950Stk`); the unit is null when none is written. */
function splitUnit(s: string): { amount: string; unit: string | null } {
  const hit = /^(.*?[\d)])\s*([^\d\s()+\-.,\p{Sc}]\S*)$/u.exec(s);
  return hit ? { amount: hit[1], unit: hit[2] } : { amount: s, unit: null };
}

/** Pure. One cell read into a field as the intake declares, or why not.
 *  An empty cell is no value. A quantity takes its unit from the field when
 *  it fixes one; otherwise from `unitCell` (the intake's unit column) or
 *  from after the amount, and it must be one of the field's units. */
export function readCell(field: FieldDef, raw: string, intake: Pick<IntakeDef, "currency" | "decimal" | "date_format">, unitCell?: string):
  { ok: true; value: unknown } | { ok: false; error: string } {
  const s = raw.trim();
  if (s === "") return { ok: true, value: undefined };
  const decimal = intake.decimal === "," ? "," : ".";
  switch (field.type) {
    case "money": {
      const amount = readAmount(s, decimal);
      if (amount == null) return { ok: false, error: `金額として読めません（${s}）` };
      return { ok: true, value: { amount, currency: field.currency ?? intake.currency ?? "" } };
    }
    case "quantity": {
      const written = splitUnit(s);
      const amount = readAmount(written.amount, decimal);
      if (amount == null) return { ok: false, error: `数量として読めません（${s}）` };
      const fromColumn = unitCell?.trim() || null;
      if (fromColumn && written.unit && fromColumn !== written.unit) {
        return { ok: false, error: `数量に書かれた単位（${written.unit}）が単位の列（${fromColumn}）と違います` };
      }
      const given = fromColumn ?? written.unit;
      const unit = quantityUnit(field, given ?? undefined);
      if (unit == null) {
        const takes = (field.unit ? [field.unit] : field.units ?? []).join(" / ");
        return { ok: false, error: given ? `単位「${given}」はこの項目の単位（${takes}）にありません` : `数量の単位がありません（${takes} のどれか）` };
      }
      return { ok: true, value: { amount, unit } };
    }
    case "number": {
      const amount = readAmount(s, decimal);
      return amount == null ? { ok: false, error: `数として読めません（${s}）` } : { ok: true, value: amount };
    }
    case "date": {
      const day = readDay(s, intake.date_format);
      return day ? { ok: true, value: day } : { ok: false, error: `日付として読めません（${s}）` };
    }
    case "datetime":
      return ISO_DATETIME.test(s) && Number.isFinite(Date.parse(s.replace(" ", "T")))
        ? { ok: true, value: s } : { ok: false, error: `日時（ISO 8601）として読めません（${s}）` };
    case "boolean": {
      const v = s.toLowerCase();
      if (v === "true" || v === "1") return { ok: true, value: true };
      if (v === "false" || v === "0") return { ok: true, value: false };
      return { ok: false, error: `真偽（true / false / 1 / 0）として読めません（${s}）` };
    }
    case "choice":
      return (field.options ?? []).includes(s) ? { ok: true, value: s } : { ok: false, error: `選択肢にありません（${s}）` };
    default:
      return { ok: true, value: s };
  }
}

export interface IntakeResult {
  records: NewRecord[];
  /** Rows of the source, blank ones left out. */
  rows: number;
  errors: string[];
}

/**
 * Pure. A source's rows as claims through one intake. Each row's key is
 * the intake's row_key fields as read (so `1,000` and `1000` are one
 * value) and how many rows before it in this source had the same values:
 * the same source read again gives the same keys, and two identical
 * purchases on one day stay two rows. A row that cannot be read is an
 * error, with its line; then nothing is taken in.
 */
export function intakeRecords(
  def: FunctionDefinition, intakeKey: string, rows: Record<string, unknown>[], opts: { note?: string } = {},
): IntakeResult {
  const intake = def.intakes.find((i) => i.key === intakeKey);
  if (!intake) {
    const known = def.intakes.map((i) => i.key);
    throw new Error(`取り込み口「${intakeKey}」は定義書にありません。${known.length ? `ある取り込み口: ${known.join(", ")}` : "定義書の intakes に取り込み口を書いてください"}`);
  }
  if (intake.reads === "file") throw new Error(`取り込み口「${intakeKey}」はファイルを読む取り込み口です。届いたファイルは ingestSustainmentFile で渡してください`);
  const type = def.types.find((t) => t.key === intake.type);
  if (!type) throw new Error(`取り込み口「${intakeKey}」の型「${intake.type}」が定義書にありません`);
  // A `qty.unit` column holds the unit of `qty`; it is read with it, not as a field.
  const unitColumns = new Map<string, string>();
  for (const [k, col] of Object.entries(intake.columns)) {
    const of = unitColumnOf(k);
    if (of !== null) unitColumns.set(of, col);
  }
  const mapped = Object.entries(intake.columns).filter(([k]) => unitColumnOf(k) === null);
  const keyFields = intake.row_key?.length ? intake.row_key : mapped.map(([f]) => f);
  if (rows.length) {
    const present = new Set(rows.flatMap((r) => Object.keys(r).map((k) => k.trim())));
    const missing = [...mapped.map(([, col]) => col), ...unitColumns.values()].filter((col) => !present.has(col));
    if (missing.length) throw new Error(`列 ${missing.map((c) => `「${c}」`).join("")} が取り込むデータにありません`);
  }
  const records: NewRecord[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  let count = 0;
  rows.forEach((row, i) => {
    const cells = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim(), v == null ? "" : String(v)]));
    if (mapped.every(([, col]) => !(cells[col] ?? "").trim())) return;
    count++;
    const fields: Record<string, unknown> = {};
    for (const [key, col] of mapped) {
      const field = type.fields.find((f) => f.key === key);
      if (!field) continue;
      const unitCol = unitColumns.get(key);
      const read = readCell(field, cells[col] ?? "", intake, unitCol === undefined ? undefined : cells[unitCol] ?? "");
      if (!read.ok) { errors.push(`データの ${i + 1} 行目（見出しと空行を除いて数える）の「${col}」: ${read.error}`); continue; }
      if (read.value !== undefined) fields[key] = read.value;
    }
    const keyValues = JSON.stringify(keyFields.map((f) => fields[f] ?? null));
    const n = seen.get(keyValues) ?? 0;
    seen.set(keyValues, n + 1);
    const occurred = intake.occurred ? fields[intake.occurred] : undefined;
    records.push({
      action: "assert", source: "intake", type_key: type.key, fields,
      intake_key: intake.key, row_key: `${keyValues}#${n}`,
      occurred_on: typeof occurred === "string" ? occurred.slice(0, 10) : null,
      ...(opts.note ? { note: opts.note } : {}),
    });
  });
  return { records, rows: count, errors };
}

/** A row the ledger already had under its key, sent again with other values. */
export interface ChangedRow {
  /** Which row of the source (blank ones left out), from 1. */
  row: number;
  rowKey: string;
  /** The record standing for the row when it came in again. */
  id: string;
  /** The fields the intake reads whose values differ. */
  differences: { field: string; was: unknown; now: unknown }[];
  /** With on_change restate: the correction went in (its new claim's row key). */
  restatedAs?: string;
  /** With on_change restate: why the row was not corrected. */
  refused?: string;
  /** With on_change restate, when the standing record was confirmed: the
   *  correction went in as a proposal, and takes effect when it is confirmed. */
  proposed?: true;
}

/** Stable JSON: object keys sorted, so `{amount, currency}` compares as a value. */
function canonical(v: unknown): string {
  if (v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** Two values of one field are the same value: a number written another
 *  way (`100000` and `100000.00`) is; an empty one is the same only as an
 *  empty one. */
function sameValue(field: FieldDef | undefined, a: unknown, b: unknown): boolean {
  if (a === undefined || a === null || b === undefined || b === null) return (a ?? null) === (b ?? null);
  if (field && (field.type === "money" || field.type === "quantity" || field.type === "number") && sameStored(field, a, b)) return true;
  return canonical(a) === canonical(b);
}

/** A correction's row key: the row's key and its version (the row as first
 *  taken in is version 1). A row's own key ends in `#n`, never `@n`. */
const VERSION = /^(.*#\d+)@(\d+)$/;
export const restatedRowKey = (rowKey: string, version: number): string => `${rowKey}@${version}`;

/** Pure. The closed period of `closings` a record of `type` on `day` falls in. */
function closedOn(closings: readonly Pick<ClosingRow, "closing_key" | "period_from" | "period_to" | "types">[], type: string, day: string) {
  return closings.find((c) => c.types.includes(type) && c.period_from <= day && day <= c.period_to);
}

/**
 * Pure. An intake's rows read against the ledger (`ledger`: the function's
 * records, in order): a row whose key the intake already took in, with the
 * fields it reads now holding other values than the intake last sent for
 * that row (its highest version), was sent again corrected — a person's
 * correction since is not a change of the source. Each such row is named
 * with its differences. With the intake's on_change `restate`, it becomes a
 * correction of the record standing for the row (followed through its
 * corrections and restatements) — its reversal and the row's values as a new claim from the intake
 * restating it, under the row's key and its next version — unless the
 * standing record or the new one falls in a closed period, which is named
 * instead. A standing record that is confirmed is not reversed: the row's
 * values go in as a proposed correction of it (only the new claim), which
 * takes effect when confirmed (20270215090000); `proposals` holds those
 * claims with the confirmed record's fields, which their approval's
 * conditions read. Every other row stays as it was: a new one goes in, one
 * the ledger has with the same values is skipped by the append.
 */
export function intakeChanges(
  def: FunctionDefinition, intakeKey: string, records: readonly NewRecord[], ledger: readonly LedgerRow[],
  closings: readonly Pick<ClosingRow, "closing_key" | "period_from" | "period_to" | "types">[] = [], opts: { note?: string; now?: Date } = {},
): { records: NewRecord[]; changed: ChangedRow[]; proposals: Map<NewRecord, Record<string, unknown>> } {
  const proposals = new Map<NewRecord, Record<string, unknown>>();
  const intake = def.intakes.find((i) => i.key === intakeKey);
  const type = intake ? def.types.find((t) => t.key === intake.type) : undefined;
  if (!intake || !type) return { records: [...records], changed: [], proposals };
  const read = Object.keys(intake.columns).filter((k) => unitColumnOf(k) === null);
  const originals = new Map<string, LedgerRow>();
  const versions = new Map<string, number>();
  /** What the intake itself last sent for each row: its highest version. */
  const lastSent = new Map<string, LedgerRow>();
  for (const r of ledger) {
    if (r.source !== "intake" || r.intake_key !== intake.key || r.action !== "assert" || !r.row_key) continue;
    const v = VERSION.exec(r.row_key);
    const base = v ? v[1] : r.row_key;
    const version = v ? Number(v[2]) : 1;
    if (version >= (versions.get(base) ?? 0)) { versions.set(base, version); lastSent.set(base, r); }
    if (!v) originals.set(r.row_key, r);
  }
  if (!originals.size) return { records: [...records], changed: [], proposals };
  const lookup = ledgerLookup(ledger);
  const byId = new Map(ledger.map((r) => [r.id, r]));
  const today = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const out: NewRecord[] = [];
  const changed: ChangedRow[] = [];
  records.forEach((rec, i) => {
    const original = rec.row_key ? originals.get(rec.row_key) : undefined;
    // The row's line ended (reversed with nothing after it): left as it is.
    const standing = original ? lookup.record?.(original.id) : null;
    const standingRow = standing ? byId.get(standing.id) : undefined;
    if (!rec.row_key || !standing || !standingRow) { out.push(rec); return; }
    // Whether the source changed the row is read against what the intake
    // last sent for it, not the record standing now: a person's correction
    // since is not undone by the same file coming in again. The correction
    // itself is made over the standing record.
    const sent = lastSent.get(rec.row_key) ?? original!;
    // A reference is read as a name, as the rules will read it.
    const resolved = resolveReferences(def, type, rec.fields ?? {}, lookup);
    const now = resolved.errors.length ? rec.fields ?? {} : resolved.fields;
    const was = sent.fields ?? {};
    const derived = new Set(
      ((sent.evidence as { norms?: { derived?: { field?: unknown }[] } } | null | undefined)?.norms?.derived ?? [])
        .map((d) => d?.field).filter((f): f is string => typeof f === "string"),
    );
    const differences = read
      // A field the row leaves empty that a rule filled is not a difference.
      .filter((k) => !(now[k] === undefined && derived.has(k)))
      .filter((k) => !sameValue(type.fields.find((f) => f.key === k), was[k], now[k]))
      .map((k) => ({ field: k, was: was[k] ?? null, now: now[k] ?? null }));
    if (!differences.length) { out.push(rec); return; }
    const entry: ChangedRow = { row: i + 1, rowKey: rec.row_key, id: standing.id, differences };
    changed.push(entry);
    if (intake.on_change !== "restate") { out.push(rec); return; }
    const wasDay = standingRow.occurred_on ?? standingRow.recorded_at.slice(0, 10);
    const closed = closedOn(closings, type.key, wasDay) ?? closedOn(closings, type.key, rec.occurred_on ?? today);
    if (closed) {
      entry.refused = `${closed.period_from}〜${closed.period_to}（締め「${closed.closing_key}」）は閉じているため、訂正していません。閉じた後に分かった変更は、開いている期間の日を起きた日にした記録として入れてください`;
      out.push(rec);
      return;
    }
    const version = (versions.get(rec.row_key) ?? 1) + 1;
    versions.set(rec.row_key, version);
    const rowKey = restatedRowKey(rec.row_key, version);
    entry.restatedAs = rowKey;
    // The row's values over the standing record's: a field the row now
    // leaves empty is cleared, one the intake does not read stays.
    const given: Record<string, unknown> = Object.fromEntries(read.map((k) => [k, rec.fields?.[k] ?? null]));
    const fields = Object.fromEntries(Object.entries(correctedFields(standingRow, given)).filter(([, v]) => v !== null && v !== undefined));
    const note = opts.note ?? rec.note;
    // A split someone gave the standing record by hand goes with the row's
    // new values (ruleIntake splits it the same way, or refuses).
    const byHand = keptByHand(standingRow.evidence);
    const claim: NewRecord = {
      action: "assert", source: "intake", type_key: type.key, fields, target_id: standing.id,
      intake_key: intake.key, row_key: rowKey, occurred_on: rec.occurred_on ?? null, ...(note ? { note } : {}),
      ...(byHand.length ? { evidence: { allocations: byHand } } : {}),
    };
    // A confirmed record stands until the correction is confirmed: a proposal.
    if (standing.stage === "confirmed") {
      entry.proposed = true;
      proposals.set(claim, standing.fields);
      out.push(claim);
      return;
    }
    out.push(
      // Marked as a correction's: the new claim waits in the approval in turn.
      { action: "reverse", source: AS_AI, target_id: standing.id, evidence: { corrects: true, intake: { key: intake.key, row_key: rowKey } }, ...(note ? { note } : {}) },
      claim,
    );
  });
  return { records: out, changed, proposals };
}

// ── A claim stated in a call ────────────────────────────────────────────────

const exact = (n: number): string | null => (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? String(n) : null);
const amountOf = (v: unknown): string | null => {
  if (typeof v === "number") return exact(v);
  return typeof v === "string" && DECIMAL.test(v.trim()) ? v.trim() : null;
};

/**
 * Pure. The fields of a claim of `type`, each checked against its field:
 * an amount is a decimal (string or exact number) with its currency, which
 * must be the field's own when it fixes one; a day is yyyy-MM-dd; a choice
 * is one of its options. null leaves a field out. Anything else is refused
 * with what the field takes.
 */
export function recordFields(type: TypeDef, raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("fields は項目の key → 値のオブジェクトで渡してください");
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const field = type.fields.find((f) => f.key === key);
    if (!field) throw new Error(`「${key}」は型「${type.key}」の項目ではありません。項目: ${type.fields.map((f) => f.key).join(", ")}`);
    if (value === null || value === undefined) continue;
    const bad = (what: string) => new Error(`項目「${key}」は ${what} で渡してください`);
    switch (field.type) {
      case "money": {
        const obj = value && typeof value === "object" ? value as Record<string, unknown> : null;
        const amount = obj ? amountOf(obj.amount) : null;
        const currency = obj && typeof obj.currency === "string" ? obj.currency.trim() : field.currency;
        if (!amount || !currency || !CURRENCY.test(currency)) throw bad("{ amount: \"1200\", currency: \"XXX\" }（通貨は ISO 4217）");
        if (field.currency && currency !== field.currency) throw bad(`通貨 ${field.currency} の金額`);
        out[key] = { amount, currency };
        break;
      }
      case "quantity": {
        const obj = value && typeof value === "object" ? value as Record<string, unknown> : null;
        const amount = obj ? amountOf(obj.amount) : amountOf(value);
        const unit = quantityUnit(field, obj?.unit);
        if (!amount || unit == null) {
          const takes = field.unit ? [field.unit] : field.units ?? [];
          // A unit the field no longer takes (its definition changed after the record came in) is said as such.
          if (amount && typeof obj?.unit === "string" && obj.unit.trim()) {
            throw new Error(`項目「${key}」の単位「${obj.unit.trim()}」は、今の定義書のこの項目の単位（${takes.join(" / ")}）にありません`);
          }
          throw bad(`{ amount, unit: "${takes.join(" / ")}" }${takes.length > 1 ? "（単位はどれか一つ）" : ""}`);
        }
        out[key] = { amount, unit };
        break;
      }
      case "number": {
        const amount = amountOf(value);
        if (!amount) throw bad("数（10 進数の文字列か数）");
        out[key] = amount;
        break;
      }
      case "date":
        if (typeof value !== "string" || !readDay(value, "yyyy-MM-dd")) throw bad("yyyy-MM-dd");
        out[key] = value;
        break;
      case "datetime":
        if (typeof value !== "string" || !ISO_DATETIME.test(value)) throw bad("ISO 8601 の日時");
        out[key] = value;
        break;
      case "boolean":
        if (typeof value !== "boolean") throw bad("true か false");
        out[key] = value;
        break;
      case "choice":
        if (typeof value !== "string" || !(field.options ?? []).includes(value)) throw bad(`選択肢（${(field.options ?? []).join(" / ")}）のどれか`);
        out[key] = value;
        break;
      default:
        if (typeof value !== "string") throw bad("文字列");
        out[key] = value;
    }
  }
  return out;
}

// ── Reading the records back ────────────────────────────────────────────────

/** A step's judgment against a claim waiting in its approval, as the kernel
 *  keeps it on the reversal (20270211090000). */
export interface Rejection { approval: string; step: number; at: number; of: number; label?: string }

/** Who a cancellation of a confirmed claim was made as, when its type's
 *  approval limits who cancels one (20270218090000). */
export interface Cancellation { approval: string; label?: string }

const actOf = (r: LedgerRow) => {
  const evidence = r.evidence as { rejection?: Rejection; reversal?: Cancellation } | null | undefined;
  const rejection = evidence?.rejection;
  const reversal = evidence?.reversal;
  return {
    id: r.id, at: r.recorded_at, by: r.recorded_by, source: r.source, agent: r.agent, note: r.note,
    ...(rejection ? { rejection } : {}), ...(reversal ? { reversal } : {}),
  };
};

/**
 * Pure. Each claim with what the records that point at it say: confirmed
 * or reversed (by whom, when, through what), and the claims restating it.
 * A claim whose type has an approval of several steps is confirmed when
 * its last step is; `steps` lists the steps confirmed so far.
 *
 * A claim is `current` when it is what the ledger now says about its
 * thing: not reversed; not restated by a claim whose line goes on (one not
 * reversed, or reversed and then corrected); and not left behind by its
 * own target's reversal — a claim restating a record before that record
 * was reversed (an AI's draft over a row someone then corrected) is
 * stale, while the correction's new record, recorded after the reversal,
 * is not. So a row, an AI's draft over it and a correction of either leave
 * exactly one current claim.
 *
 * A claim restating a confirmed record is a proposal (the kernel marks it,
 * evidence.proposes; 20270215090000): until its own last step is confirmed
 * it leaves the confirmed record current and is not current itself, and
 * `proposes` names the record it would correct while that still stands.
 * Confirming it reverses the original (that reversal's evidence.accepts
 * names it), and from then on it is the line's current claim.
 */
export function claimViews(rows: readonly LedgerRow[]) {
  const confirm = new Map<string, LedgerRow>();
  const steps = new Map<string, LedgerRow[]>();
  const reverse = new Map<string, LedgerRow>();
  const restated = new Map<string, LedgerRow[]>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    if (!r.target_id) continue;
    if (r.action === "confirm") {
      steps.set(r.target_id, [...(steps.get(r.target_id) ?? []), r]);
      if (r.final !== false) confirm.set(r.target_id, r);
    } else if (r.action === "reverse") reverse.set(r.target_id, r);
    else restated.set(r.target_id, [...(restated.get(r.target_id) ?? []), r]);
  }
  /** A proposal not (yet) confirmed: it leaves the record it restates standing. */
  const unaccepted = (r: LedgerRow) => (r.evidence as { proposes?: unknown } | null | undefined)?.proposes === true && !confirm.has(r.id);
  /** The claim comes after its target's reversal: recorded after it, or the proposal that reversal accepts. */
  const follows = (r: LedgerRow, rev: LedgerRow) => r.seq > rev.seq || (rev.evidence as { accepts?: unknown } | null | undefined)?.accepts === r.id;
  /** Not left behind by a reversal above it. */
  const upMemo = new Map<string, boolean>();
  const validUp = (r: LedgerRow, depth = 0): boolean => {
    if (!r.target_id || depth > rows.length) return true;
    const hit = upMemo.get(r.id);
    if (hit !== undefined) return hit;
    const t = byId.get(r.target_id);
    const rev = t ? reverse.get(t.id) : undefined;
    const ok = !t ? true : (!rev || follows(r, rev)) && validUp(t, depth + 1);
    upMemo.set(r.id, ok);
    return ok;
  };
  /** The line through this claim goes on: it stands, or a correction after its reversal carries on. */
  const downMemo = new Map<string, boolean>();
  const carriesOn = (r: LedgerRow, depth = 0): boolean => {
    const hit = downMemo.get(r.id);
    if (hit !== undefined) return hit;
    const rev = reverse.get(r.id);
    const ok = !rev || (depth <= rows.length && (restated.get(r.id) ?? []).some((y) => !unaccepted(y) && follows(y, rev) && carriesOn(y, depth + 1)));
    downMemo.set(r.id, ok);
    return ok;
  };
  return rows.filter((r) => r.action === "assert").map((r) => {
    const c = confirm.get(r.id);
    const x = reverse.get(r.id);
    const by = restated.get(r.id) ?? [];
    const stage: Stage = x ? "reversed" : c ? "confirmed" : "claim";
    const pending = unaccepted(r);
    const original = pending && r.target_id ? byId.get(r.target_id) : undefined;
    return {
      id: r.id, seq: r.seq, type: r.type_key, kind: r.kind, fields: r.fields ?? {}, stage,
      current: !x && !pending && validUp(r) && !by.some((b) => !unaccepted(b) && carriesOn(b)),
      /** While it waits: the confirmed record this proposal would correct, still standing. */
      proposes: !x && original && !reverse.has(original.id) ? original.id : null,
      source: r.source, intake: r.intake_key, rowKey: r.row_key, occurredOn: r.occurred_on,
      recordedAt: r.recorded_at, recordedBy: r.recorded_by, agent: r.agent, note: r.note,
      evidence: r.evidence ?? null,
      definitionPublishedAt: r.function_published_at,
      restates: r.target_id, restatedBy: by.map((b) => b.id),
      confirmed: c ? actOf(c) : null, reversed: x ? actOf(x) : null,
      steps: (steps.get(r.id) ?? []).map((s) => ({ step: s.step ?? 1, ...actOf(s) })),
    };
  });
}

// ── Rules ───────────────────────────────────────────────────────────────────

type Lookup = Pick<NormContext, "record" | "records" | "proposals">;

/**
 * Pure. What a rule may read from the ledger: the record a reference points
 * at — the claim now standing in its line, so a reference to a row that was
 * corrected reads the correction — and the current records of a type.
 * Each carries its stage as `rows` have it, so `confirmed(…)` counts only
 * the records confirmed in them (with rows up to a day, those confirmed by
 * the end of it). With the definition, the lines the claims' allocations
 * keep are records of their type too (allocatedViews).
 */
export function ledgerLookup(rows: readonly LedgerRow[], def?: FunctionDefinition): Lookup {
  const claims = claimViews(rows);
  const views = def ? [...claims, ...allocatedViews(def, claims)] : claims;
  const byId = new Map(views.map((v) => [v.id, v]));
  const record: NonNullable<Lookup["record"]> = (id) => {
    // A line of a record since corrected is read as the same line of the
    // record now standing (the same place in the same allocation).
    const split = def ? splitOf(id) : null;
    if (split && !byId.get(id)?.current) {
      const standing = record(split.id);
      const line = standing ? byId.get(lineId(standing.id, split.allocation, split.line)) : undefined;
      return line?.current && line.type ? { type: line.type, id: line.id, fields: line.fields, stage: line.stage } : null;
    }
    const queue = [byId.get(id)];
    const seen = new Set<string>();
    while (queue.length) {
      const v = queue.shift();
      if (!v || seen.has(v.id)) continue;
      seen.add(v.id);
      if (v.current && v.type) return { type: v.type, id: v.id, fields: v.fields, stage: v.stage };
      for (const next of v.restatedBy) queue.push(byId.get(next));
    }
    return null;
  };
  return {
    record,
    records: (type) => views.filter((v) => v.current && v.type === type).map((v) => ({ id: v.id, fields: v.fields, stage: v.stage })),
    proposals: (id) => claims.filter((v) => v.proposes === id && v.stage === "claim").map((v) => ({ id: v.id, fields: v.fields })),
  };
}

/**
 * Pure. The lookup as a claim about to be appended sees the ledger: a rule
 * that reads a whole type counts the other records, so the claim a
 * correction restates (`restates`, which the append is about to leave
 * behind) is left out, and the other new records of the same append are
 * counted as if already in, as claims nobody has confirmed.
 */
export function lookupAround(
  lookup: Lookup,
  opts: { restates?: string | null; alongside?: { type: string; id: string; fields: Record<string, unknown> }[]; self?: string },
): Lookup {
  const { record, records } = lookup;
  if (!records) return lookup;
  const out = new Set<string>();
  if (opts.restates) {
    out.add(opts.restates);
    const standing = record?.(opts.restates);
    if (standing) out.add(standing.id);
  }
  const alongside = opts.alongside ?? [];
  return {
    record, proposals: lookup.proposals,
    records: (type) => [
      // The lines of a record left behind go with it.
      ...records(type).filter((r) => !out.has(r.id) && !out.has(splitOf(r.id)?.id ?? "")),
      ...alongside.filter((r) => r.type === type && r.id !== opts.self).map((r) => ({ id: r.id, fields: r.fields, stage: "claim" })),
    ],
  };
}

/** What the rules made of one claim, as its evidence keeps it. */
export interface RulesEvidence {
  /** The day whose versions of the rules were used. */
  day: string;
  derived: { rule: string; version: number; field: string }[];
  kept: { rule: string; version: number }[];
  broken: { rule: string; version: number; label?: string; field?: string; value?: unknown; given?: unknown; refuse?: boolean }[];
  unevaluated: { rule: string; version: number; field?: string; reason: string }[];
  /** The rules holding a value (a rate, a share) the rules' expressions read,
   *  each with the version in effect on `day`, so the record can say which
   *  version it was worked out from after the value is revised. Absent when
   *  they read none, and on records kept before it was kept. */
  read?: ReadRule[];
}

export interface RulesResult {
  fields: Record<string, unknown>;
  /** Absent when no rule is on the type on that day. */
  norms?: RulesEvidence;
  /** Broken rules that refuse the claim. */
  refused: NormOutcome[];
  /** References and matches that refuse the claim (claimProblems), in the tools' words. */
  problems: string[];
  /** The steps of its type's approval the claim goes through, absent when
   *  no step has a condition (approvalRoute). */
  route?: ApprovalRoute;
  /** The claim split into lines by its type's allocations (allocateClaim). */
  allocations?: StoredAllocation[];
  /** The seq of the last record read to check the claim (0 for an empty
   *  ledger), absent when checking it read none. The append passes it on,
   *  so a record that came in since makes the kernel refuse (MOVED). */
  after?: number;
}

/** Pure. What a claim's record carries from its rules and its route: the
 *  evidence (what the rules made of it, which steps it goes through and
 *  why) on top of `evidence`, and the route's steps, which the kernel holds
 *  each confirmation to. */
export function claimExtras(ruled: Pick<RulesResult, "norms" | "route" | "allocations">, evidence?: Record<string, unknown>): Pick<NewRecord, "evidence" | "route"> {
  const ev = {
    ...(evidence ?? {}), ...(ruled.norms ? { norms: ruled.norms } : {}), ...(ruled.route ? { route: ruled.route } : {}),
    ...(ruled.allocations?.length ? { allocations: ruled.allocations } : {}),
  };
  return { ...(Object.keys(ev).length ? { evidence: ev } : {}), ...(ruled.route ? { route: ruled.route.steps } : {}) };
}

/** Pure. A claim's route in the tools' words: which steps it goes through
 *  and why, from what its evidence keeps. Empty when it keeps none. */
export function routeText(evidence: Record<string, unknown> | null | undefined): string {
  const route = (evidence as { route?: ApprovalRoute } | null | undefined)?.route;
  if (!route || !Array.isArray(route.steps) || !Array.isArray(route.conditions)) return "";
  const name = (c: { step: number; label?: string }) => `段階 ${c.step}${c.label ? `（${c.label}）` : ""}`;
  const lines = route.conditions.map((c) => `- ${name(c)}：条件 ${c.when} が${c.holds === true ? "真なので通る" : c.holds === false ? "偽なので通らない" : `計算できないので通す（${c.reason ?? ""}）`}`);
  if (route.every) lines.push("- どの条件も真でないため、すべての段階を通す");
  return `この主張が通る段階は ${route.steps.join("・")}（確認の流れ「${route.approval}」）。\n${lines.join("\n")}`;
}

const amountText = (v: { amount: string; currency?: string; unit?: string }) => `${v.amount}${v.currency ? ` ${v.currency}` : v.unit ? ` ${v.unit}` : ""}`;

/** A match's side in words: the record, or a proposed correction of it waiting to be confirmed. */
const sideRecord = (p: { id: string; proposes?: string }) =>
  p.proposes ? `記録（${p.proposes}）の確定を待っている訂正の提案（${p.id}。確定するとこの値になる）` : `記録（${p.id}）`;

/** Pure. What keeps a claim out, in the tools' words. */
export function problemText(p: ClaimProblem): string {
  const side = (s: "commitment" | "fact") => (s === "commitment" ? "約束の側" : "事実の側");
  switch (p.k) {
    case "ref_missing": return `項目「${p.field}」の「${p.id}」は、型「${p.want}」の今生きている記録ではありません（ないか、打ち消されています）`;
    case "ref_type": return `項目「${p.field}」が指す記録は型「${p.got}」で、「${p.want}」ではありません`;
    case "match_empty": return `対応「${p.match}」の記録は、「${p.fields[0]}」か「${p.fields[1]}」の少なくとも一方を指してください`;
    case "match_amount": return `対応「${p.match}」の「${p.field}」は 0 より大きい額で渡してください`;
    case "match_side_amount": return `対応「${p.match}」が指す${side(p.side)}の記録（${p.id}）に「${p.field}」の額がありません`;
    case "match_unit": return `対応「${p.match}」の額の通貨か単位が、${side(p.side)}の${sideRecord(p)}の「${p.field}」と違います`;
    case "match_over": {
      const left = { ...p.whole, amount: subtract(p.whole.amount, p.matched.amount) };
      return `対応「${p.match}」：${side(p.side)}の${sideRecord(p)}の額は ${amountText(p.whole)}、ほかの対応で当てた額は ${amountText(p.matched)}（残り ${amountText(left)}）。${amountText(p.given)} を当てると超えます`;
    }
    case "side_amount":
      return `対応「${p.match}」がこの記録（${p.id}、${side(p.side)}）に ${amountText(p.matched)} を当てています。「${p.field}」の額は消せません。先に対応を打ち消すか訂正してください`;
    case "side_under": {
      const now = p.whole ? `今の額は ${amountText(p.whole)}、` : "";
      const left = p.whole ? `（残り ${amountText({ ...p.whole, amount: subtract(p.whole.amount, p.matched.amount) })}）` : "";
      return `対応「${p.match}」：この記録（${p.id}、${side(p.side)}）の「${p.field}」は、${now}対応で当てた額は ${amountText(p.matched)}${left}。${amountText(p.given)} に直すと当てた額を下回ります。先に対応を打ち消すか訂正してください`;
    }
  }
}

/** a − b for two decimal strings, exact. */
function subtract(a: string, b: string): string {
  const places = Math.max((a.split(".")[1] ?? "").length, (b.split(".")[1] ?? "").length);
  const big = (x: string) => {
    const [w, f = ""] = x.replace("-", "").split(".");
    const n = BigInt(w + f.padEnd(places, "0"));
    return x.startsWith("-") ? -n : n;
  };
  const n = big(a) - big(b);
  const neg = n < BigInt(0);
  const digits = (neg ? -n : n).toString().padStart(places + 1, "0");
  const text = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/\.?0+$/, "") : digits;
  return neg ? `-${text}` : text;
}

/** Pure. The references and matches that keep a claim out, as the ledger
 *  (`lookup`, read when claimReadsRecords says so) sees it. A claim
 *  restating a side of a match (`restates`) is checked against what the
 *  matches settle of it too (sideProblems). */
export function claimProblems(def: FunctionDefinition, typeKey: string, fields: Record<string, unknown>, lookup: Lookup, restates?: string | null): string[] {
  if (!lookup.record || !lookup.records) return [];
  const full = { record: lookup.record, records: lookup.records, proposals: lookup.proposals };
  return [
    ...referenceProblems(def, typeKey, fields, full), ...matchProblems(def, typeKey, fields, full),
    ...(restates ? sideProblems(def, typeKey, fields, full, restates) : []),
  ].map(problemText);
}

/** Pure. The rules on a claim's type applied on `day`. `corrects`: the
 *  confirmed record's fields, when the claim is a proposed correction of it
 *  (its approval's conditions read `corrects` and `was`). */
export function applyRules(def: FunctionDefinition, type: TypeDef, fields: Record<string, unknown>, day: string, lookup: Lookup = {}, corrects?: Record<string, unknown> | null): RulesResult {
  const ev = evaluateNorms(def, type.key, fields, { day, ...lookup });
  // The steps it goes through follow the fields as the rules filled them.
  const routed = approvalRoute(def, type.key, ev.fields, { day, ...lookup }, corrects);
  const route = routed ? { route: routed } : {};
  if (!ev.outcomes.length) return { fields: ev.fields, refused: [], problems: [], ...route };
  const at = (o: NormOutcome) => ({ rule: o.rule, version: o.version });
  const pick = (s: NormOutcome["status"]) => ev.outcomes.filter((o) => o.status === s);
  const read = mergeReads(...ev.outcomes.map((o) => o.read));
  return {
    ...route,
    fields: ev.fields,
    norms: {
      day: ev.day,
      derived: pick("derived").map((o) => ({ ...at(o), field: o.field! })),
      kept: pick("kept").map(at),
      broken: pick("broken").map((o) => ({
        ...at(o), ...(o.label ? { label: o.label } : {}), ...(o.field ? { field: o.field, value: o.value, given: o.given } : {}),
        ...(o.refuse ? { refuse: true } : {}),
      })),
      unevaluated: pick("unevaluated").map((o) => ({ ...at(o), ...(o.field ? { field: o.field } : {}), reason: (o.reason ?? "").slice(0, 300) })),
      ...(read.length ? { read } : {}),
    },
    refused: ev.outcomes.filter((o) => o.status === "broken" && o.refuse),
    problems: [],
  };
}

// ── Allocations ─────────────────────────────────────────────────────────────

/** One allocation as a claim's evidence keeps it: the lines, each with what
 *  the rules of the lines' type made of it. */
export interface StoredAllocation extends Omit<Allocated, "lines"> {
  /** What the record it splits was worked out from (its `norms.read`) and
   *  what working out the lines read, kept once for every line (allocateClaim). */
  read?: ReadRule[];
  lines: { fields: Record<string, unknown>; norms?: RulesEvidence }[];
}

/** What a line's reference to the record it splits stands for while the
 *  record is not in the ledger yet. */
const SPLITTING = "allocation:record";

/** Lines given by hand, allocation key → each line's fields (recordFields of
 *  the lines' type, without the reference to the record). */
export type GivenLines = Record<string, Record<string, unknown>[]>;

/**
 * Pure. A claim of `type` (its fields as the rules filled them) split by
 * each allocation of the type (allocate), with the rules of the lines' type
 * applied to each line on the claim's day: a line reads the record it
 * splits through the allocation's reference, and the other lines of the
 * same split as records of the lines' type. A split the kernel cannot make
 * (the parts do not add up, the expression cannot be worked out), a line
 * breaking a refusing rule and a line's reference that does not fit come
 * back as problems, and then nothing is taken in.
 *
 * A line is a part of the record it splits, so it was worked out from the
 * versions the record was (`read`, the record's own `norms.read`) and those
 * working out the lines read. They are the same for every line, so the
 * allocation keeps them once (`read`), each line only what its own rules
 * read, and allocatedViews gives each line both: a schedule of many lines
 * stays within what a record's evidence may hold.
 */
export function allocateClaim(
  def: FunctionDefinition, type: TypeDef, fields: Record<string, unknown>, day: string, lookup: Lookup = {}, given: GivenLines = {},
  read?: readonly ReadRule[],
): { allocations: StoredAllocation[]; problems: string[] } {
  const allocations: StoredAllocation[] = [];
  const problems: string[] = [];
  const own = allocationsOf(def, type.key);
  for (const key of Object.keys(given)) {
    if (!own.some((a) => a.key === key)) problems.push(`配分「${key}」は型「${type.key}」の配分ではありません。配分: ${own.map((a) => a.key).join(", ") || "なし"}`);
  }
  for (const a of own) {
    const name = `配分「${a.label ?? a.key}」`;
    const out = allocate(def, a, fields, { day, ...lookup }, given[a.key]);
    if (!out.ok) {
      problems.push(`${name}で分けられません：${out.reason}`);
      continue;
    }
    const to = def.types.find((t) => t.key === a.to)!;
    const lines = out.allocated.lines;
    const ids = lines.map((_, i) => `${SPLITTING}:${a.key}:${i + 1}`);
    const stored: StoredAllocation["lines"] = [];
    lines.forEach((line, i) => {
      const lineLookup: Lookup = {
        record: (id) => (id === SPLITTING ? { type: type.key, id, fields } : lookup.record?.(id) ?? null),
        ...(lookup.records ? {
          records: (t: string) => [
            ...lookup.records!(t),
            ...(t === a.to ? lines.flatMap((l, j) => (j === i ? [] : [{ id: ids[j], fields: l, stage: "claim" }])) : []),
          ],
        } : {}),
      };
      const withRef = a.ref ? { ...line, [a.ref]: SPLITTING } : line;
      const ruled = applyRules(def, to, withRef, day, lineLookup);
      for (const o of ruled.refused) problems.push(`${name}の ${i + 1} 行目：${brokenText(o)}`);
      for (const p of claimProblems(def, to.key, ruled.fields, lineLookup)) problems.push(`${name}の ${i + 1} 行目：${p}`);
      const kept = { ...ruled.fields };
      if (a.ref) delete kept[a.ref];
      lines[i] = kept;
      stored.push({ fields: kept, ...(ruled.norms ? { norms: ruled.norms } : {}) });
    });
    // The rules of the lines' type may fill the part itself; what they leave must still add up.
    if (!allocationAddsUp(def, a, fields, stored.map((l) => l.fields))) {
      problems.push(`${name}で分けた行の額が、元の記録の「${a.amount}」と合いません（行の規範が額を変えています）`);
      continue;
    }
    // What every line's own rules read alike is kept once with the rest;
    // a line keeps only what it read otherwise.
    const lineReads = stored.map((l) => l.norms?.read ?? []);
    const alike = lineReads[0]?.filter((r) => lineReads.every((list) => list.some((x) => x.rule === r.rule && x.version === r.version))) ?? [];
    if (alike.length) {
      for (const l of stored) {
        if (!l.norms?.read) continue;
        const rest = l.norms.read.filter((r) => !alike.some((x) => x.rule === r.rule));
        if (rest.length) l.norms = { ...l.norms, read: rest };
        else {
          const { read: _alike, ...norms } = l.norms;
          l.norms = norms;
        }
      }
    }
    const kept: StoredAllocation = { ...out.allocated, lines: stored };
    const shared = mergeReads(read, out.allocated.read, alike);
    if (shared.length) kept.read = shared;
    else delete kept.read;
    allocations.push(kept);
  }
  return { allocations, problems };
}

/** Pure. Lines given by hand in a call (`allocations`: allocation key → the
 *  lines' fields), each read as a claim's fields are (recordFields). */
export function givenLines(def: FunctionDefinition, type: TypeDef, raw: unknown): GivenLines {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("allocations は配分の key → 行の配列（各行は区分の行の型の項目 → 値）で渡してください");
  const out: GivenLines = {};
  for (const [key, lines] of Object.entries(raw as Record<string, unknown>)) {
    const a = allocationsOf(def, type.key).find((x) => x.key === key);
    if (!a) throw new Error(`配分「${key}」は型「${type.key}」の配分ではありません。配分: ${allocationsOf(def, type.key).map((x) => x.key).join(", ") || "なし"}`);
    if (!Array.isArray(lines) || !lines.length) throw new Error(`配分「${key}」の行を 1 行以上の配列で渡してください`);
    const to = def.types.find((t) => t.key === a.to);
    if (!to) throw new Error(`配分「${key}」の区分の行の型「${a.to}」が定義書にありません`);
    out[key] = lines.map((line, i) => {
      if (line && typeof line === "object" && a.ref && a.ref in (line as Record<string, unknown>)) {
        throw new Error(`配分「${key}」の ${i + 1} 行目：「${a.ref}」は元の記録を指す項目で、台帳が埋めます`);
      }
      try {
        return recordFields(to, line);
      } catch (e) {
        throw new Error(`配分「${key}」の ${i + 1} 行目：${errorMessage(e)}`);
      }
    });
  }
  return out;
}

/** Pure. The allocations a record's evidence keeps that someone gave by hand. */
export function keptByHand(evidence: Record<string, unknown> | null | undefined): StoredAllocation[] {
  const kept = (evidence as { allocations?: unknown } | null | undefined)?.allocations;
  return Array.isArray(kept) ? (kept as StoredAllocation[]).filter((a) => a?.given === true && Array.isArray(a.lines)) : [];
}

/**
 * Pure. A record's split given by hand (keptByHand), as lines to split a
 * record restating it the same way: each line's fields without the
 * reference and what the lines' rules filled (worked out again, as a
 * correction's own fields are), and without the parts worked out from
 * shares (worked out again from the new whole).
 */
export function handSplit(def: FunctionDefinition, type: TypeDef, evidence: Record<string, unknown> | null | undefined): GivenLines {
  const out: GivenLines = {};
  for (const a of keptByHand(evidence)) {
    const allocation = allocationsOf(def, type.key).find((x) => x.key === a.key);
    if (!allocation) continue;
    out[a.key] = a.lines.map((l) => {
      const derived = new Set((l?.norms?.derived ?? []).map((d) => d.field));
      return Object.fromEntries(Object.entries(l?.fields ?? {}).filter(([k]) => k !== allocation.ref && !derived.has(k) && !(a.shared && k === allocation.into)));
    });
  }
  return out;
}

/** Where a line read back from a claim's allocations comes from. */
export interface AllocatedFrom { id: string; allocation: string; line: number }

/** A line's id: the record it splits, the allocation and its place, from 1. */
export const lineId = (record: string, allocation: string, line: number) => `${record}:${allocation}:${line}`;
const LINE_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([A-Za-z][A-Za-z0-9_]*):(\d+)$/i;

/** Pure. The record a line's id splits, or null when the id is not a line's. */
export function splitOf(id: string): AllocatedFrom | null {
  const m = LINE_ID.exec(id.trim());
  return m ? { id: m[1], allocation: m[2], line: Number(m[3]) } : null;
}

type ClaimView = ReturnType<typeof claimViews>[number];
export type LineView = ClaimView & { allocatedFrom: AllocatedFrom };

/**
 * Pure. The lines the claims' allocations keep, each as a claim of the
 * lines' type that stands and is confirmed exactly as the record it splits
 * (its stage, current, days and who recorded it), with the allocation's
 * reference pointing at that record. Only the lines of an allocation the
 * definition still has, from the record's type, that add up to the
 * record's amount are read, so lines written past the ledger's tools are not.
 */
export function allocatedViews(def: FunctionDefinition, views: readonly ClaimView[]): LineView[] {
  const out: LineView[] = [];
  for (const v of views) {
    const kept = (v.evidence as { allocations?: unknown } | null)?.allocations;
    if (!Array.isArray(kept) || !v.type) continue;
    for (const raw of kept as StoredAllocation[]) {
      const a = def.allocations.find((x) => x.key === raw?.key && x.from === v.type && x.to === raw?.to);
      if (!a || !Array.isArray(raw.lines)) continue;
      const lines = raw.lines.map((l) => (l && typeof l.fields === "object" && l.fields ? l.fields : {}));
      if (!allocationAddsUp(def, a, v.fields, lines)) continue;
      const shared = Array.isArray(raw.read) ? raw.read : [];
      // A line with no rules of its own reads its day as reevaluate would without norms.
      const day = (v.evidence as { norms?: { day?: unknown } } | null)?.norms?.day;
      const lineDay = typeof day === "string" ? day : v.occurredOn ?? v.recordedAt.slice(0, 10);
      raw.lines.forEach((l, i) => {
        const id = lineId(v.id, a.key, i + 1);
        const own = l?.norms?.read;
        const read = mergeReads(shared, Array.isArray(own) ? own : []);
        const norms: RulesEvidence | undefined = l?.norms
          ? { ...l.norms, ...(read.length ? { read } : {}) }
          : read.length ? { day: lineDay, derived: [], kept: [], broken: [], unevaluated: [], read } : undefined;
        out.push({
          ...v, id, type: a.to, kind: null, fields: { ...lines[i], ...(a.ref ? { [a.ref]: v.id } : {}) },
          evidence: norms ? { norms } : null, restates: null, restatedBy: [],
          allocatedFrom: { id: v.id, allocation: a.key, line: i + 1 },
        });
      });
    }
  }
  return out;
}

const shown = (v: unknown): string => {
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.amount === "string") return `${o.amount}${typeof o.currency === "string" ? ` ${o.currency}` : typeof o.unit === "string" ? ` ${o.unit}` : ""}`;
  }
  return JSON.stringify(v);
};

/** Pure. A broken rule in the tools' words. */
export function brokenText(o: { rule: string; version: number; label?: string; field?: string; value?: unknown; given?: unknown }): string {
  const name = `「${o.label ?? o.rule}」（${o.rule} 版 ${o.version}）`;
  return o.field ? `${name}：${o.field} は規範では ${shown(o.value)}、渡された値は ${shown(o.given)}` : `${name}を満たしません`;
}

/** The day a claim is about, which picks each rule's version: the day it
 *  happened, or today (UTC) when it does not say. */
export const recordDay = (occurred: string | null | undefined, now = new Date()): string => occurred ?? now.toISOString().slice(0, 10);

/** The ledger's records, read once, when checking claims of these types
 *  reads them (claimReadsRecords: references, matches, rules over records;
 *  with `restating`, a side of a match), and the seq of the last one read. */
async function lookupFor(
  db: SupabaseClient, functionId: string, def: FunctionDefinition, typeKeys: Iterable<string>, restating = false,
): Promise<{ lookup: Lookup; after?: number }> {
  for (const key of new Set(typeKeys)) {
    if (claimReadsRecords(def, key) || (restating && isMatchSide(def, key))) {
      const rows = await readAllRows(db, functionId);
      return { lookup: ledgerLookup(rows, def), after: rows.length ? rows[rows.length - 1].seq : 0 };
    }
  }
  return { lookup: {} };
}

/** The rules applied to one claim about to be appended, and its references
 *  and matches checked, with the ledger read when they need it (the file
 *  intake uses this too). With `resolveNames`, a reference given as a name
 *  is first tied to the record it names (resolveReferences). */
export async function rulesForClaim(
  db: SupabaseClient, functionId: string, def: FunctionDefinition, type: TypeDef, fields: Record<string, unknown>,
  occurred: string | null | undefined, restates?: string | null,
  opts: { resolveNames?: boolean; allocations?: GivenLines; corrects?: Record<string, unknown> | null | Promise<Record<string, unknown> | null> } = {},
): Promise<RulesResult> {
  const read = await lookupFor(db, functionId, def, [type.key], !!restates);
  // Read alongside the ledger, not before it, so the check and the append stay as close as they were.
  const corrects = await opts.corrects;
  const lookup = lookupAround(read.lookup, { restates });
  const after = read.after === undefined ? {} : { after: read.after };
  let given = fields;
  if (opts.resolveNames) {
    const resolved = resolveReferences(def, type, fields, lookup);
    if (resolved.errors.length) return { fields, refused: [], problems: resolved.errors, ...after };
    given = resolved.fields;
  }
  const ruled = applyRules(def, type, given, recordDay(occurred), lookup, corrects);
  const split = allocateClaim(def, type, ruled.fields, recordDay(occurred), lookup, opts.allocations, ruled.norms?.read);
  return {
    ...ruled, ...(split.allocations.length ? { allocations: split.allocations } : {}),
    problems: [...claimProblems(def, type.key, ruled.fields, lookup, restates), ...split.problems], ...after,
  };
}

/**
 * Pure. A claim's references as the ledger can follow them: a value that
 * is the id of a standing record of the field's type stays; any other text
 * is read as that record's name — the one current record of the type with
 * a text field holding exactly it — and replaced by its id. A name that
 * matches no record, or more than one, is an error with the field. Used
 * where values come from outside (a statement's columns, a document read),
 * which name the party rather than give its id.
 */
export function resolveReferences(def: FunctionDefinition, type: TypeDef, fields: Record<string, unknown>, lookup: Lookup): { fields: Record<string, unknown>; errors: string[] } {
  const out = { ...fields };
  const errors: string[] = [];
  for (const f of type.fields) {
    const raw = fields[f.key];
    if (f.type !== "ref" || typeof raw !== "string" || !raw.trim() || !lookup.record || !lookup.records) continue;
    const standing = lookup.record(raw.trim());
    if (standing && standing.type === f.ref) { out[f.key] = raw.trim(); continue; }
    const target = def.types.find((t) => t.key === f.ref);
    const names = (target?.fields ?? []).filter((x) => x.type === "text").map((x) => x.key);
    const hits = lookup.records(f.ref ?? "").filter((r) => names.some((n) => typeof r.fields[n] === "string" && (r.fields[n] as string).trim() === raw.trim()));
    if (hits.length === 1) out[f.key] = hits[0].id;
    else if (!hits.length) errors.push(`項目「${f.key}」の「${raw}」に当たる型「${f.ref}」の記録がありません。先にその記録を入れるか、id で渡してください`);
    else errors.push(`項目「${f.key}」の「${raw}」に当たる型「${f.ref}」の記録が ${hits.length} 件あり、一つに決められません。id で渡してください`);
  }
  return { fields: out, errors };
}

const refusalOf = (ruled: Pick<RulesResult, "refused" | "problems">): string => [
  ...(ruled.refused.length ? [`規範に反するため、入れていません。\n${ruled.refused.map((o) => `- ${brokenText(o)}`).join("\n")}`] : []),
  ...(ruled.problems.length ? [`参照・対応・配分が台帳と合わないため、入れていません。\n${ruled.problems.map((p) => `- ${p}`).join("\n")}`] : []),
].join("\n");
const refuses = (ruled: Pick<RulesResult, "refused" | "problems">) => ruled.refused.length > 0 || ruled.problems.length > 0;

/** Whether a claim stands confirmed — its last step confirmed, not reversed —
 *  so a claim restating it is a proposed correction (20270215090000). */
async function standsConfirmed(db: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await db.from("sustainment_records").select("action, final").eq("target_id", id);
  if (error) throw error;
  const rows = (data ?? []) as { action: string; final: boolean | null }[];
  return rows.some((r) => r.action === "confirm" && r.final !== false) && !rows.some((r) => r.action === "reverse");
}

/** A proposal's answer says what it is: the confirmed record stands until it is confirmed. */
function proposed(done: ToolResult, original: string | undefined): ToolResult {
  if (!done.ok || !original) return done;
  return {
    ...done,
    data: {
      ...(done.data as Record<string, unknown>), proposes: original,
      proposal: `記録 ${original} は確定済みのため、訂正の提案として入れました。元の記録は、この提案が確認の流れの最後の段階まで確定するまで今の記録のまま残り（射影・規範・対応・締めは元の値を読む）、確定したときに台帳が元の記録を打ち消してこの記録に置き換えます。却下（打ち消し）すれば元の記録はそのままです。`,
    },
  };
}

/** An append's answer with the fields as stored and what the rules made of them. */
function withRules(done: ToolResult, ruled: RulesResult): ToolResult {
  if (!done.ok) return done;
  return { ...done, data: { ...(done.data as Record<string, unknown>), fields: ruled.fields, ...(ruled.norms ? { norms: ruled.norms } : {}) } };
}

/** How many of an intake's broken and unevaluated rules an answer lists. */
const MAX_RULE_NOTES = 50;

/**
 * Pure. The rules applied to each record an intake is about to append, in
 * place: filled fields and evidence go on the records. A row the ledger
 * already has (`present`: its intake and row key) is left alone, as the
 * append skips it. A rule that reads a whole type counts the intake's other
 * new rows too. A reference read as a name is tied to the record it names
 * first (resolveReferences), and references and matches are checked as an
 * assert checks them (claimProblems), the intake's other new matches
 * counted. What a refusing rule broke, a name tied to no record and a
 * reference or match that does not fit come back as lines, and then
 * nothing is taken in.
 */
export function ruleIntake(
  def: FunctionDefinition, records: NewRecord[], lookup: Lookup, present: ReadonlySet<string>, now = new Date(),
  /** The rows going in as proposed corrections of confirmed records (intakeChanges), with those records' fields. */
  proposals?: ReadonlyMap<NewRecord, Record<string, unknown>>,
) {
  const refused: string[] = [];
  let derived = 0;
  let kept = 0;
  let any = false;
  const broken: (RulesEvidence["broken"][number] & { record: number })[] = [];
  const unevaluated: (RulesEvidence["unevaluated"][number] & { record: number })[] = [];
  const fresh = records.map((rec, i) => ({ rec, i })).filter(({ rec }) => !present.has(`${rec.intake_key}\u0000${rec.row_key}`));
  // The new rows, built once; each row's rules see the others (as read, or
  // as the rules already filled the rows before it). Built only when a rule
  // reads a whole type, which is when the lookup offers records.
  const alongside = lookup.records
    ? fresh.filter((o) => o.rec.type_key && !proposals?.has(o.rec)).map((o) => ({ type: o.rec.type_key!, id: `row:${o.i + 1}`, get fields() { return o.rec.fields ?? {}; } }))
    : [];
  // The rows' corrections (intakeChanges) leave the records they restate
  // behind, for every row's rules: the new claims stand in their place. A
  // proposal does not: its confirmed record stands until it is confirmed,
  // and the other rows count that record, not the proposal.
  const leaving = new Set(fresh.flatMap(({ rec }) => (rec.action === "assert" && rec.target_id && !proposals?.has(rec) ? [rec.target_id] : [])));
  const without: Lookup = leaving.size && lookup.records
    ? { record: lookup.record, proposals: lookup.proposals, records: (t) => lookup.records!(t).filter((r) => !leaving.has(r.id) && !leaving.has(splitOf(r.id)?.id ?? "")) }
    : lookup;
  const around = (self: string, restates?: string): Lookup => (without.records ? lookupAround(without, { alongside, self, restates }) : without);
  for (const { rec, i } of fresh) {
    const type = rec.action === "assert" ? def.types.find((t) => t.key === rec.type_key) : undefined;
    if (!type) continue;
    // A reference read from a column names its record; it is tied to it
    // before the rules read it.
    const resolved = resolveReferences(def, type, rec.fields ?? {}, lookup);
    if (resolved.errors.length) {
      for (const e of resolved.errors) refused.push(`取り込んだ ${i + 1} 件目：${e}`);
      continue;
    }
    rec.fields = resolved.fields;
    const ruled = applyRules(def, type, rec.fields, recordDay(rec.occurred_on, now), around(`row:${i + 1}`, rec.target_id), proposals?.get(rec));
    for (const p of claimProblems(def, type.key, ruled.fields, around(`row:${i + 1}`, rec.target_id), rec.target_id)) refused.push(`取り込んだ ${i + 1} 件目：${p}`);
    if (ruled.route) {
      rec.route = ruled.route.steps;
      rec.evidence = { ...(rec.evidence ?? {}), route: ruled.route };
    }
    // The row split into its lines, from the fields as the rules filled them;
    // a row restating a record someone split by hand is split as they gave it.
    const split = allocateClaim(def, type, ruled.fields, recordDay(rec.occurred_on, now), around(`row:${i + 1}`, rec.target_id), handSplit(def, type, rec.evidence), ruled.norms?.read);
    for (const p of split.problems) refused.push(`取り込んだ ${i + 1} 件目：${p}`);
    const evidence = { ...(rec.evidence ?? {}) };
    const carried = "allocations" in evidence;
    delete evidence.allocations;
    if (split.allocations.length) {
      rec.fields = ruled.fields;
      rec.evidence = { ...evidence, allocations: split.allocations };
    } else if (carried) rec.evidence = evidence;
    if (!ruled.norms) continue;
    any = true;
    for (const o of ruled.refused) refused.push(`取り込んだ ${i + 1} 件目：${brokenText(o)}`);
    rec.fields = ruled.fields;
    rec.evidence = { ...(rec.evidence ?? {}), norms: ruled.norms };
    derived += ruled.norms.derived.length;
    kept += ruled.norms.kept.length;
    for (const b of ruled.norms.broken) if (broken.length < MAX_RULE_NOTES) broken.push({ record: i + 1, ...b });
    for (const u of ruled.norms.unevaluated) if (unevaluated.length < MAX_RULE_NOTES) unevaluated.push({ record: i + 1, ...u });
  }
  return { refused, norms: any ? { derived, kept, broken, unevaluated } : undefined };
}

/** ruleIntake with what it reads from the ledger: the records, when a rule,
 *  a reference or a match reads them, and the rows of these intakes already
 *  in. Nothing is read when the types coming in have none of these. */
async function ingestRules(
  db: SupabaseClient, functionId: string, def: FunctionDefinition, records: NewRecord[], proposals?: ReadonlyMap<NewRecord, Record<string, unknown>>,
): Promise<ReturnType<typeof ruleIntake> & { after?: number }> {
  const types = new Set(records.map((r) => r.type_key ?? ""));
  const ruled = def.norms.some((n) => n.on !== undefined && types.has(n.on) && n.expr !== undefined)
    || [...types].some((t) => approvalOf(def, t)?.steps.some((s) => s.when !== undefined) || allocationsOf(def, t).length > 0);
  const restating = records.some((r) => r.action === "assert" && r.target_id);
  if (!ruled && ![...types].some((t) => claimReadsRecords(def, t) || (restating && isMatchSide(def, t)))) return { refused: [], norms: undefined };
  const present = new Set<string>();
  for (const intake of new Set(records.flatMap((r) => (r.intake_key ? [r.intake_key] : [])))) {
    for (let from = 0; ; ) {
      const { data, error } = await db.from("sustainment_records").select("row_key")
        .eq("function_id", functionId).eq("intake_key", intake).order("seq", { ascending: true }).range(from, from + 999);
      if (error) throw error;
      const rows = (data ?? []) as { row_key: string | null }[];
      for (const r of rows) present.add(`${intake}\u0000${r.row_key}`);
      if (rows.length < 1000) break;
      from += rows.length;
    }
  }
  const read = await lookupFor(db, functionId, def, types, restating);
  return { ...ruleIntake(def, records, read.lookup, present, undefined, proposals), ...(read.after === undefined ? {} : { after: read.after }) };
}

/** How many changed rows an intake's answer lists. */
const MAX_CHANGED = 50;

/** intakeChanges with what it reads: the ledger and the closed periods,
 *  read only when a row's key is already in, with the seq of the last
 *  record read (the append refuses when one came in since). */
async function changesAgainstLedger(
  db: SupabaseClient, functionId: string, def: FunctionDefinition, intakeKey: string, records: NewRecord[], note?: string,
): Promise<{ records: NewRecord[]; changed: ChangedRow[]; proposals?: Map<NewRecord, Record<string, unknown>>; after?: number }> {
  const keys = new Set(records.flatMap((r) => (r.row_key ? [r.row_key] : [])));
  let seen = false;
  for (let from = 0; !seen; ) {
    const { data, error } = await db.from("sustainment_records").select("row_key")
      .eq("function_id", functionId).eq("intake_key", intakeKey).eq("source", "intake").order("seq", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as { row_key: string | null }[];
    seen = rows.some((r) => r.row_key !== null && keys.has(r.row_key));
    if (rows.length < 1000) break;
    from += rows.length;
  }
  if (!seen) return { records, changed: [] };
  const ledger = await readAllRows(db, functionId);
  const out = intakeChanges(def, intakeKey, records, ledger, await readClosings(db, functionId), { note });
  return { ...out, after: ledger.length ? ledger[ledger.length - 1].seq : 0 };
}

/** Pure. The fields a correction starts from: the original's, without the
 *  ones a rule filled (they are worked out again from the corrected
 *  values), with the given ones on top. */
export function correctedFields(target: Pick<LedgerRow, "fields" | "evidence">, given: Record<string, unknown>): Record<string, unknown> {
  const base = { ...(target.fields ?? {}) };
  const derived: unknown = (target.evidence as { norms?: { derived?: unknown } } | null | undefined)?.norms?.derived;
  for (const d of Array.isArray(derived) ? derived as { field?: unknown }[] : []) {
    if (d && typeof d.field === "string" && !(d.field in given)) delete base[d.field];
  }
  return { ...base, ...given };
}

/** Pure. Every record about the same thing as `id`, in the order recorded:
 *  the first claim it restates back to, the claims restating it, and each
 *  one's confirmation and reversal. */
export function historyOf(rows: readonly LedgerRow[], id: string): LedgerRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let root = byId.get(id);
  if (!root) return [];
  if (root.action !== "assert" && root.target_id) root = byId.get(root.target_id) ?? root;
  for (let guard = 0; root.target_id && guard < rows.length; guard++) root = byId.get(root.target_id) ?? root;
  const keep = new Set([root.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!keep.has(r.id) && r.target_id && keep.has(r.target_id)) { keep.add(r.id); grew = true; }
  }
  return rows.filter((r) => keep.has(r.id)).sort((a, b) => a.seq - b.seq);
}

/** Pure. Each row's line: the first claim its claim restates back to (a
 *  confirmation's and a reversal's, that of the claim they act on). */
export function lineRootsOf(rows: readonly LedgerRow[]): Map<string, string> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const roots = new Map<string, string>();
  const rootOf = (r: LedgerRow): string => {
    const known = roots.get(r.id);
    if (known) return known;
    const path: LedgerRow[] = [];
    let at: LedgerRow = r;
    for (let guard = 0; guard <= rows.length; guard++) {
      const hit = roots.get(at.id);
      if (hit) { for (const p of path) roots.set(p.id, hit); return hit; }
      path.push(at);
      const up = at.target_id ? byId.get(at.target_id) : undefined;
      if (!up) break;
      at = up;
    }
    for (const p of path) roots.set(p.id, at.id);
    return at.id;
  };
  for (const r of rows) rootOf(r);
  return roots;
}

/** One row of a subject's history: a ledger row, the line it belongs to
 *  (the first claim), that line's type, and the link of the subject that
 *  tied the line to it (1 for the first of `related`; null for the
 *  subject's own record). */
export type SubjectHistoryRow = LedgerRow & { line: string; type: string | null; tie: number | null };

export interface SubjectHistory {
  subject: string;
  /** The records the history reads: each line's first claim, its type, the
   *  claim now standing in it (null when the line was reversed), and the
   *  link that tied it. */
  records: { id: string; type: string; current: string | null; tie: number | null }[];
  history: SubjectHistoryRow[];
}

/** A value ties two records only when it is there: an empty field ties nothing. */
function ties(field: FieldDef | undefined, a: unknown, b: unknown): boolean {
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim());
  if (empty(a) || empty(b)) return false;
  if (typeof a === "string" && typeof b === "string") return a.trim() === b.trim();
  return sameValue(field, a, b);
}

/**
 * Pure. The history of a subject of the definition (definition `subjects`):
 * every row of its record's line and of the lines tied to it, in the order
 * recorded. `pick` names the subject's record (any row of its line, or a
 * line of its allocation) or the values of its `by` fields. A line is tied
 * when any of its claims equals, on every field of a link's `on`, any claim
 * of a line already reached of the link's `of` type, so a record found by
 * a number it was later corrected to is still found, and a reversed record
 * stays in the history with its reversal.
 */
export function subjectHistory(
  def: FunctionDefinition, rows: readonly LedgerRow[], subjectKey: string | undefined,
  pick: { id?: string; value?: unknown },
): SubjectHistory | { error: string } {
  if (!def.subjects.length) return { error: "定義書に対象（subjects）がありません。対象の型と、つながる記録の型と項目を書いてください" };
  const keys = def.subjects.map((s) => s.key).join(", ");
  if (subjectKey === undefined && def.subjects.length > 1) return { error: `対象（subject）を渡してください。ある対象: ${keys}` };
  const subject = subjectKey === undefined ? def.subjects[0] : def.subjects.find((s) => s.key === subjectKey);
  if (!subject) return { error: `対象「${subjectKey}」は定義書にありません。ある対象: ${keys}` };
  const typeDef = def.types.find((t) => t.key === subject.type);
  if (!typeDef) return { error: `対象「${subject.key}」の型「${subject.type}」が定義書にありません` };

  const roots = lineRootsOf(rows);
  const claimsOf = new Map<string, LedgerRow[]>();
  for (const r of rows) {
    if (r.action !== "assert") continue;
    const root = roots.get(r.id)!;
    claimsOf.set(root, [...(claimsOf.get(root) ?? []), r]);
  }
  const typeOfLine = (root: string) => claimsOf.get(root)?.[0]?.type_key ?? null;

  let mine: string[];
  if (pick.id !== undefined) {
    const id = splitOf(pick.id)?.id ?? pick.id;
    const root = roots.get(id);
    if (!root) return { error: `記録 ${pick.id} はこの機能の台帳にありません` };
    if (typeOfLine(root) !== subject.type) return { error: `記録 ${pick.id} は型「${typeOfLine(root)}」の記録で、対象「${subject.key}」の型「${subject.type}」ではありません` };
    mine = [root];
  } else {
    const by = subject.by ?? [];
    if (!by.length) return { error: `対象「${subject.key}」は定義書に名指す項目（by）がないので、記録の UUID（record）で渡してください` };
    // Several fields come as an object, or as its JSON over a query string.
    let raw = pick.value;
    if (typeof raw === "string" && by.length > 1 && raw.trim().startsWith("{")) {
      try { raw = JSON.parse(raw); } catch { raw = null; }
    }
    const given = typeof raw === "string" || typeof raw === "number" ? (by.length === 1 ? { [by[0]]: raw } : null)
      : raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
    if (!given) return { error: `value は ${by.length === 1 ? `「${by[0]}」の値か、` : ""}項目 → 値（${by.join("・")}）で渡してください` };
    const missing = by.filter((f) => given[f] === undefined);
    if (missing.length) return { error: `value に ${missing.join("・")} がありません。対象「${subject.key}」は ${by.join("・")} で名指します` };
    const fields = new Map(typeDef.fields.map((f) => [f.key, f]));
    mine = [...claimsOf.entries()]
      .filter(([root, claims]) => typeOfLine(root) === subject.type
        && claims.some((c) => by.every((f) => ties(fields.get(f), (c.fields ?? {})[f], given[f]))))
      .map(([root]) => root);
    if (!mine.length) return { error: `対象「${subject.key}」で ${by.map((f) => `${f} = ${JSON.stringify(given[f])}`).join("・")} の記録は台帳にありません` };
  }

  const tie = new Map<string, number | null>(mine.map((root) => [root, null]));
  const reached = new Map<string, string[]>([[subject.type, mine]]);
  subject.related.forEach((link, i) => {
    const mineType = def.types.find((t) => t.key === link.type);
    const ofType = def.types.find((t) => t.key === (link.of ?? subject.type));
    const from = reached.get(link.of ?? subject.type) ?? [];
    if (!mineType || !ofType || !from.length) return;
    const pairs = Object.entries(link.on);
    if (!pairs.length) return;
    const fromClaims = from.map((root) => ({ ids: new Set((claimsOf.get(root) ?? []).map((c) => c.id)), claims: claimsOf.get(root) ?? [] }));
    for (const [root, claims] of claimsOf) {
      if (tie.has(root) || typeOfLine(root) !== link.type) continue;
      const hit = claims.some((c) => fromClaims.some((o) => o.claims.some((oc) => pairs.every(([field, other]) => {
        const v = (c.fields ?? {})[field];
        if (other === SUBJECT_ID) return typeof v === "string" && o.ids.has(splitOf(v)?.id ?? v);
        return ties(mineType.fields.find((f) => f.key === field), v, (oc.fields ?? {})[other]);
      }))));
      if (!hit) continue;
      tie.set(root, i + 1);
      reached.set(link.type, [...(reached.get(link.type) ?? []), root]);
    }
  });

  const current = new Map(claimViews(rows).filter((v) => v.current).map((v) => [roots.get(v.id)!, v.id]));
  const order = [...tie.keys()].sort((a, b) => (claimsOf.get(a)![0].seq - claimsOf.get(b)![0].seq));
  return {
    subject: subject.key,
    records: order.map((root) => ({ id: root, type: typeOfLine(root)!, current: current.get(root) ?? null, tie: tie.get(root) ?? null })),
    history: rows.filter((r) => tie.has(roots.get(r.id)!)).sort((a, b) => a.seq - b.seq)
      .map((r) => ({ ...r, line: roots.get(r.id)!, type: typeOfLine(roots.get(r.id)!), tie: tie.get(roots.get(r.id)!) ?? null })),
  };
}

/** Pure. The rows recorded by the end of `day` (UTC): the ledger as it stood then. */
export function rowsAsOf(rows: readonly LedgerRow[], day: string): LedgerRow[] {
  const end = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
  return rows.filter((r) => Date.parse(r.recorded_at) < end);
}

/** One broken rule of a current record, as the ledger now stands. */
export interface LedgerException {
  id: string; type: string; stage: Stage;
  rule: string; version: number; label?: string;
  /** For a rule that fills a field: the field, the rule's value and the value the record gave. */
  field?: string; value?: unknown; given?: unknown;
  /** The day whose versions of the rules were used: the record's own. */
  day: string;
  fields: Record<string, unknown>;
}

/** The current records with their rules worked out again (reevaluate). */
export interface Reevaluation {
  /** The lookup reading each current record with its fields worked out again. */
  lookup: Required<Lookup>;
  /** The current records, in ledger order, with those fields. */
  records: {
    id: string; type: string; stage: Stage; day: string; fields: Record<string, unknown>;
    /** The first claim of its line (followed back through `restates`): the same id after a correction. */
    line: string;
  }[];
  exceptions: LedgerException[];
  unevaluated: { id: string; type: string; rule: string; version: number; field?: string; reason: string }[];
  /** False when working the records out again did not settle within its
   *  rounds (rules that read each other's filled fields back and forth). */
  settled: boolean;
}

/** The current records reevaluate works out again at most. */
export const MAX_REEVALUATED = 1_500;

/** Fields compared whatever order their keys are in. */
const sameFields = (a: Record<string, unknown> | undefined, b: Record<string, unknown>): boolean => {
  const stable = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  return !!a && stable(a) === stable(b);
};

/**
 * Pure. Each current record's rules worked out again against the ledger as
 * it stands now, as if the record were claimed again (PRODUCT.md principle
 * 9: the projection is made afresh, the claim's evidence stays its
 * history). What the rules filled when it was claimed (its
 * evidence.norms.derived) is left out and filled again; what the claim gave
 * is kept and checked. Each rule is in the version of the record's own day,
 * and a rule over its own type counts the other records, as a claim does.
 * A record's rules may read fields the rules of other records fill, so the
 * records are worked out again in rounds, each reading the last, until no
 * field changes. Every broken rule is an exception.
 *
 * "The other records" are all the current ones, those recorded after it
 * too: a rule over a running total (`qty + sum(others) <= limit`) reads the
 * whole total now, so a credit note recorded later clears an overrun, and
 * when the total is over, every record in it breaks the rule.
 *
 * A field a rule filled when it was claimed, whose rule the definition no
 * longer has, keeps the value it was claimed with.
 */
/**
 * Pure. Each claim's line: the first claim it restates back to. A
 * correction restates the claim it corrects, so the line stays the same id
 * however often the record is corrected.
 */
export function lineRoots(views: readonly { id: string; restates: string | null }[]): (id: string) => string {
  const byId = new Map(views.map((v) => [v.id, v]));
  const memo = new Map<string, string>();
  const rootOf = (id: string): string => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    // An allocation's line follows the record it splits: the same place in
    // the same allocation of a corrected record is the same line.
    const split = splitOf(id);
    if (split && byId.has(split.id)) {
      const root = lineId(rootOf(split.id), split.allocation, split.line);
      memo.set(id, root);
      return root;
    }
    let at = id;
    for (let guard = 0; guard <= views.length; guard++) {
      const up = byId.get(at)?.restates;
      if (!up || !byId.has(up)) break;
      at = up;
    }
    memo.set(id, at);
    return at;
  };
  return rootOf;
}

export function reevaluate(def: FunctionDefinition, rows: readonly LedgerRow[]): Reevaluation {
  const base = ledgerLookup(rows, def) as Required<Lookup>;
  const claims = claimViews(rows);
  // An allocation's lines are worked out again as records of their type,
  // their parts as the claim split them.
  const views = [...claims, ...allocatedViews(def, claims)];
  const current = views.filter((v) => v.current && v.type && def.types.some((t) => t.key === v.type));
  const lineOf = lineRoots(views);
  // A rule over a whole type reads every record for each record, so the
  // work grows with the square of the ledger; past this it is refused in
  // words rather than cut off by the runtime's time limit.
  if (current.length > MAX_REEVALUATED) {
    throw new Error(`今生きている記録が ${current.length} 件あり、規範を当て直せるのは ${MAX_REEVALUATED} 件までです。asOf で前の時点に絞ってください`);
  }
  const ruled = new Set(def.norms.filter((n) => n.on !== undefined && n.expr !== undefined).map((n) => n.on!));
  const fillable = new Set(def.norms.filter((n) => n.on !== undefined && n.expr !== undefined && n.derive !== undefined).map((n) => `${n.on}.${n.derive}`));
  // A type whose rules read only the record's own fields comes out the
  // same every round, so it is worked out once.
  const readsOthers = new Map([...ruled].map((t) => [t, rulesReadRecords(def, t)]));
  const given = new Map<string, Record<string, unknown>>();
  const dayFor = new Map<string, string>();
  for (const v of current) {
    const norms = (v.evidence as { norms?: RulesEvidence } | null)?.norms;
    const filled = new Set((norms?.derived ?? []).map((d) => d.field).filter((f) => fillable.has(`${v.type}.${f}`)));
    given.set(v.id, Object.fromEntries(Object.entries(v.fields).filter(([k]) => !filled.has(k))));
    dayFor.set(v.id, norms?.day ?? v.occurredOn ?? v.recordedAt.slice(0, 10));
  }
  const lookupOf = (now: Map<string, Record<string, unknown>>): Required<Lookup> => {
    // Each type's records read once per round, not once per rule that reads them.
    const byType = new Map<string, { id: string; fields: Record<string, unknown> }[]>();
    return {
      proposals: base.proposals,
      record: (id) => {
        const r = base.record(id);
        return r ? { ...r, fields: now.get(r.id) ?? r.fields } : null;
      },
      records: (type) => {
        let list = byType.get(type);
        if (!list) {
          list = base.records(type).map((r) => ({ ...r, fields: now.get(r.id) ?? r.fields }));
          byType.set(type, list);
        }
        return list;
      },
    };
  };
  let now = new Map(current.map((v) => [v.id, v.fields]));
  let outcomes = new Map<string, NormOutcome[]>();
  let settled = false;
  const rounds = Math.min(Math.max(def.types.length + 1, 2), 10);
  for (let round = 0; round < rounds && !settled; round++) {
    const lookup = lookupOf(now);
    const next = new Map(now);
    const seen = new Map(outcomes);
    settled = true;
    for (const v of current) {
      if (!ruled.has(v.type!) || (round > 0 && !readsOthers.get(v.type!))) continue;
      const ev = evaluateNorms(def, v.type!, given.get(v.id)!, { day: dayFor.get(v.id)!, ...lookupAround(lookup, { restates: v.id }) });
      seen.set(v.id, ev.outcomes);
      if (!sameFields(now.get(v.id), ev.fields)) settled = false;
      next.set(v.id, ev.fields);
    }
    now = next;
    outcomes = seen;
  }
  const records = current.map((v) => ({ id: v.id, type: v.type!, stage: v.stage, day: dayFor.get(v.id)!, fields: now.get(v.id)!, line: lineOf(v.id) }));
  const exceptions: LedgerException[] = [];
  const unevaluated: Reevaluation["unevaluated"] = [];
  for (const r of records) {
    for (const o of outcomes.get(r.id) ?? []) {
      const at = { id: r.id, type: r.type, rule: o.rule, version: o.version };
      if (o.status === "broken") {
        exceptions.push({
          ...at, stage: r.stage, ...(o.label ? { label: o.label } : {}),
          ...(o.field ? { field: o.field, value: o.value, given: o.given } : {}), day: r.day, fields: r.fields,
        });
      } else if (o.status === "unevaluated") {
        unevaluated.push({ ...at, ...(o.field ? { field: o.field } : {}), reason: (o.reason ?? "").slice(0, 300) });
      }
    }
  }
  return { lookup: lookupOf(now), records, exceptions, unevaluated, settled };
}

/**
 * Pure. What getSustainmentProjection returns: each match's sides with what
 * is left of each record (projectMatches), and a total grouped as asked
 * (totalsOf), over the current records — as the ledger stood at the end
 * of `asOf` when given. With `open`, the sides list only records with
 * something left; the sums still count them all. With `view` or
 * `exceptions`, the current records' rules are worked out again against
 * that ledger (reevaluate): `view` lists the definition's view for `day`
 * (`asOf` when not given, else today, UTC) over those records, and
 * `exceptions` lists every rule they now break.
 */
export function projectionOf(
  def: FunctionDefinition, rows: readonly LedgerRow[],
  opts: {
    match?: string; open?: boolean; asOf?: string; totals?: { type: string; sum: string; by?: string[] };
    view?: string; day?: string; exceptions?: boolean;
    /** A value for each of the view's parameters (views[].params). */
    params?: Readonly<Record<string, string>>;
    /** The function's closed periods, for a view's `closed` and `closed_now`. */
    closings?: readonly ClosingRow[];
  } = {},
  now = new Date(),
) {
  const standing = opts.asOf ? rowsAsOf(rows, opts.asOf) : rows;
  let viewed: (ViewResult & { closedFrom?: KeptPeriod }) | undefined;
  let exceptions: Pick<Reevaluation, "settled" | "exceptions" | "unevaluated"> | undefined;
  if (opts.view !== undefined || opts.exceptions) {
    const again = reevaluate(def, standing);
    if (opts.view !== undefined) {
      const viewDef = def.views.find((v) => v.key === opts.view);
      const problem = viewDef ? viewParamProblem(viewDef, opts.params) : null;
      if (problem) throw new Error(`射影「${opts.view}」の引数：${problem}`);
      const typeKey = viewDef?.type;
      const day = opts.day ?? opts.asOf ?? now.toISOString().slice(0, 10);
      const records = again.records.filter((r) => r.type === typeKey);
      const closings = opts.asOf ? (opts.closings ?? []).filter((c) => Date.parse(c.closed_at) < Date.parse(`${opts.asOf}T00:00:00Z`) + 86_400_000) : opts.closings ?? [];
      const closed = closedReader(def, opts.view, records, again.lookup, closings, day);
      viewed = viewRows(def, opts.view, records, { day, ...again.lookup }, { closed: closed?.read, params: opts.params });
      if (closed) viewed = { ...viewed, closedFrom: closed.from };
    }
    if (opts.exceptions) exceptions = { settled: again.settled, exceptions: again.exceptions, unevaluated: again.unevaluated };
  }
  const lookup = ledgerLookup(standing, def) as Required<Lookup>;
  const isOpen = (s: { left: { amount: string } | null }) => !s.left || !/^-?0(\.0+)?$/.test(s.left.amount);
  const matches = projectMatches(def, lookup, opts.match).map((p) => (opts.open
    ? { ...p, commitments: p.commitments.filter(isOpen), facts: p.facts.filter(isOpen) }
    : p));
  let totals;
  if (opts.totals) {
    try {
      totals = { ...opts.totals, groups: totalsOf(def, lookup, opts.totals) };
    } catch (e) {
      throw new Error(`totals を計算できません：${errorMessage(e)}`);
    }
  }
  return {
    ...(opts.asOf ? { asOf: opts.asOf } : {}), matches, ...(totals ? { totals } : {}),
    ...(viewed ? { view: viewed } : {}), ...(exceptions ? { exceptions } : {}),
  };
}

/**
 * Pure. View `view` for `day` as its export writes it (viewCsv), over the
 * ledger as it stood at the end of `asOf` when given. A day a closing kept
 * the view for (the last day of a closed period, closed by `asOf`) is
 * written from the rows the closing kept, so what went out for a closed
 * period goes out the same however the ledger changes later; any other day
 * is worked out from the ledger as projectionOf's view is. Throws, in
 * Japanese, on rows whose columns or condition could not be worked out:
 * what goes outside is never written with a gap in it.
 */
export function projectionCsv(
  def: FunctionDefinition, rows: readonly LedgerRow[],
  opts: { view: string; day?: string; asOf?: string; params?: Readonly<Record<string, string>>; closings?: readonly ClosingRow[] },
  now = new Date(),
): { view: string; day: string; params?: Record<string, string>; format: "csv"; rows: number; csv: string; keptBy?: KeptPeriod } {
  const view = def.views.find((v) => v.key === opts.view);
  if (!view) throw new Error(`射影「${opts.view}」は定義書にありません`);
  if (!view.export) throw new Error(`射影「${opts.view}」には書き出しの形（views[].export）がありません。定義書の射影に export を書いてください`);
  const day = opts.day ?? opts.asOf ?? now.toISOString().slice(0, 10);
  const asOf = opts.asOf;
  const closings = asOf ? (opts.closings ?? []).filter((c) => Date.parse(c.closed_at) < Date.parse(`${asOf}T00:00:00Z`) + 86_400_000) : opts.closings ?? [];
  const problem = viewParamProblem(view, opts.params);
  if (problem) throw new Error(`射影「${opts.view}」の引数：${problem}`);
  const params = opts.params && Object.keys(opts.params).length ? { params: { ...opts.params } } : {};
  // The top rows read the ledger the rows were worked out from (none for a
  // kept export: the check keeps its top rows off the records).
  const write = (kept: readonly Record<string, unknown>[], ctx?: Omit<NormContext, "day">) => {
    try {
      return viewCsv(def, opts.view, kept, day, { params: opts.params, ctx });
    } catch (e) {
      throw new Error(`射影「${opts.view}」を CSV にできません：${errorMessage(e)}`);
    }
  };
  for (const row of closings) {
    const kept = keptOf(row, opts.view);
    if (!kept || kept.day !== day) continue;
    return {
      view: opts.view, day, ...params, format: "csv", rows: kept.rows.length, csv: write(kept.rows.map((r) => r.kept)),
      keptBy: { closing: row.closing_key, from: row.period_from, to: row.period_to, day: kept.day },
    };
  }
  const again = reevaluate(def, asOf ? rowsAsOf(rows, asOf) : rows);
  const records = again.records.filter((r) => r.type === view.type);
  const closed = closedReader(def, opts.view, records, again.lookup, closings, day);
  const result = viewRows(def, opts.view, records, { day, ...again.lookup }, { kept: true, closed: closed?.read, params: opts.params });
  // The columns the export writes, and those its last rows read.
  const read = exportRowColumns(def, opts.view);
  const gaps = [
    ...result.undecided.map((u) => `記録 ${u.id} の条件（where）：${u.reason}`),
    ...result.rows.flatMap((r) => Object.entries(r.unevaluated ?? {})
      .filter(([column]) => read.has(column) || view.export!.columns.some((c) => c.column === column))
      .map(([column, reason]) => `記録 ${r.id} の列 ${column}：${reason}`)),
  ];
  if (gaps.length) {
    throw new Error(`射影「${opts.view}」の ${day} には計算できない所があるため、CSV にしません：${gaps.slice(0, 10).join("／")}${gaps.length > 10 ? ` ほか ${gaps.length - 10} 件` : ""}`);
  }
  return { view: opts.view, day, ...params, format: "csv", rows: result.rows.length, csv: write(result.rows.map((r) => r.kept ?? {}), again.lookup) };
}

// ── Closings ────────────────────────────────────────────────────────────────

/** A closed period, as sustainment_closings stores it. */
export interface ClosingRow {
  id: string; seq: number; function_id: string; closing_key: string;
  period_from: string; period_to: string;
  /** The types it froze, as the definition said when it closed. */
  types: string[];
  /** view key → what it kept (KeptView). */
  snapshot: Record<string, unknown>;
  /** The last record of the ledger it was worked out over. */
  ledger_seq: number | null;
  source: "person" | "ai"; closed_at: string; closed_by: string | null; agent: string | null; note: string | null;
}

/** A view's rows as a closing kept them: each column in kept form (keptValue). */
export interface KeptView {
  day: string;
  /** `id` is the record as it stood at the closing; `line` the first claim of its line, which a correction keeps. */
  rows: { id: string; line?: string; kept: Record<string, unknown> }[];
}
/** A record a view reads, with its line (Reevaluation.records). */
type LinedRecord = ViewRecord & { line?: string };
export interface KeptPeriod { closing: string; from: string; to: string; day: string }

/** Pure. The day a record is about, for closings: the day it occurred, else the day (UTC) it was recorded. */
export const closingDay = (occurred: string | null | undefined, recordedAt: string): string => occurred ?? recordedAt.slice(0, 10);

function keptOf(row: ClosingRow, view: string): KeptView | null {
  const raw = row.snapshot?.[view] as KeptView | undefined;
  return raw && typeof raw.day === "string" && Array.isArray(raw.rows) ? raw : null;
}

/** Pure. The closed period that last kept `view` and ended before `day`. */
export function lastKept(closings: readonly ClosingRow[], view: string, day: string): { row: ClosingRow; kept: KeptView } | null {
  let best: { row: ClosingRow; kept: KeptView } | null = null;
  for (const row of closings) {
    if (row.period_to >= day) continue;
    const kept = keptOf(row, view);
    if (kept && (!best || row.period_to > best.row.period_to)) best = { row, kept };
  }
  return best;
}

/**
 * Pure. `closed` and `closed_now` for view `view` read for `day`: the rows
 * the last period closed before it kept, and that period counted again from
 * `records` (the current records, worked out again). Null when no closed
 * period kept the view. Counting the closed period again reads the period
 * before it in turn, so a column over `closed` comes out as it did then.
 * Rows are matched by line, so a record corrected after the closing still
 * reads what the closing kept for it.
 */
export function closedReader(
  def: FunctionDefinition, view: string, records: readonly LinedRecord[], lookup: Lookup, closings: readonly ClosingRow[], day: string, depth = 0,
): { read: NonNullable<ViewOptions["closed"]>; from: KeptPeriod } | null {
  const last = lastKept(closings, view, day);
  if (!last || depth > 24) return null;
  const lineOf = new Map(records.map((r) => [r.id, r.line ?? r.id]));
  const line = (id: string) => lineOf.get(id) ?? id;
  const keptRows = new Map(last.kept.rows.map((r) => [r.line ?? r.id, r.kept]));
  const before = closedReader(def, view, records, lookup, closings, last.kept.day, depth + 1);
  const counted = viewRows(def, view, records, { day: last.kept.day, ...lookup }, { kept: true, closed: before?.read });
  const nowRows = new Map(counted.rows.map((r) => [line(r.id), r.kept ?? {}]));
  return {
    read: (id) => ({ closed: keptRows.get(line(id)) ?? {}, now: nowRows.get(line(id)) ?? {} }),
    from: { closing: last.row.closing_key, from: last.row.period_from, to: last.row.period_to, day: last.kept.day },
  };
}

/** Something a closing finds left in its period. */
export interface Outstanding { id: string; type: string; day: string; why: string; fields: Record<string, unknown> }

export interface ClosingCheck {
  /** Why the period cannot be closed at all (an unknown closing, an overlap). */
  problems: string[];
  /** What the closing's `requires` finds left in the period. */
  outstanding: Outstanding[];
  /** view key → its rows for the period's last day. */
  snapshot: Record<string, KeptView>;
  /** The last record it was worked out over. */
  ledgerSeq: number;
}

/**
 * Pure. What closing `key` over from–to finds, against the ledger as it
 * stands: the current records of its types whose day falls in the period,
 * those not confirmed (`requires: confirmed`) and those breaking a rule as
 * the ledger now stands (`requires: no_exceptions`), and the rows of the
 * views it keeps, read for the period's last day. A period that overlaps one
 * already closed under the same closing is refused.
 */
export function closingCheck(
  def: FunctionDefinition, rows: readonly LedgerRow[], closings: readonly ClosingRow[], key: string, from: string, to: string, now = new Date(),
): ClosingCheck {
  const ledgerSeq = rows.reduce((m, r) => Math.max(m, r.seq), 0);
  const empty = { outstanding: [], snapshot: {}, ledgerSeq };
  const closing = def.closings.find((c) => c.key === key);
  if (!closing) {
    const known = def.closings.map((c) => c.key);
    return { ...empty, problems: [`締め「${key}」は定義書にありません。${known.length ? `ある締め: ${known.join(", ")}` : "定義書の closings に締めを書いてください"}`] };
  }
  if (from > to) return { ...empty, problems: ["from は to より前の日にしてください"] };
  const today = now.toISOString().slice(0, 10);
  // The last day is over only once the next day (UTC) has begun.
  if (to >= today) return { ...empty, problems: [`${to} はまだ終わっていません。閉じられるのは終わった期間だけです（閉じた期間は取り消せません）`] };
  const overlap = closings.find((c) => c.closing_key === key && c.period_from <= to && from <= c.period_to);
  if (overlap) return { ...empty, problems: [`${overlap.period_from}〜${overlap.period_to} がすでに閉じていて、重なります`] };
  const types = new Set(closing.types);
  const views = claimViews(rows);
  const inPeriod = views.filter((v) => v.current && v.type && types.has(v.type))
    .map((v) => ({ v, day: closingDay(v.occurredOn, v.recordedAt) }))
    .filter(({ day }) => from <= day && day <= to);
  const outstanding: Outstanding[] = [];
  const needs = new Set(closing.requires ?? []);
  if (needs.has("confirmed")) {
    for (const { v, day } of inPeriod) {
      if (v.stage === "claim") outstanding.push({ id: v.id, type: v.type!, day, why: "確定されていない", fields: v.fields });
    }
    // A proposed correction waiting on a record of the period: closing it
    // would leave the proposal neither confirmable nor rejectable.
    const byId = new Map(views.map((v) => [v.id, v]));
    for (const v of views) {
      const original = v.proposes ? byId.get(v.proposes) : undefined;
      if (!original || v.stage !== "claim" || !v.type || !types.has(v.type)) continue;
      const days = [closingDay(v.occurredOn, v.recordedAt), closingDay(original.occurredOn, original.recordedAt)];
      const day = days.find((d) => from <= d && d <= to);
      if (day !== undefined) outstanding.push({ id: v.id, type: v.type, day, why: `確定済みの記録 ${original.id} の訂正の提案が確定を待っている`, fields: v.fields });
    }
  }
  const viewKeys = (closing.views ?? []).filter((k) => def.views.some((v) => v.key === k));
  const snapshot: Record<string, KeptView> = {};
  if (needs.has("no_exceptions") || viewKeys.length) {
    const again = reevaluate(def, rows);
    if (needs.has("no_exceptions")) {
      const days = new Map(inPeriod.map(({ v, day }) => [v.id, day]));
      // An allocation's line is in the period of the record it splits; it is
      // confirmed with that record, so only its rules are asked of it here.
      for (const r of again.records) {
        const split = splitOf(r.id);
        const day = split ? days.get(split.id) : undefined;
        if (day !== undefined) days.set(r.id, day);
      }
      for (const e of again.exceptions) {
        const day = days.get(e.id);
        if (day !== undefined) outstanding.push({ id: e.id, type: e.type, day, why: `規範に反している：${brokenText(e)}`, fields: e.fields });
      }
    }
    for (const k of viewKeys) {
      const typeKey = def.views.find((v) => v.key === k)!.type;
      const records = again.records.filter((r) => r.type === typeKey);
      // Kept as the projection shows it for that day: with the difference
      // from the period closed before it.
      const closed = closedReader(def, k, records, again.lookup, closings, to);
      const result = viewRows(def, k, records, { day: to, ...again.lookup }, { kept: true, closed: closed?.read });
      const lineOf = new Map(records.map((r) => [r.id, r.line]));
      snapshot[k] = { day: to, rows: result.rows.map((r) => ({ id: r.id, line: lineOf.get(r.id) ?? r.id, kept: r.kept ?? {} })) };
    }
  }
  return { problems: [], outstanding, snapshot, ledgerSeq };
}

/** Pure. A closing as the tools return it: what it kept, in the view's own form. */
export function closingView(row: ClosingRow) {
  const views = Object.fromEntries(Object.keys(row.snapshot ?? {}).flatMap((k) => {
    const kept = keptOf(row, k);
    return kept ? [[k, { day: kept.day, rows: kept.rows.map((r) => ({ id: r.id, columns: keptToView(r.kept) })) }]] : [];
  }));
  return {
    id: row.id, closing: row.closing_key, from: row.period_from, to: row.period_to, types: row.types,
    closedAt: row.closed_at, closedBy: row.closed_by, source: row.source, agent: row.agent, note: row.note, views,
  };
}

const outstandingText = (o: Outstanding) => `- ${o.type} ${o.id}（${o.day}）：${o.why}`;

// ── Tools ───────────────────────────────────────────────────────────────────

// Every write through these tools is an AI's — Clayware's from the panel,
// an outside one over MCP or a client over the API — on the authority of
// the person who connected it. So each record says so: source `ai`, the
// client's name as agent, and that person as recorded_by. The model does
// not choose what it is recorded as; a person's own confirmation is made
// by that person (source `person`), outside these tools.
const AS_AI = "ai" as const;
/** Whose record a write is: a person's, written on the app's own screens, or an AI's. */
const sourceOf = (actor?: BoardActor): RecordSource => (actor?.person ? "person" : AS_AI);
const FUNCTION_ID = { type: "string", description: "公開済みの機能の UUID（listSustainments の functions[].id）" };

const ALLOCATION_HINT = "型に配分（定義書の allocations）があれば、台帳が主張を区分の行に分け、元の記録の evidence.allocations（配分・使った規範の版・行ごとの項目と行の型の規範の結果）に残す。行の額の合計は元の額と 1 単位も違わない（合わなければ断る）。行は元の記録の一部で、元の記録と一緒に確認の流れを通り、確定し、打ち消される。射影・規範・合計からは、行は行の型の記録（id は <記録の id>:<配分>:<何行目>）として読める。";
const ALLOCATIONS_INPUT = {
  type: "object",
  description: "分け方を手で渡すとき：配分の key → 行の配列。各行は区分の行の型の項目 → 値（行の額か割合の項目。元の記録を指す項目は台帳が埋める）。行の額の合計は元の額と同じにする。省略すると定義書の式で分ける",
};

export const LEDGER_READ_TOOLS: ToolDef[] = [
  {
    name: "listSustainmentRecords",
    description: "公開済みの機能の台帳から、主張（assert）を記録した順に返す。各記録は stage（claim＝主張のまま / confirmed＝確定 / reversed＝打ち消し）、確定・打ち消しを誰がいつ何でしたか、言い直した記録（restates / restatedBy）、current（打ち消されておらず、生きている言い直しもない）、proposes（確定済みの記録の訂正の提案が確定を待っている間、その元の記録の id。提案は確定するまで current ではなく、元の記録が current のまま）を持つ。規範を当てた記録は evidence.norms に、使った版の日（day）、規範で埋めた項目（derived）、守った規範（kept）、反した規範（broken：規範の値と渡された値）、計算できなかった規範（unevaluated：理由）、規範の式が読んだ値の規範とその日の版（read：利率・割合など。版が改まった後でも、どの版で計算したかが分かる）を持つ。配分の行がどの版で計算されたかは、evidence.allocations の各配分の read（元の記録の read、行を分けた式が読んだもの、すべての行の規範が同じに読んだものを一度だけ）と、その行の norms.read（行ごとに違うものだけ。ないこともある）を合わせて読む。counts は段階ごとの件数。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        stage: { type: "string", enum: ["claim", "confirmed", "reversed"], description: "この段階だけ" },
        typeKey: { type: "string", description: "この型だけ" },
        current: { type: "boolean", description: "true なら今生きている記録だけ" },
        limit: { type: "number", description: "返す件数（既定 200、最大 1000）" },
        offset: { type: "number", description: "飛ばす件数" },
      },
      required: ["functionId"],
      additionalProperties: false,
    },
  },
  {
    name: "getSustainmentRecordHistory",
    description: "一つの記録の履歴を記録した順に返す：最初の主張、それを言い直した記録（AI の下書き・訂正の新しい記録・確定済みの記録の訂正の提案。提案は evidence.proposes）、それぞれの確定と打ち消し（提案の確定で台帳が書いた元の記録の打ち消しは evidence.accepts に提案の id）。誰が・いつ・何で（person / ai / intake と道具の名前）を持つ。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "記録の UUID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "getSustainmentSubjectHistory",
    description: "一つの対象（定義書の subjects：請求・購買の請求書・社員の一日など）の履歴を返す。対象の記録と、定義書の related で対象につながる記録（請求番号が同じ送付・通知・入金、当てはめを通した入金など）のすべての履歴の行（主張・言い直し・訂正の提案・確定の段階・打ち消し）を、記録した順に一つに並べる。各行は台帳の記録そのまま（誰が・いつ・何で〈person / ai / intake と道具の名前〉、取り込み口と行の鍵、起きた日、note、evidence）に、line（その行が属する記録の最初の主張の id）・type（その記録の型）・tie（その記録を対象に結んだ related の何番目か。対象自身は null）を足したもの。records は読んだ記録の一覧（最初の主張の id・型・今生きている主張の id〈打ち消されていれば null〉・tie）。対象は record（対象の型の記録の UUID。その記録の言い直し・確定・打ち消し・配分の行の id でもよい）か、value（定義書の by の項目の値。項目が一つなら値だけ、いくつかなら項目 → 値）で渡す。記録は、言い直す前後のどれかの主張の項目が related の on のとおり等しければつながる（空の項目はつながない）ので、訂正した記録や打ち消された記録も並ぶ。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        subject: { type: "string", description: "対象の key（定義書の subjects[].key）。定義書に対象が一つなら省略可" },
        record: { type: "string", description: "対象の型の記録の UUID（その記録の言い直し・確定・打ち消し・配分の行の id でもよい）。value とどちらか" },
        value: { description: "対象を名指す by の項目の値（項目が一つなら文字列、いくつかなら項目 → 値のオブジェクトか、その JSON の文字列）。record とどちらか" },
      },
      required: ["functionId"],
      additionalProperties: false,
    },
  },
  {
    name: "getSustainmentProjection",
    description: "台帳から出す値（射影）を返す。matches は定義書の対応（matches）ごとに、約束の側と事実の側の今生きている記録それぞれの額（whole）・対応で当てた額（matched）・残り（left）と、側ごとの残りの合計（left.commitments ＝例えば売掛の合計、left.facts ＝まだ何にも当てていない額）。打ち消された記録を指す対応は unresolved に並び、何も当てない。totalType と totalSum を渡すと、その型の今生きている記録を totalBy の項目で束ねて合計する（例：totalType=invoice・totalSum=withholding・totalBy=client,issued_on.year）。totalSum は金額・数量・数の項目か \"$left\"（対応の側としての残り）。totalBy の項目は、参照なら指す記録の id で束ね、client.name のように指す記録の項目へ進める。日付は .year / .month で年・月に束ねる。asOf（yyyy-MM-dd）を渡すと、その日の終わり（UTC）までに記録したものだけで計算する（その時点で台帳が言っていたこと）。view（定義書の views[].key）を渡すと、その型の今生きている記録のうち where が真のものを、列の式で計算して rows に返す（行は定義書の views[].order の順、なければ台帳の順。sums は金額・数量・数の列の合計、where を計算できない記録は undecided に理由つき。read は列と where の式が読んだ値の規範と day の版）。式の as_of は day（yyyy-MM-dd。省略時は asOf、なければ今日）、stage は claim / confirmed。引数（views[].params）を持つ射影は params でその値を渡し（研究費・荷主・事業所など、だれの報告かを人が指定する）、式は引数の名前でその値を読む。exceptions: true を渡すと、今生きている記録の規範を今の台帳で当て直し、反した規範を記録ごとに規範と版つきで exceptions に返す（計算できなかった規範は unevaluated）。view と exceptions では、主張の時点で規範が埋めた項目を外して当て直す（その記録の日の版で、同じ型のほかの今生きている記録を、後から入ったものも含めて数える）ので、後から入った記録（貸方票・入荷など）で値と判定が変わる。累計の規範（自分 + ほかの合計 ≤ 上限）は今の合計で判定するので、合計が上限を超えていればその合計に入る記録がすべて反する。主張の時点の判定は記録の evidence に残る。当て直せるのは今生きている記録が 1,500 件までの台帳。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        match: { type: "string", description: "この対応（matches[].key）だけ。省略時はすべて" },
        open: { type: "boolean", description: "true なら、残りが 0 でない記録だけを並べる（合計はすべての記録で計算する）" },
        totalType: { type: "string", description: "束ねた合計を出す型の key（totalSum と一緒に）" },
        totalSum: { type: "string", description: "合計する項目の key か \"$left\"（対応の側としての残り）" },
        totalBy: { type: "string", description: "束ねる項目をカンマで区切って（例：client,issued_on.year）。省略時は全体で一つ" },
        asOf: { type: "string", description: "この日の終わり（UTC）の時点で（yyyy-MM-dd）" },
        view: { type: "string", description: "この射影（定義書の views[].key）の行を返す" },
        day: { type: "string", description: "射影の基準の日（yyyy-MM-dd。式の as_of）。省略時は asOf、なければ今日" },
        params: { type: "object", description: "射影の引数（定義書の views[].params）の値：引数の名前 → 値（例 {\"proj\": \"P-C1\", \"period\": \"2026-12\"}）。REST の query のように文字で渡すときは JSON か proj=P-C1,period=2026-12（CLI の --params は JSON で渡す）。射影の引数はすべて渡し、ない引数は渡さない（view と一緒に）" },
        exceptions: { type: "boolean", description: "true なら、今の台帳で規範を当て直した例外の一覧を返す" },
        format: { type: "string", enum: ["json", "csv"], description: "csv なら、view の行を定義書の views[].export の形（外の列名・列の並び・桁・合計の行）の CSV（行は views[].order の順。export.before があれば列の名前の行の上にその行を置く） にして csv に返す（view と day・asOf・params だけと一緒に）。閉じた期間の最後の日は、締めが残した行から書く。計算できない列や行があれば断る" },
      },
      required: ["functionId"],
      additionalProperties: false,
    },
  },
  {
    name: "listSustainmentClosings",
    description: "機能の閉じた期間（締め）を閉じた順に返す。各締めは定義書の締めの key（closing）、期間（from・to、両端を含む）、凍らせた型（types）、閉じた人といつ・何で（person / ai）、閉じた時点で残した射影の行（views：射影の key → 基準の日 day と rows）を持つ。残した行は後から台帳が変わっても変わらない。閉じた期間の後に分かった変更は、射影の式の closed（閉じた時点の値）と closed_now（同じ期間を今の台帳で数え直した値）で読む。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        closing: { type: "string", description: "この締め（定義書の closings[].key）だけ" },
      },
      required: ["functionId"],
      additionalProperties: false,
    },
  },
];

export const LEDGER_WRITE_TOOLS: ToolDef[] = [
  {
    name: "ingestSustainmentRecords",
    description: "明細などを、機能の定義書の取り込み口（intakes）で読み替えて、行ごとに主張として台帳に入れる。列の読み替え・金額の通貨・小数点・日付の書式・行を見分ける項目（row_key）は取り込み口の宣言に従う。同じ行（取り込み口・row_key の値・同じ値の何番目か）がすでにあれば入れないので、同じ CSV を二度入れても増えない（skipped）。同じ行で、取り込み口が読む項目の値が、取り込み口がその行に前に送った値と違う行（書き方だけ違う同じ数は同じ）は、元の仕組みが出し直した行として答えの changed（何行目・行の鍵・今の記録の id・違った項目の前と後）に並ぶ。人が後から直した記録は、同じ CSV をもう一度入れても戻らない。取り込み口の on_change が restate なら、その行は今の記録（訂正・言い直しを辿った先）の訂正（打ち消しと、取り込み口からの言い直しの主張。行の鍵に版 @2・@3… を付ける）として入り（restated、changed の restatedAs）、今の記録が確定済みなら打ち消さずに訂正の提案（言い直しの主張だけ）として入り（proposed、changed の proposed。確認の流れで確定したときに元の記録が打ち消される）、今の記録か新しい主張の日が閉じた期間に入る行は訂正せず changed の refused に理由を返す。skip（既定）なら入れない。読めない行が一つでもあれば何も入れず、行と理由を返す。各行には型の規範を、その行の起きた日（なければ今日）に有効な版で当てる（assertSustainmentRecord と同じ）。refuse の規範に反する行が一つでもあれば何も入れない。答えの norms は、埋めた項目と守った規範の数、反した規範と計算できなかった規範（何件目か）。機能は公開済みであること。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        intake: { type: "string", description: "取り込み口の key（定義書の intakes[].key）" },
        csv: { type: "string", description: "1 行目が見出しの CSV の本文。rows とどちらか" },
        rows: { type: "array", items: { type: "object" }, description: "列の名前 → 値 の行の配列。csv とどちらか" },
        note: { type: "string", description: "取り込み元の説明（例：ファイル名）。各記録に残る" },
      },
      required: ["functionId", "intake"],
      additionalProperties: false,
    },
  },
  {
    name: "assertSustainmentRecord",
    description: "公開済みの機能の台帳に、型の一つの記録を主張として入れる。記録は AI の主張（source: ai）として、接続した本人と道具の名前つきで残る。前の主張を言い直すとき（取り込んだ行に区分を足す下書きなど）は restates にその id を渡す（同じ型だけ）。確定済みの記録を言い直す主張は訂正の提案になり、確定するまで元の記録が今の記録のまま残る（correctSustainmentRecord と同じ）。確定は confirmSustainmentRecord で別の記録として足す。定義書の規範のうち、その型のもの（on）を、occurredOn（なければ今日）に有効な版で当てる：derive の規範は、渡されていない項目を式の値で埋め、渡された値が式の値と違えば反したとする。derive のない規範は式が true かを確かめる。反した規範は記録を入れたうえで答えの norms.broken と記録の evidence.norms に残る。refuse: true の規範に反した主張は入れずに断る。答えの fields は埋めた後の項目。型の確認の流れに条件（when）のある段階があれば、埋めた後の項目で通る段階を決め、記録の evidence.route（段階・条件ごとの真偽・計算できなかった理由）に残す。言い直し・訂正の新しい記録は、その項目で決め直す。" + ALLOCATION_HINT,
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        typeKey: { type: "string", description: "型の key（定義書の types[].key）" },
        fields: { type: "object", description: "項目の key → 値。金額は { amount: \"1200\", currency: \"XXX\" }、日付は yyyy-MM-dd" },
        occurredOn: { type: "string", description: "起きた日（yyyy-MM-dd）" },
        restates: { type: "string", description: "言い直す主張の UUID（省略可）" },
        note: { type: "string", description: "主張の根拠・補足メモ（省略可）" },
        allocations: ALLOCATIONS_INPUT,
      },
      required: ["functionId", "typeKey", "fields"],
      additionalProperties: false,
    },
  },
  {
    name: "confirmSustainmentRecord",
    description: "主張を確定する。確定は新しい記録として足され、誰の権限で・いつ・どの道具で（AI として）したかを持つ。型に確認の流れ（定義書の approvals）があれば、その主張が通る段階（条件 when のある段階は、主張の時点の項目で決まり evidence.route に残る）のうち次の段階を確定する。段階で断られたときは、通る段階と条件の結果も返す。AI が確定できるのは ai: true の段階で、接続した本人がその段階を確定できる人のときだけ。主張が規範どおりで確信があるときに使う。それ以外の段階は確定する人の Inbox に確認待ちが出ているので、その人が画面で確定する。段階に not_by: [\"claimant\"] があれば、主張を出した人（その人の Agent を含む）はその段階を確定できない。打ち消された主張と、確定済みの主張は確定できない。確定済みの記録の訂正の提案は、最後の段階が確定したときに台帳が元の記録を打ち消し、提案が今の記録になる（元の記録が先に打ち消されていれば確定できない）。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "主張の UUID" }, note: { type: "string", description: "確定の根拠" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "reverseSustainmentRecord",
    description: "主張を打ち消す（確定済みでもよい）。元の記録は消えず、打ち消しが新しい記録として足される。型に確認の流れ（定義書の approvals）があり、まだ確定していない主張の打ち消しは、その主張が待っている段階の判断（却下）になる：その段階を確定できる人だけができ、AI は ai: true の段階で、接続した本人がその段階の人のときだけ。理由（note）が要る。却下は記録の evidence.rejection（確認の流れ・段階・通る段階の何番目か・段階の名前）に残り、履歴と一覧の reversed.rejection で読める。断られたときは、通る段階と条件の結果も返す。直した値を入れ直すなら correctSustainmentRecord を使う（訂正は却下ではなく、新しい主張が同じ確認の流れを通る）。確定済みの記録の訂正の提案を打ち消すと、その段階の却下になり、元の記録はそのまま残る。確定済みの記録の打ち消しは、型の確認の流れに reversal（打ち消せる人：role・workers・ai、理由が要るか：reason）があれば、そこに書かれた人だけができ、AI は reversal に ai: true があり接続した本人がその人のときだけ、reason: true なら理由（note）が要る。どの reversal として打ち消したかは evidence.reversal（確認の流れ・名前）に残り、履歴と一覧の reversed.reversal で読める。reversal のない型の確定済みの記録は、今までどおり打ち消せる。",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "主張の UUID" }, note: { type: "string", description: "打ち消す理由。確認の流れで待っている主張の却下と、reversal に reason: true のある確定済みの記録の打ち消しでは必須" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "correctSustainmentRecord",
    description: "記録を訂正する：元の主張を打ち消し、直した値の新しい主張を、元を言い直す記録として一度に足す。fields は元の項目に重ねる（null で消す）。元の記録・打ち消し・新しい記録が履歴に残る。新しい記録は主張なので、必要なら確定する。元の記録が確定済みなら、打ち消さずに訂正の提案（新しい主張だけ。evidence.proposes）として入れる：提案が確認の流れの最後の段階まで確定したときに台帳が元の記録を打ち消し（evidence.accepts）、提案が今の記録になる。それまでは元の記録が今の記録のまま（射影・規範・対応・締めは元の値を読む）で、却下すれば元のまま。確認の流れの段階の条件（when）は corrects（確定済みの記録の訂正の提案なら true）と was.<項目>（元の記録の項目）を読めるので、訂正だけを別の人に回せる。確定を待っている提案は訂正できない（却下して出し直す）。答えの proposes は提案が直す元の記録の id。規範で埋めていた項目は、直した値から計算し直す（fields で渡した項目はそのまま）。型に配分（allocations）があれば、行も直した値から分け直す。分け方そのものを変える（上限を超えた分を別の資金に回す、付け替える）ときは allocations に行を渡す：その行が元の記録の一部として訂正に入り、元の記録と同じ確認の流れを通り、履歴に並ぶ。人が渡した分け方は、次の訂正で allocations を渡し直すまでそのまま残る。行の id（<記録の id>:<配分>:<何行目>）を渡すと、元の記録を訂正するよう断る。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "訂正する主張の UUID" },
        fields: { type: "object", description: "直す項目だけ。null で消す" },
        occurredOn: { type: "string", description: "起きた日を直すとき（yyyy-MM-dd）" },
        note: { type: "string", description: "訂正の理由" },
        allocations: ALLOCATIONS_INPUT,
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "closeSustainmentPeriod",
    description: "定義書の締め（closings）で、機能の期間 from〜to（両端を含む）を閉じる。閉じた後は、締めの型（types）の記録のうち、起きた日（なければ記録した日）がその期間に入るものの主張・確定・打ち消し・訂正・言い直しを台帳が断る。閉じる前に、締めの requires を確かめる：confirmed なら期間の今生きている記録がすべて確定済み、no_exceptions なら今の台帳で規範に反した記録がない。残っていれば閉じずに、残っている記録（型・id・日・理由）を返す。閉じるとき、締めの views の射影を期間の最後の日で計算し、その行を締めに残す（listSustainmentClosings で読める。後から変わらない）。閉じられるのは締めの role・workers の人で、AI は締めに ai: true があるときだけ、その人の権限で閉じられる。同じ締めの閉じた期間と重なる期間は閉じられない。閉じた期間の後に分かった事実は、開いている期間の記録（その日を起きた日にした主張）として入れ、差は射影の closed・closed_now で読む。",
    input_schema: {
      type: "object",
      properties: {
        functionId: FUNCTION_ID,
        closing: { type: "string", description: "締めの key（定義書の closings[].key）" },
        from: { type: "string", description: "期間の最初の日（yyyy-MM-dd）" },
        to: { type: "string", description: "期間の最後の日（yyyy-MM-dd）" },
        note: { type: "string", description: "締めのメモ・補足（省略可）" },
      },
      required: ["functionId", "closing", "from", "to"],
      additionalProperties: false,
    },
  },
];

export const LEDGER_TOOLS: ToolDef[] = [...LEDGER_READ_TOOLS, ...LEDGER_WRITE_TOOLS];
export const LEDGER_TOOL_NAMES = new Set(LEDGER_TOOLS.map((t) => t.name));

const ROW_COLUMNS = "id, seq, function_id, function_published_at, action, type_key, kind, fields, target_id, source, intake_key, row_key, occurred_on, recorded_at, recorded_by, agent, note, evidence, step, final";
const NOT_FOUND = "記録が見つかりません（not found。ないか、見る権限がありません）";
const FUNCTION_NOT_FOUND = "機能が見つかりません（not found。ないか、見る権限がありません）";

/** The kernel's refusals of a confirmation at a step, in the tools' words. */
const STEP_REFUSAL_TEXT: [RegExp, string][] = [
  [/confirmed by a person, not an AI/, "この段階は、定義書の確認の流れで人が確定することになっています。AI は確定できません。確定する人の Inbox に確認待ちが出ています。"],
  [/not one of the people who confirm/, "定義書の確認の流れで、この段階を確定できる人ではありません。"],
  [/confirmed an earlier step/, "前の段階を確定した人は、次の段階を確定できません。次の段階の人が確定します。"],
  [/stated this claim/, "この主張を出した人（記録した人。Agent が代わりに出したときはその人）は、定義書の確認の流れでこの段階を確定できません（出す人と承認する人を分ける段階）。ほかの、この段階を確定できる人が確定します。"],
];
const STEP_REFUSALS = STEP_REFUSAL_TEXT.map(([, text]) => text);

/** The kernel's refusals of a rejection (a reversal of a claim waiting in
 *  its approval), in the tools' words, naming the step it waits at. */
function rejectionRefusal(message: string): string | null {
  const ai = /Step (\d+) of approval "([^"]*)" is decided by a person, not an AI/.exec(message);
  if (ai) {
    return `この主張は確認の流れ「${ai[2]}」の段階 ${ai[1]} で確定を待っています。却下（確定前の打ち消し）はその段階の判断で、定義書でこの段階は人が判断することになっているため、AI は却下できません。段階 ${ai[1]} の人が要ります（その人の Inbox に確認待ちが出ています）。`;
  }
  const who = /You are not one of the people who decide step (\d+) of approval "([^"]*)"/.exec(message);
  if (who) {
    return `この主張は確認の流れ「${who[2]}」の段階 ${who[1]} で確定を待っています。却下（確定前の打ち消し）できるのは、段階 ${who[1]} を確定できる人だけです。`;
  }
  const why = /Rejecting the claim at step (\d+) of approval "([^"]*)" needs a reason/.exec(message);
  if (why) return `確認の流れ「${why[2]}」の段階 ${why[1]} で待っている主張の却下には、理由（note）が要ります。`;
  if (/A correction restates the claim it reverses/.test(message)) {
    return "訂正の印の付いた打ち消しの後に、元を言い直す新しい主張がありません。確定前の主張を外すなら却下（reverseSustainmentRecord）、直すなら correctSustainmentRecord を使ってください。";
  }
  return null;
}

/** The kernel's refusals of a cancellation of a confirmed claim whose
 *  approval limits who cancels one (20270218090000), in the tools' words. */
function cancellationRefusal(message: string): string | null {
  const ai = /A confirmed claim of approval "([^"]*)" is cancelled by a person, not an AI/.exec(message);
  if (ai) {
    return `この記録は確定済みです。確認の流れ「${ai[1]}」の定義書は、確定した記録の打ち消しを人に限っているため、AI は打ち消せません。打ち消せる人（定義書の approvals の reversal）が理由を書いて打ち消します。直した値を入れ直すなら correctSustainmentRecord で訂正の提案を出してください。`;
  }
  const who = /You are not one of the people who may cancel a confirmed claim of approval "([^"]*)"/.exec(message);
  if (who) {
    return `この記録は確定済みです。確認の流れ「${who[1]}」の定義書で、確定した記録を打ち消せるのは reversal に書かれた人だけで、接続した本人はそこに入っていません。直した値を入れ直すなら correctSustainmentRecord で訂正の提案を出してください。`;
  }
  const why = /Cancelling a confirmed claim of approval "([^"]*)" needs a reason/.exec(message);
  if (why) return `確認の流れ「${why[1]}」の確定した記録の打ち消しには、理由（note）が要ります。`;
  return null;
}

/** Pure. What the kernel's refusal says, in the tools' words. */
export function ledgerRefusal(message: string, code?: string): string {
  if (code === "23505") return "その主張はすでに確定か打ち消しがされています（同じ操作は一度だけ）。";
  if (code === "40001") return MOVED;
  const rejection = rejectionRefusal(message) ?? cancellationRefusal(message);
  if (rejection) return rejection;
  const known: [RegExp, string][] = [
    // Corrections of confirmed records are proposals (20270215090000).
    [/this proposal corrects has been reversed/, "この訂正の提案が直す元の記録は、すでに打ち消されています（別の訂正が先に確定したなど）。この提案は確定できないので、却下（reverseSustainmentRecord）してください。"],
    [/proposed correction that was not confirmed/, "その主張は確定済みの記録の訂正の提案で、まだ確定していないか却下されています。提案は言い直せません。待っている提案なら却下（reverseSustainmentRecord）し、元の記録に correctSustainmentRecord で訂正を出し直してください。"],
    [/confirmed record is not reversed to correct it/, "確定済みの記録は、訂正のために打ち消せません。correctSustainmentRecord で訂正の提案を出してください（確定するまで元の記録が残ります）。"],
    [/is a draft/, "機能が下書きです。台帳に入れられるのは公開済みの機能だけです。"],
    [/has been reversed/, "その主張は打ち消されています。"],
    [/already confirmed/, "その主張はすでに確定しています。"],
    ...STEP_REFUSAL_TEXT,
    [/not a claim of this function/, "対象が、この機能の主張（assert）ではありません。"],
    [/not in the published definition/, "型が、公開済みの定義書にありません。"],
    [/not a field of type/, "型にない項目があります。"],
    [/same type/, "言い直せるのは同じ型の主張だけです。"],
    [/append-only/, "台帳は追記だけです。変えるには打ち消しか訂正を足してください。"],
    [/row-level security|42501/, "この Space の台帳に書く権限がありません。"],
  ];
  const closed = /The period (\S+) to (\S+) of closing "([^"]*)" is closed; the record falls on (\S+)\./.exec(message);
  if (closed) {
    return `${closed[1]}〜${closed[2]}（締め「${closed[3]}」）は閉じています。起きた日が ${closed[4]} の記録は、主張・確定・打ち消し・訂正できません。`
      + "閉じた後に分かった変更は、開いている期間の日を起きた日にした記録として入れてください（差は射影の closed・closed_now で読めます）。";
  }
  return known.find(([re]) => re.test(message))?.[1] ?? message;
}

/** The kernel's refusals of a closing, in the tools' words. */
function closingRefusal(message: string, code?: string): string {
  if (code === "40001") return MOVED;
  const known: [RegExp, string][] = [
    [/closed by a person, not an AI/, "この締めは、定義書で人が閉じることになっています。AI は閉じられません。"],
    [/not one of the people who close/, "定義書の締めで、閉じられる人ではありません。"],
    [/overlaps a period already closed/, "同じ締めのすでに閉じた期間と重なります。"],
    [/is not over yet/, "期間がまだ終わっていません。閉じられるのは終わった期間だけです。"],
    [/is not a closing of the published definition/, "締めが、公開済みの定義書にありません。"],
    [/is a draft/, "機能が下書きです。閉じられるのは公開済みの機能だけです。"],
    [/row-level security|42501/, "この Space の台帳に書く権限がありません。"],
  ];
  return known.find(([re]) => re.test(message))?.[1] ?? message;
}

/** A line is part of the record it splits: it is confirmed, reversed and
 *  corrected only with that record. */
function lineRefusal(split: AllocatedFrom): string {
  return `この記録は配分「${split.allocation}」で記録 ${split.id} を分けた ${split.line} 行目で、元の記録の一部です。`
    + `確定・打ち消し・訂正は元の記録 ${split.id} にしてください（行は元の記録と一緒に確定し、打ち消され、訂正で言い直されます）。`
    + "分け方を変えるときは、correctSustainmentRecord の allocations に行を渡します。";
}

function uuidArg(v: unknown, label: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!UUID.test(s)) throw new Error(`${label} は UUID で渡してください`);
  return s;
}
function noteArg(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error("note は文字列で渡してください");
  if (v.length > 2000) throw new Error("note は 2000 文字までです");
  return v.trim() || undefined;
}
function dayArg(v: unknown, label: string): string | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string" || !DAY.test(v) || !readDay(v, "yyyy-MM-dd")) throw new Error(`${label} は yyyy-MM-dd で渡してください`);
  return v;
}

/**
 * A view's parameter values (getSustainmentProjection's params): an object
 * of name → value, or as text its JSON or `name=value` pairs separated by
 * commas (a query string carries text). Numbers are taken as their text.
 */
export function viewParamsArg(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  let given: unknown = v;
  if (typeof v === "string") {
    const t = v.trim();
    if (t.startsWith("{")) {
      try {
        given = JSON.parse(t);
      } catch {
        throw new Error("params は引数の名前 → 値のオブジェクト（JSON）か name=value をカンマで区切って渡してください");
      }
    } else {
      const out: Record<string, string> = {};
      for (const pair of t.split(",")) {
        const at = pair.indexOf("=");
        const name = at < 0 ? "" : pair.slice(0, at).trim();
        if (!name) throw new Error(`params の「${pair.trim()}」は name=value の形で渡してください`);
        if (Object.hasOwn(out, name)) throw new Error(`params に ${name} が二度あります`);
        out[name] = pair.slice(at + 1).trim();
      }
      return out;
    }
  }
  if (!given || typeof given !== "object" || Array.isArray(given)) throw new Error("params は引数の名前 → 値のオブジェクトで渡してください");
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(given as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value)) out[name] = String(value);
    else if (typeof value === "string") out[name] = value.trim();
    else throw new Error(`params の ${name} は文字か数で渡してください`);
  }
  return out;
}

async function readAllRows(db: SupabaseClient, functionId: string): Promise<LedgerRow[]> {
  const all: LedgerRow[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await db.from("sustainment_records").select(ROW_COLUMNS)
      .eq("function_id", functionId).order("seq", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as LedgerRow[];
    if (!rows.length) return all;
    all.push(...rows);
    from += rows.length;
  }
}

const CLOSING_COLUMNS = "id, seq, function_id, closing_key, period_from, period_to, types, snapshot, ledger_seq, source, closed_at, closed_by, agent, note";

/** A function's closed periods, in the order they were closed. */
async function readClosings(db: SupabaseClient, functionId: string): Promise<ClosingRow[]> {
  const { data, error } = await db.from("sustainment_closings").select(CLOSING_COLUMNS)
    .eq("function_id", functionId).order("seq", { ascending: true });
  if (error) throw error;
  return (data ?? []) as ClosingRow[];
}

async function readRow(db: SupabaseClient, id: string): Promise<LedgerRow | null> {
  const { data, error } = await db.from("sustainment_records").select(ROW_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as LedgerRow | null) ?? null;
}

export async function readPublished(db: SupabaseClient, functionId: string): Promise<{ definition: FunctionDefinition; spaceId: string } | string> {
  const { data, error } = await db.from("sustainment_functions").select("id, status, definition, activity_space_id").eq("id", functionId).maybeSingle();
  if (error) throw error;
  if (!data) return FUNCTION_NOT_FOUND;
  const row = data as { status: string; definition: unknown; activity_space_id: string };
  if (row.status !== "published") return ledgerRefusal("is a draft");
  return { definition: readDefinition(row.definition), spaceId: row.activity_space_id };
}

/** What the kernel's refusal says when a record came in after the ones the
 *  claim was checked against (`after`): the check is run again. */
export const MOVED = "台帳がこの確認の間に書き換わったため、入れていません。もう一度送ってください。";
const MAX_ATTEMPTS = 3;

/** Appends through the kernel. With `after` (the seq of the last record the
 *  claims were checked against), the kernel takes the function's lock and
 *  refuses (MOVED) when a record came in since, so two writes checked
 *  against the same ledger cannot both go in. */
export async function appendRecords(db: SupabaseClient, functionId: string, records: NewRecord[], actor?: BoardActor, after?: number): Promise<ToolResult> {
  const { data, error } = await db.rpc("append_sustainment_records", {
    p_function_id: functionId, p_records: records, p_agent: actor?.agent ?? null,
    ...(after === undefined ? {} : { p_after_seq: after }),
  });
  if (error) {
    const e = error as { message?: string; code?: string };
    return { ok: false, error: ledgerRefusal(e.message ?? errorMessage(error), e.code) };
  }
  return { ok: true, data };
}

function typeOf(def: FunctionDefinition, key: string): TypeDef {
  const type = def.types.find((t) => t.key === key);
  if (!type) throw new Error(`型「${key}」は公開済みの定義書にありません。型: ${def.types.map((t) => t.key).join(", ") || "なし"}`);
  return type;
}

/** A write checked against the ledger is checked again, against what came
 *  in, when the kernel says the ledger moved in between (MOVED). */
export async function runLedgerTool(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  for (let attempt = 1; ; attempt++) {
    const done = await runLedgerToolOnce(db, name, input, actor);
    if (done.ok || done.error !== MOVED || attempt >= MAX_ATTEMPTS) return done;
  }
}

async function runLedgerToolOnce(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  try {
    switch (name) {
      case "listSustainmentRecords": {
        const functionId = uuidArg(input.functionId, "functionId");
        const all = claimViews(await readAllRows(db, functionId));
        const counts = { claim: 0, confirmed: 0, reversed: 0, total: all.length };
        for (const c of all) counts[c.stage]++;
        const picked = all.filter((c) => (input.stage === undefined || c.stage === input.stage)
          && (input.typeKey === undefined || c.type === input.typeKey)
          && (input.current !== true || c.current));
        const limit = Math.min(Math.max(Math.trunc(Number(input.limit ?? 200)) || 200, 1), 1000);
        const offset = Math.max(Math.trunc(Number(input.offset ?? 0)) || 0, 0);
        const page = picked.slice(offset, offset + limit);
        return {
          ok: true, data: { records: page, counts, matched: picked.length },
          meta: { rows: page.length, ...(offset + limit < picked.length ? { nextOffset: offset + limit } : {}) },
        };
      }
      case "getSustainmentProjection": {
        const functionId = uuidArg(input.functionId, "functionId");
        const fn = await readPublished(db, functionId);
        if (typeof fn === "string") return { ok: false, error: fn };
        const asOf = dayArg(input.asOf, "asOf");
        const match = input.match === undefined ? undefined : String(input.match).trim();
        if (match !== undefined && !fn.definition.matches.some((m) => m.key === match)) {
          const known = fn.definition.matches.map((m) => m.key);
          return { ok: false, error: `対応「${match}」は定義書にありません。${known.length ? `ある対応: ${known.join(", ")}` : "定義書の matches に対応を書いてください"}` };
        }
        const text = (v: unknown, label: string) => {
          if (v === undefined) return undefined;
          if (typeof v !== "string" || !v.trim()) throw new Error(`${label} は文字列で渡してください`);
          return v.trim();
        };
        const totalType = text(input.totalType, "totalType");
        const totalSum = text(input.totalSum, "totalSum");
        const totalBy = text(input.totalBy, "totalBy");
        if ((totalType === undefined) !== (totalSum === undefined) || (totalBy !== undefined && totalType === undefined)) {
          throw new Error("束ねた合計は totalType と totalSum を一緒に渡してください（totalBy は省略可）");
        }
        const view = text(input.view, "view");
        if (view !== undefined && !fn.definition.views.some((v) => v.key === view)) {
          const known = fn.definition.views.map((v) => v.key);
          return { ok: false, error: `射影「${view}」は定義書にありません。${known.length ? `ある射影: ${known.join(", ")}` : "定義書の views に射影を書いてください"}` };
        }
        const day = dayArg(input.day, "day");
        if (day !== undefined && view === undefined) throw new Error("day は view と一緒に渡してください");
        const params = viewParamsArg(input.params);
        if (params !== undefined && view === undefined) throw new Error("params は view と一緒に渡してください");
        if (input.exceptions !== undefined && typeof input.exceptions !== "boolean") throw new Error("exceptions は true か false で渡してください");
        // Only a view a closing keeps reads the closed periods.
        const keeps = view !== undefined && fn.definition.closings.some((c) => c.views?.includes(view));
        const format = text(input.format, "format");
        if (format !== undefined && format !== "json" && format !== "csv") throw new Error("format は json か csv で渡してください");
        if (format === "csv") {
          if (view === undefined) throw new Error("format=csv は view と一緒に渡してください");
          if (match !== undefined || input.open !== undefined || totalType !== undefined || input.exceptions !== undefined) {
            throw new Error("format=csv は射影（view）だけを書き出します。match・open・totalType・exceptions は外してください");
          }
          return {
            ok: true,
            data: projectionCsv(fn.definition, await readAllRows(db, functionId), {
              view, day, asOf, params, closings: keeps ? await readClosings(db, functionId) : [],
            }),
          };
        }
        const projection = projectionOf(fn.definition, await readAllRows(db, functionId), {
          match, open: input.open === true, asOf, view, day, params, exceptions: input.exceptions === true,
          closings: keeps ? await readClosings(db, functionId) : [],
          totals: totalType && totalSum ? { type: totalType, sum: totalSum, by: totalBy?.split(",").map((b) => b.trim()).filter(Boolean) } : undefined,
        });
        return { ok: true, data: projection };
      }
      case "listSustainmentClosings": {
        const functionId = uuidArg(input.functionId, "functionId");
        const only = input.closing === undefined ? undefined : String(input.closing).trim();
        const rows = (await readClosings(db, functionId)).filter((c) => only === undefined || c.closing_key === only);
        return { ok: true, data: rows.map(closingView), meta: { rows: rows.length } };
      }
      case "closeSustainmentPeriod": {
        const functionId = uuidArg(input.functionId, "functionId");
        const fn = await readPublished(db, functionId);
        if (typeof fn === "string") return { ok: false, error: fn };
        if (typeof input.closing !== "string" || !input.closing.trim()) throw new Error("closing（締めの key）を渡してください");
        const key = input.closing.trim();
        const from = dayArg(input.from, "from");
        const to = dayArg(input.to, "to");
        if (!from || !to) throw new Error("from と to（yyyy-MM-dd）を渡してください");
        const rows = await readAllRows(db, functionId);
        const closings = await readClosings(db, functionId);
        const check = closingCheck(fn.definition, rows, closings, key, from, to);
        if (check.problems.length) return { ok: false, error: check.problems.join("\n") };
        const closing = fn.definition.closings.find((c) => c.key === key)!;
        const said: string[] = [];
        if (!closing.ai) {
          const who = [closing.role === "owner" ? "Space の owner" : closing.role === "member" ? "Space のメンバー" : null, closing.workers?.length ? `Worker ${closing.workers.join(", ")}` : null]
            .filter(Boolean).join("・");
          said.push(`締め「${closing.label ?? key}」は、定義書で人が閉じることになっています。AI は閉じられません。閉じられる人：${who}`);
        }
        if (check.outstanding.length) {
          const shown = check.outstanding.slice(0, MAX_ERRORS);
          const more = check.outstanding.length - shown.length;
          said.push(`${from}〜${to} に残っている記録があるため、閉じていません。\n${shown.map(outstandingText).join("\n")}${more > 0 ? `\nほか ${more} 件` : ""}`);
        }
        if (said.length) return { ok: false, error: said.join("\n") };
        const note = noteArg(input.note);
        const { data, error } = await db.rpc("close_sustainment_period", {
          p_function_id: functionId, p_closing: key, p_from: from, p_to: to, p_snapshot: check.snapshot,
          p_source: AS_AI, p_agent: actor?.agent ?? null, p_note: note ?? null, p_after_seq: check.ledgerSeq,
          p_known_closings: closings.length,
        });
        if (error) {
          const e = error as { message?: string; code?: string };
          return { ok: false, error: closingRefusal(e.message ?? errorMessage(error), e.code) };
        }
        return { ok: true, data: { id: data, closing: key, from, to, views: Object.fromEntries(Object.entries(check.snapshot).map(([k, v]) => [k, { day: v.day, rows: v.rows.map((r) => ({ id: r.id, columns: keptToView(r.kept) })) }])) } };
      }
      case "getSustainmentRecordHistory": {
        // A line's history is the history of the record it splits.
        const split = typeof input.id === "string" ? splitOf(input.id) : null;
        const row = await readRow(db, split ? split.id : uuidArg(input.id, "id"));
        if (!row) return { ok: false, error: NOT_FOUND };
        const history = historyOf(await readAllRows(db, row.function_id), row.id);
        return { ok: true, data: history, meta: { rows: history.length } };
      }
      case "getSustainmentSubjectHistory": {
        const functionId = uuidArg(input.functionId, "functionId");
        if ((input.record === undefined) === (input.value === undefined)) throw new Error("対象は record か value のどちらか一方で渡してください");
        if (input.record !== undefined && (typeof input.record !== "string" || !(UUID.test(input.record.trim()) || splitOf(input.record)))) throw new Error("record は記録の UUID で渡してください");
        if (input.subject !== undefined && (typeof input.subject !== "string" || !input.subject.trim())) throw new Error("subject は対象の key（文字列）で渡してください");
        const fn = await readPublished(db, functionId);
        if (typeof fn === "string") return { ok: false, error: fn };
        const result = subjectHistory(fn.definition, await readAllRows(db, functionId), (input.subject as string | undefined)?.trim(), {
          id: typeof input.record === "string" ? input.record.trim() : undefined, value: input.value,
        });
        if ("error" in result) return { ok: false, error: result.error };
        return { ok: true, data: result, meta: { rows: result.history.length } };
      }
      case "ingestSustainmentRecords": {
        const functionId = uuidArg(input.functionId, "functionId");
        if (typeof input.intake !== "string" || !input.intake.trim()) throw new Error("intake（取り込み口の key）を渡してください");
        let rows: Record<string, unknown>[];
        if (typeof input.csv === "string") {
          if (input.rows !== undefined) throw new Error("csv と rows はどちらか一方を渡してください");
          if (input.csv.length > MAX_CSV) throw new Error(`csv は ${MAX_CSV} 文字までです。分けて取り込んでください`);
          rows = csvObjects(input.csv);
        } else if (Array.isArray(input.rows)) {
          if (input.rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))) throw new Error("rows は列の名前 → 値のオブジェクトの配列で渡してください");
          rows = input.rows as Record<string, unknown>[];
        } else throw new Error("csv か rows を渡してください");
        if (rows.length > MAX_ROWS) throw new Error(`一度に取り込めるのは ${MAX_ROWS} 行までです。分けて取り込んでください`);
        const fn = await readPublished(db, functionId);
        if (typeof fn === "string") return { ok: false, error: fn };
        const result = intakeRecords(fn.definition, input.intake.trim(), rows, { note: noteArg(input.note) });
        if (result.errors.length) {
          const shown = result.errors.slice(0, MAX_ERRORS);
          const more = result.errors.length - shown.length;
          return { ok: false, error: `読めない行があるため、何も取り込んでいません。\n${shown.map((e) => `- ${e}`).join("\n")}${more > 0 ? `\nほか ${more} 件` : ""}` };
        }
        if (!result.records.length) return { ok: true, data: { rows: 0, inserted: 0, skipped: 0 } };
        // Rows the intake took in before, sent again with other values.
        const again = await changesAgainstLedger(db, functionId, fn.definition, input.intake.trim(), result.records, noteArg(input.note));
        result.records = again.records;
        const ruled = await ingestRules(db, functionId, fn.definition, result.records, again.proposals);
        if (ruled.refused.length) {
          const shownRefusals = ruled.refused.slice(0, MAX_ERRORS);
          const more = ruled.refused.length - shownRefusals.length;
          return { ok: false, error: `規範・参照・対応に合わない行があるため、何も取り込んでいません。\n${shownRefusals.map((e) => `- ${e}`).join("\n")}${more > 0 ? `\nほか ${more} 件` : ""}` };
        }
        // A restated row goes in as two records, the reversal and the new
        // claim; one proposed over a confirmed record, as the claim alone.
        const restated = again.changed.filter((c) => c.restatedAs && !c.proposed).length;
        const proposed = again.changed.filter((c) => c.proposed).length;
        // What a correction was decided against still stands when it goes in;
        // rows only skipped change nothing, so they need no such check.
        const mine = restated || proposed ? again.after : undefined;
        const after = mine === undefined ? ruled.after : ruled.after === undefined ? mine : Math.min(mine, ruled.after);
        const done = await appendRecords(db, functionId, result.records, actor, after);
        if (!done.ok) return done;
        const { inserted: appended, skipped } = done.data as { inserted: number; skipped: number };
        const inserted = appended - 2 * restated - proposed;
        const changed = again.changed.slice(0, MAX_CHANGED);
        return {
          ok: true,
          data: {
            intake: input.intake.trim(), rows: result.rows, inserted, restated, ...(proposed ? { proposed } : {}), skipped,
            ...(again.changed.length ? { changed, ...(again.changed.length > changed.length ? { changedMore: again.changed.length - changed.length } : {}) } : {}),
            ...(ruled.norms ? { norms: ruled.norms } : {}),
          },
          meta: { rows: inserted + restated + proposed },
        };
      }
      case "assertSustainmentRecord": {
        const functionId = uuidArg(input.functionId, "functionId");
        const fn = await readPublished(db, functionId);
        if (typeof fn === "string") return { ok: false, error: fn };
        if (typeof input.typeKey !== "string") throw new Error("typeKey を渡してください");
        const type = typeOf(fn.definition, input.typeKey.trim());
        const occurred = dayArg(input.occurredOn, "occurredOn") ?? null;
        const restates = input.restates === undefined ? undefined : uuidArg(input.restates, "restates");
        // Restating a record someone split by hand splits it as they gave it, unless the call gives the lines.
        // Restating a confirmed record proposes its correction.
        const confirmed = restates !== undefined ? standsConfirmed(db, restates) : Promise.resolve(false);
        confirmed.catch(() => {}); // awaited below, unless the call ends first
        const restated = restates !== undefined ? await readRow(db, restates) : null;
        const ruled = await rulesForClaim(db, functionId, fn.definition, type, recordFields(type, input.fields), occurred, restates, {
          allocations: { ...(restated?.type_key === type.key ? handSplit(fn.definition, type, restated.evidence) : {}), ...givenLines(fn.definition, type, input.allocations) },
          corrects: confirmed.then((yes) => (yes && restated ? restated.fields ?? {} : null)),
        });
        const proposal = await confirmed;
        if (refuses(ruled)) return { ok: false, error: refusalOf(ruled) };
        const record: NewRecord = {
          action: "assert", source: sourceOf(actor), type_key: type.key, fields: ruled.fields, occurred_on: occurred,
          ...claimExtras(ruled),
        };
        if (restates !== undefined) record.target_id = restates;
        const note = noteArg(input.note);
        if (note) record.note = note;
        return proposed(withRules(await appendRecords(db, functionId, [record], actor, ruled.after), ruled), proposal ? restates : undefined);
      }
      case "confirmSustainmentRecord":
      case "reverseSustainmentRecord": {
        const split = typeof input.id === "string" ? splitOf(input.id) : null;
        if (split) return { ok: false, error: lineRefusal(split) };
        const target = await readRow(db, uuidArg(input.id, "id"));
        if (!target) return { ok: false, error: NOT_FOUND };
        const note = noteArg(input.note);
        const done = await appendRecords(db, target.function_id, [{
          action: name === "confirmSustainmentRecord" ? "confirm" : "reverse", source: sourceOf(actor), target_id: target.id,
          ...(note ? { note } : {}),
        }], actor);
        // A step refused: say which steps this claim goes through, and why.
        if (done.ok) return done;
        const stepRefused = name === "confirmSustainmentRecord"
          ? STEP_REFUSALS.includes(done.error)
          : /^この主張は確認の流れ/.test(done.error);
        if (!stepRefused) return done;
        const route = routeText(target.evidence);
        return route ? { ok: false, error: `${done.error}\n${route}` } : done;
      }
      case "correctSustainmentRecord": {
        const split = typeof input.id === "string" ? splitOf(input.id) : null;
        if (split) return { ok: false, error: lineRefusal(split) };
        const id = uuidArg(input.id, "id");
        // A confirmed record stays until its correction is confirmed: the
        // correction is a proposal, its new claim alone (20270215090000).
        const confirmed = standsConfirmed(db, id);
        confirmed.catch(() => {}); // awaited below, unless the call ends first
        const target = await readRow(db, id);
        if (!target) return { ok: false, error: NOT_FOUND };
        if (target.action !== "assert" || !target.type_key) return { ok: false, error: ledgerRefusal("not a claim of this function") };
        const fn = await readPublished(db, target.function_id);
        if (typeof fn === "string") return { ok: false, error: fn };
        const type = typeOf(fn.definition, target.type_key);
        if (input.fields !== undefined && (!input.fields || typeof input.fields !== "object" || Array.isArray(input.fields))) {
          throw new Error("fields は項目の key → 値のオブジェクトで渡してください");
        }
        const given = (input.fields ?? {}) as Record<string, unknown>;
        // A split someone gave by hand stays as they gave it until a correction gives it again.
        const lines = { ...handSplit(fn.definition, type, target.evidence), ...givenLines(fn.definition, type, input.allocations) };
        const occurred = dayArg(input.occurredOn, "occurredOn");
        if (!Object.keys(given).length && occurred === undefined && input.allocations === undefined) {
          return { ok: false, error: "直す fields・occurredOn・allocations のどれかを渡してください" };
        }
        const day = occurred ?? target.occurred_on;
        const ruled = await rulesForClaim(db, target.function_id, fn.definition, type, recordFields(type, correctedFields(target, given)), day, target.id, {
          resolveNames: true, allocations: lines, corrects: confirmed.then((yes) => (yes ? target.fields ?? {} : null)),
        });
        const proposal = await confirmed;
        if (refuses(ruled)) return { ok: false, error: refusalOf(ruled) };
        const note = noteArg(input.note);
        const claim: NewRecord = {
          action: "assert", source: sourceOf(actor), type_key: target.type_key, fields: ruled.fields, target_id: target.id,
          occurred_on: day, ...(note ? { note } : {}), ...claimExtras(ruled),
        };
        return proposed(withRules(await appendRecords(db, target.function_id, proposal ? [claim] : [
          // Marked as a correction's: not a rejection, since the new claim
          // waits in the approval in turn (20270211090000 checks it follows).
          { action: "reverse", source: sourceOf(actor), target_id: target.id, evidence: { corrects: true }, ...(note ? { note } : {}) },
          claim,
        ], actor, ruled.after), ruled), proposal ? target.id : undefined);
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
