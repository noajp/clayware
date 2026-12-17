import { describe, expect, it } from 'vitest';

// Failure modes (P-29 Stage 0, _shared/failureModes.ts): the growth
// loop's aggregation over the failure records the system already
// seals. What is pinned here: each surface's rows map to occurrences
// in that surface's fixed vocabulary (never free text), the mode
// state machine (open → addressed → regressed — "never the same
// failure twice" as a mechanical fact), sample-ref capping, and the
// cursor that makes a tick idempotent — the same world aggregated
// twice counts everything once.
const fm = await import(new URL('../../supabase/functions/_shared/failureModes.ts', import.meta.url).pathname);
const drafts = await import(new URL('../../supabase/functions/_shared/connectorDraft.ts', import.meta.url).pathname);

const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';
const T3 = '2026-12-03T00:00:00.000Z';

describe('surface mapping', () => {
  it('run_events failures keep the CHECK-bound error vocabulary and name the tool', () => {
    expect(fm.occurrenceFromRunEvent({
      id: 'e1', run_id: 'r1', activity_space_id: 's1', error_class: 'timeout', tool_name: 'fetch', at: T1,
    })).toEqual({
      spaceId: 's1', surface: 'run_event', class: 'timeout', subjectKey: 'fetch', sourceRef: 'r1', at: T1,
    });
    // A failure with no class and no tool still counts — as the run's.
    expect(fm.occurrenceFromRunEvent({
      id: 'e2', run_id: 'r2', activity_space_id: 's1', error_class: null, tool_name: null, at: T1,
    })).toMatchObject({ class: 'unknown', subjectKey: 'run' });
  });

  it('failure_detail counts only sealed details, in the FailureClass vocabulary', () => {
    const row = {
      id: 'r1', activity_space_id: 's1', element_id: 'el1',
      failure_detail: { class: 'auth_failed', policy: {}, layer: 'call' },
      finished_at: T2, created_at: T1,
    };
    expect(fm.occurrenceFromFailureDetail(row)).toMatchObject({
      surface: 'failure_detail', class: 'auth_failed', subjectKey: 'el1', sourceRef: 'r1', at: T2,
    });
    // Unsealed / misshapen / off-vocabulary details map to nothing.
    expect(fm.occurrenceFromFailureDetail({ ...row, failure_detail: null })).toBeNull();
    expect(fm.occurrenceFromFailureDetail({ ...row, failure_detail: { class: '何か変な文' } })).toBeNull();
    expect(fm.occurrenceFromFailureDetail({ ...row, failure_detail: 'auth_failed' })).toBeNull();
    // A personal run has no Space: failure_modes is per-Space, and a
    // null in the modes read refused the whole every-minute pass.
    expect(fm.occurrenceFromFailureDetail({ ...row, activity_space_id: null })).toBeNull();
  });

  it('drafts count their sealed close/test class; non-code text is bucketed, never trusted', () => {
    const row = { id: 'd1', activity_space_id: 's1', name_key: 'x', failure_class: 'registry_hit', updated_at: T1 };
    expect(fm.occurrenceFromDraft(row)).toMatchObject({ surface: 'draft', class: 'registry_hit', subjectKey: 'x' });
    expect(fm.occurrenceFromDraft({ ...row, failure_class: null })).toBeNull();
    expect(fm.occurrenceFromDraft({ ...row, failure_class: '理由は長い文章でした' })).toMatchObject({ class: 'unclassified' });
    // Every close class the sealing writes survives the mapping intact.
    for (const c of drafts.DRAFT_CLOSE_CLASSES) {
      expect(fm.occurrenceFromDraft({ ...row, failure_class: c })).toMatchObject({ class: c });
    }
  });

  it('credential test_failed keeps the audit code and names the integration', () => {
    const row = {
      id: 'c1', activity_space_id: 's1', integration_id: 'i1', site_credential_id: null,
      run_id: null, detail: 'auth_failed', created_at: T1,
    };
    expect(fm.occurrenceFromCredentialTest(row)).toMatchObject({
      surface: 'credential_test', class: 'auth_failed', subjectKey: 'i1', sourceRef: 'c1',
    });
    expect(fm.occurrenceFromCredentialTest({ ...row, detail: 'HTTP 401 from upstream!!' }))
      .toMatchObject({ class: 'test_failed' });
    expect(fm.occurrenceFromCredentialTest({ ...row, integration_id: null, site_credential_id: 'sc1' }))
      .toMatchObject({ subjectKey: 'sc1' });
  });

  it('definition tests count only settled fails', () => {
    const row = {
      id: 't1', definition_id: 'def1', activity_space_id: 's1',
      last_result: { outcome: 'fail', classification: 'unverifiable' },
      last_run_id: 'r9', last_run_at: T3,
    };
    expect(fm.occurrenceFromDefinitionTest(row)).toMatchObject({
      surface: 'definition_test', class: 'unverifiable', subjectKey: 'def1', sourceRef: 'r9', at: T3,
    });
    expect(fm.occurrenceFromDefinitionTest({ ...row, last_result: { outcome: 'pass' } })).toBeNull();
    expect(fm.occurrenceFromDefinitionTest({ ...row, last_result: null })).toBeNull();
    expect(fm.occurrenceFromDefinitionTest({ ...row, last_result: { outcome: 'fail' }, last_run_at: null })).toBeNull();
  });
});

const occ = (at: string, ref: string) => ({
  spaceId: 's1', surface: 'credential_test' as const, class: 'auth_failed',
  subjectKey: 'i1', sourceRef: ref, at,
});
const modeRow = (patch: Record<string, unknown> = {}) => ({
  id: 'm1', activity_space_id: 's1', surface: 'credential_test', class: 'auth_failed',
  subject_key: 'i1', occurrence_count: 2, first_seen_at: T1, last_seen_at: T2,
  sample_refs: ['a', 'b'], state: 'open', addressed_by: null, regression_test_id: null,
  ...patch,
});

describe('the mode state machine', () => {
  it('a first occurrence opens the mode and writes the ledger entry', () => {
    const plan = fm.applyOccurrences(null, [occ(T1, 'r1')]);
    expect(plan).toMatchObject({ state: 'open', occurrenceCount: 1, events: ['failure_mode_opened'] });
    expect(plan.sampleRefs).toEqual(['r1']);
    expect(plan.firstSeenAt).toBe(T1);
    expect(plan.lastSeenAt).toBe(T1);
  });

  it('an open mode just accumulates — counts, window, newest refs (capped at 5)', () => {
    const plan = fm.applyOccurrences(modeRow(), [occ(T3, 'c'), occ(T3, 'd'), occ(T3, 'e'), occ(T3, 'f')]);
    expect(plan.state).toBe('open');
    expect(plan.events).toEqual([]);
    expect(plan.occurrenceCount).toBe(6);
    expect(plan.firstSeenAt).toBe(T1);
    expect(plan.lastSeenAt).toBe(T3);
    expect(plan.sampleRefs).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  it('an occurrence on an addressed mode is a regression — the same failure twice, mechanically', () => {
    const plan = fm.applyOccurrences(modeRow({ state: 'addressed', addressed_by: 'person-1' }), [occ(T3, 'z')]);
    expect(plan.state).toBe('regressed');
    expect(plan.events).toEqual(['failure_mode_regressed']);
  });

  it('a regressed mode stays regressed without re-writing the ledger', () => {
    const plan = fm.applyOccurrences(modeRow({ state: 'regressed' }), [occ(T3, 'z')]);
    expect(plan.state).toBe('regressed');
    expect(plan.events).toEqual([]);
  });

  it('no occurrences, no plan', () => {
    expect(fm.applyOccurrences(null, [])).toBeNull();
    expect(fm.applyOccurrences(modeRow(), [])).toBeNull();
  });
});

describe('the cursor (tick idempotency)', () => {
  it('is a strict (at, id) watermark', () => {
    const cursor = { lastAt: T2, lastId: 'm' };
    expect(fm.isAfterCursor(T3, 'a', cursor)).toBe(true);
    expect(fm.isAfterCursor(T2, 'n', cursor)).toBe(true);
    expect(fm.isAfterCursor(T2, 'm', cursor)).toBe(false);
    expect(fm.isAfterCursor(T2, 'a', cursor)).toBe(false);
    expect(fm.isAfterCursor(T1, 'z', cursor)).toBe(false);
  });

  it('the same world twice counts once: after the pass, every row sits at or behind the cursor', () => {
    const rows = [
      { id: 'a', at: T1 }, { id: 'b', at: T2 }, { id: 'c', at: T2 }, { id: 'd', at: T3 },
    ];
    const firstPass = rows.filter((r) => fm.isAfterCursor(r.at, r.id, fm.EPOCH_CURSOR));
    expect(firstPass).toHaveLength(4);
    const advanced = { lastAt: T3, lastId: 'd' };
    expect(rows.filter((r) => fm.isAfterCursor(r.at, r.id, advanced))).toHaveLength(0);
  });
});

describe('the close vocabulary (DEF-P1-008 sealing)', () => {
  it('is a fixed set of code-shaped classes', () => {
    expect(drafts.DRAFT_CLOSE_CLASSES).toEqual([
      'already_connected', 'preset_available', 'registry_hit', 'superseded', 'rerouted', 'abandoned',
    ]);
    for (const c of drafts.DRAFT_CLOSE_CLASSES) {
      expect(drafts.isDraftCloseClass(c)).toBe(true);
      expect(c).toMatch(/^[a-z][a-z0-9_]*$/);
    }
    expect(drafts.isDraftCloseClass('何らかの理由')).toBe(false);
    expect(drafts.isDraftCloseClass(null)).toBe(false);
  });
});
