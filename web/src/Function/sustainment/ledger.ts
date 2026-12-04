// The Sustainment ledger read back for the app: which claims stand, which
// were confirmed or cancelled, and each record's history. A copy of the
// reading half of supabase/functions/_shared/sustainment/sustainmentLedger.ts (types,
// claimViews, historyOf), so the screen and the tools read one ledger the
// same way; web/tests/sustainmentLedgerScreen.test.ts checks the two agree.

export type RecordAction = 'assert' | 'confirm' | 'reverse';
export type RecordSource = 'person' | 'ai' | 'intake';
export type Stage = 'claim' | 'confirmed' | 'reversed';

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
    if (r.action === 'confirm') {
      steps.set(r.target_id, [...(steps.get(r.target_id) ?? []), r]);
      if (r.final !== false) confirm.set(r.target_id, r);
    } else if (r.action === 'reverse') reverse.set(r.target_id, r);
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
  return rows.filter((r) => r.action === 'assert').map((r) => {
    const c = confirm.get(r.id);
    const x = reverse.get(r.id);
    const by = restated.get(r.id) ?? [];
    const stage: Stage = x ? 'reversed' : c ? 'confirmed' : 'claim';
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

/** Pure. Every record about the same thing as `id`, in the order recorded:
 *  the first claim it restates back to, the claims restating it, and each
 *  one's confirmation and reversal. */
export function historyOf(rows: readonly LedgerRow[], id: string): LedgerRow[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let root = byId.get(id);
  if (!root) return [];
  if (root.action !== 'assert' && root.target_id) root = byId.get(root.target_id) ?? root;
  for (let guard = 0; root.target_id && guard < rows.length; guard++) root = byId.get(root.target_id) ?? root;
  const keep = new Set([root.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!keep.has(r.id) && r.target_id && keep.has(r.target_id)) { keep.add(r.id); grew = true; }
  }
  return rows.filter((r) => keep.has(r.id)).sort((a, b) => a.seq - b.seq);
}
