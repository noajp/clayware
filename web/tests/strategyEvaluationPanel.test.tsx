/** @vitest-environment jsdom */
// The Evaluation tab's render pins: the cold start is one honest empty
// state (not six zeroes), rates are withheld below the model's n>=5
// denominator threshold, and the drill-down shows the verdict's own words.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { StrategyEvaluationData } from '@/hooks/strategyEvaluationData';
import type { EvaluationArtifactRow, EvaluationOutcomeRow, EvaluationRunRow } from '@/ActivitySpace/strategy/initiative/evaluationModel';
import { parseRunVerdict, parseFailureDetail, parseFinishDetail } from '@/Function/audit/auditModel';

let fixture: StrategyEvaluationData = {
  outcomes: [], runs: [], artifacts: [], calibrations: [], candidates: [], tests: [], definitionNames: {}, truncated: false,
};

vi.mock('@/hooks/strategyEvaluationData', () => ({
  useStrategyEvaluation: () => ({ data: fixture, loading: false, error: null }),
  OUTCOME_CAP: 2_000,
}));

// Recharts needs layout the jsdom box does not have; the trend's spec is
// pinned in evaluationModel.test.ts, so the panel test stubs the chart.
vi.mock('@/ActivitySpace/strategy/initiative/EvaluationTrend', () => ({
  EvaluationTrend: () => <div data-testid="evaluation-trend" />,
}));

const { StrategyEvaluationPanel } = await import('@/ActivitySpace/strategy/initiative/StrategyEvaluationPanel');

const NOW = Date.now();
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

let seq = 0;
function outcome(over: Partial<EvaluationOutcomeRow> = {}): EvaluationOutcomeRow {
  seq += 1;
  return {
    id: `o${seq}`, run_id: `r${seq}`, element_id: 'e1', definition_id: null,
    outcome: 'completed', verdict_result: 'pass', human_signal: 'none',
    revisions: 0, cost_usd: 2, readings_applied: 0, readings_held: 0,
    finished_at: iso(NOW - DAY), ...over,
  };
}

const OBJECTS = [
  { id: 'obj1', name: 'Alpha', elements: [{ id: 'e1', title: 'First Element', display_id: 'ELE-1' }] },
];

function artifactRow(over: Partial<EvaluationArtifactRow> & { id: string }): EvaluationArtifactRow {
  return {
    run_id: null, element_id: 'e1', title: 'Deliverable', format: 'markdown',
    content: '', updated_at: iso(NOW - DAY), ...over,
  };
}

beforeEach(() => {
  seq = 0;
  fixture = {
    outcomes: [], runs: [], artifacts: [], calibrations: [], candidates: [], tests: [], definitionNames: {}, truncated: false,
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Portfolio Evaluation tab', () => {
  it('cold start: one empty state, no headline zeroes', () => {
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    expect(screen.getByText('No evaluation records yet')).toBeTruthy();
    expect(screen.queryByText('Verifier pass rate')).toBeNull();
  });

  it('withholds the pass rate below the threshold and shows the counts instead', () => {
    fixture.outcomes = [
      outcome({ verdict_result: 'pass' }), outcome({ verdict_result: 'pass' }),
      outcome({ verdict_result: 'pass' }), outcome({ verdict_result: 'fail' }),
    ];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    // 3 of 4 checked: denominator 4 < 5, so no "75%" anywhere.
    expect(screen.queryByText('75%')).toBeNull();
    expect(screen.getByText('Only 4 checked — no rate yet')).toBeTruthy();
    expect(screen.getByText('3 / 4')).toBeTruthy();
  });

  it('shows the rate once the denominator reaches 5, with unchecked named in the sub-caption', () => {
    fixture.outcomes = [
      ...Array.from({ length: 4 }, () => outcome({ verdict_result: 'pass' })),
      outcome({ verdict_result: 'fail' }),
      outcome({ verdict_result: 'unchecked' }),
    ];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    expect(screen.getByText('80%')).toBeTruthy();
    expect(screen.getByText('1 finishes were not checked')).toBeTruthy();
  });

  it('drills Object → Element → worst run: verdict gaps, claims and failure class', async () => {
    const failed = outcome({ verdict_result: 'fail', human_signal: 'rework' });
    const verdict = parseRunVerdict({
      v: 2, result: 'fail', source: 'verifier', model: 'm', gaps: ['The deck has no numbers'], revisions: 1,
      checkedAt: iso(NOW - DAY), outcome: 'completed', reason: 'revisions-exhausted',
      evidence: { verifyStepIdx: 3, artifactIds: [] },
      claims: { total: 4, sourced: 2, stale: 1 }, claimGaps: [],
    });
    const runRow: EvaluationRunRow = {
      id: failed.run_id, element_id: 'e1', status: 'completed', finished_at: failed.finished_at,
      verdict,
      finishDetail: parseFinishDetail({ claims: [], unconfirmed: ['the price'] }),
      failureDetail: parseFailureDetail({
        class: 'verify_mismatch', compensate: { policy: 'ask', source: 'default' }, escalate: null,
        retries: 1, giveUp: null, at: iso(NOW - DAY),
      }),
    };
    fixture.outcomes = [failed];
    fixture.runs = [runRow];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);

    fireEvent.click(screen.getByText('Alpha'));
    fireEvent.click(screen.getByText(/First Element/));
    // The worst run row is there; expand it.
    const runButton = screen.getByText(/fail · rework/);
    fireEvent.click(runButton);
    expect(await screen.findByText(/The deck has no numbers/)).toBeTruthy();
    expect(screen.getByText(/Claims: 2 of 4 sourced · 1 stale/)).toBeTruthy();
    // Headline top-failure, the Object row and the run drill all name it.
    expect(screen.getAllByText(/verify_mismatch/).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText(/the price/)).toBeTruthy();
  });

  it('omits the Deliverables block when the period produced no artifacts', () => {
    fixture.outcomes = [outcome({ verdict_result: 'pass' })];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    expect(screen.getByText('Verifier pass rate')).toBeTruthy();
    expect(screen.queryByText('Deliverables')).toBeNull();
  });

  it('Deliverables block: short first and labelled as size; expansion shows content and the linked verifier gaps', async () => {
    const o = outcome({ verdict_result: 'fail' });
    const verdict = parseRunVerdict({
      v: 2, result: 'fail', source: 'verifier', model: 'm', gaps: ['No numbers anywhere'], revisions: 0,
      checkedAt: iso(NOW - DAY), outcome: 'completed', reason: null,
      evidence: { verifyStepIdx: 2, artifactIds: ['a-tiny'] },
      claims: { total: 0, sourced: 0, stale: 0 }, claimGaps: [],
    });
    fixture.outcomes = [o];
    fixture.runs = [{
      id: o.run_id, element_id: 'e1', status: 'completed', finished_at: o.finished_at,
      verdict, finishDetail: null, failureDetail: null,
    }];
    fixture.artifacts = [
      artifactRow({ id: 'a-full', run_id: o.run_id, title: 'Full report', content: `# Report\n\n${'x'.repeat(300)}`, updated_at: iso(NOW - DAY) }),
      artifactRow({ id: 'a-tiny', run_id: o.run_id, title: 'Tiny report', format: 'text', content: 'Too short', updated_at: iso(NOW - 2 * DAY) }),
    ];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);

    expect(screen.getByText('Deliverables')).toBeTruthy();
    // Worst-first by size: the short one leads despite being older.
    const tiny = screen.getByText('Tiny report');
    const full = screen.getByText('Full report');
    expect(tiny.compareDocumentPosition(full) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Size stated as size: character count + the Short flag, no score.
    expect(screen.getByText(/9 characters/)).toBeTruthy();
    expect(screen.getByText('Short')).toBeTruthy();

    fireEvent.click(tiny);
    // The content itself, and the gaps of the verdict that was shown it.
    expect(await screen.findByText('Too short')).toBeTruthy();
    expect(screen.getByText(/Shown to the verifier/)).toBeTruthy();
    expect(screen.getByText(/No numbers anywhere/)).toBeTruthy();
  });

  it('PR3: v3 scoring renders — thin count card, per-item results, depth with its note beside the size', async () => {
    const o = outcome({ verdict_result: 'fail' });
    const verdict = parseRunVerdict({
      v: 3, result: 'fail', source: 'verifier', model: 'm', gaps: ['表が足りない'], revisions: 0,
      checkedAt: iso(NOW - DAY), outcome: 'completed', reason: 'revisions-exhausted',
      evidence: { verifyStepIdx: 2, artifactIds: ['a-thin'] },
      claims: { total: 0, sourced: 0, stale: 0 }, claimGaps: [],
      checks: [
        { item: '根拠を挙げる', result: 'pass' },
        { item: '価格を税込で書く', result: 'fail' },
      ],
      deliverables: [{ artifactId: 'a-thin', depth: 'thin', note: '表の見出しだけで中身がない' }],
    });
    fixture.outcomes = [o];
    fixture.runs = [{
      id: o.run_id, element_id: 'e1', status: 'completed', finished_at: o.finished_at,
      verdict, finishDetail: null, failureDetail: null,
    }];
    fixture.artifacts = [
      artifactRow({ id: 'a-thin', run_id: o.run_id, title: 'Thin deck', content: '# Deck\n\n## Plan' }),
    ];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);

    // Headline-adjacent thin count, with its scored denominator named.
    expect(screen.getByText('Thin deliverables')).toBeTruthy();
    expect(screen.getByText('Judged thin or empty by the verifier, of 1 scored finishes')).toBeTruthy();
    // The per-item results block, in the model's worst-first order.
    expect(screen.getByText('Checks items')).toBeTruthy();
    expect(screen.getByText('価格を税込で書く')).toBeTruthy();
    expect(screen.getByText('Passed 0 · Partial 0 · Failed 1')).toBeTruthy();
    expect(screen.getByText('Passed 1 · Partial 0 · Failed 0')).toBeTruthy();

    // The deliverable row: depth word AND size, as separate facts.
    const row = screen.getByText('Thin deck');
    expect(screen.getAllByText('Thin').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/characters/)).toBeTruthy();
    fireEvent.click(row);
    // Expansion: the depth judgement with the verifier's own note.
    expect(await screen.findByText(/表の見出しだけで中身がない/)).toBeTruthy();
    expect(screen.getByText(/Depth/)).toBeTruthy();
  });

  it('PR3: a period with only v2 verdicts shows no scoring blocks — absence, not zero', () => {
    const o = outcome({ verdict_result: 'pass' });
    const verdict = parseRunVerdict({
      v: 2, result: 'pass', source: 'verifier', model: 'm', gaps: [], revisions: 0,
      checkedAt: iso(NOW - DAY), outcome: 'completed', reason: null,
      evidence: { verifyStepIdx: 1, artifactIds: [] },
      claims: { total: 0, sourced: 0, stale: 0 }, claimGaps: [],
    });
    fixture.outcomes = [o];
    fixture.runs = [{
      id: o.run_id, element_id: 'e1', status: 'completed', finished_at: o.finished_at,
      verdict, finishDetail: null, failureDetail: null,
    }];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    expect(screen.getByText('Verifier pass rate')).toBeTruthy();
    expect(screen.queryByText('Thin deliverables')).toBeNull();
    expect(screen.queryByText('Checks items')).toBeNull();
  });

  it('worst-run artifact rows carry the size signal too', async () => {
    const failed = outcome({ verdict_result: 'fail' });
    fixture.outcomes = [failed];
    fixture.runs = [{
      id: failed.run_id, element_id: 'e1', status: 'completed', finished_at: failed.finished_at,
      verdict: null, finishDetail: null, failureDetail: null,
    }];
    fixture.artifacts = [
      artifactRow({ id: 'a1', run_id: failed.run_id, title: 'Heading only', content: '# Only a heading' }),
    ];
    render(<StrategyEvaluationPanel objects={OBJECTS} />);
    fireEvent.click(screen.getByText('Alpha'));
    // The display-id label picks the Element drill row — the plain
    // title also appears on the artifact's Deliverables row.
    fireEvent.click(screen.getByText(/ELE-1 First Element/));
    fireEvent.click(screen.getByText(/fail · none/));
    // The size text renders twice for this one artifact: once in the
    // standing Deliverables block, once on the worst-run row.
    expect(await screen.findAllByText(/16 characters · 1 sections/)).toHaveLength(2);
    expect(screen.getAllByText('Short')).toHaveLength(2);
  });
});
