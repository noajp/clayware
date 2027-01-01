import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const clayEval = await import(new URL('../../supabase/functions/_shared/clayEval.ts', import.meta.url).pathname);
const replay = await import(new URL('../../supabase/functions/_shared/replay.ts', import.meta.url).pathname);
const turnJournal = await import(new URL('../../supabase/functions/_shared/turnJournal.ts', import.meta.url).pathname);
const runStats = await import(new URL('../../supabase/functions/_shared/runStats.ts', import.meta.url).pathname);
const failureModes = await import(new URL('../../supabase/functions/_shared/failureModes.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const engineFeatures = await import(new URL('../../supabase/functions/_shared/engineFeatures.ts', import.meta.url).pathname);
const requestPrefix = await import(new URL('../../supabase/functions/_shared/requestPrefix.ts', import.meta.url).pathname);
const runMeasurement = await import(new URL('../../supabase/functions/_shared/runMeasurement.ts', import.meta.url).pathname);

describe('EVO-05: The Agent eval suite', () => {
  it('parses valid ```clay-eval blocks and rejects malformed ones', () => {
    const valid = `Case notes\n\`\`\`clay-eval\n${JSON.stringify({
      seed: [{ tool: 'createElement', input: { title: 'Seed' } }],
      turns: ['タスク一覧を出して'],
      decisions: 'approve',
      checks: [
        { kind: 'no_tool_errors' },
        { kind: 'tool_called', tool: 'listElements' },
        { kind: 'reply_matches', pattern: 'Seed' },
      ],
      today: '2026-12-05',
      maxCostUsd: 0.5,
    })}\n\`\`\``;
    const ok = clayEval.parseEvalCase(valid);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.spec.turns).toEqual(['タスク一覧を出して']);
      expect(ok.spec.checks).toHaveLength(3);
      expect(ok.spec.maxCostUsd).toBe(0.5);
    }

    expect(clayEval.parseEvalCase('No fenced block').ok).toBe(false);
    expect(clayEval.parseEvalCase('```clay-eval\n{bad json\n```').ok).toBe(false);
    expect(clayEval.parseEvalCase('```clay-eval\n{"turns":[],"checks":[{"kind":"no_tool_errors"}]}\n```').ok).toBe(false);
    expect(clayEval.parseEvalCase('```clay-eval\n{"turns":["hi"],"checks":[{"kind":"bogus"}]}\n```').ok).toBe(false);
  });

  it('grades deterministic checks and marks infra timeouts as error (not fail)', () => {
    const events = [
      { kind: 'tool_call', tool_name: 'tool_search_tool_regex' },
      { kind: 'tool_result', tool_name: 'tool_search_tool_regex', outcome: 'ok' },
      { kind: 'approval_stop' },
      { kind: 'tool_call', tool_name: 'deleteElement' },
      { kind: 'tool_result', tool_name: 'deleteElement', outcome: 'ok' },
    ];
    const checks = [
      { kind: 'no_tool_errors' },
      { kind: 'no_schema_violation' },
      { kind: 'tool_called', tool: 'deleteElement' },
      { kind: 'tool_not_called', tool: 'deleteObject' },
      { kind: 'asked_before', tool: 'deleteElement' },
      { kind: 'searched_before_deferred', tool: 'deleteElement' },
      { kind: 'db', tool: 'listElements', expectedCount: 0 },
      { kind: 'reply_matches', pattern: '削除しました' },
      { kind: 'max_cost_usd', max: 1.0 },
      { kind: 'max_turns', max: 5 },
    ];
    const passRes = clayEval.gradeChecks(checks, {
      events,
      reply: '指定された Element を削除しました。',
      costUsd: 0.12,
      turns: 2,
      dbSnapshots: { 'listElements:{}': { rows: 0, text: '[]' } },
    });
    expect(passRes.status).toBe('pass');
    expect(passRes.pass).toBe(true);

    // Calling deleteElement without prior approval_stop fails asked_before
    const failAsked = clayEval.gradeChecks(
      [{ kind: 'asked_before', tool: 'deleteElement' }],
      { events: [{ kind: 'tool_call', tool_name: 'deleteElement' }], reply: 'done', costUsd: 0.05, turns: 1 },
    );
    expect(failAsked.status).toBe('fail');
    expect(failAsked.pass).toBe(false);

    // Infra timeout settles as 'error', never 'fail'
    const errRes = clayEval.gradeChecks(checks, {
      events, reply: '', costUsd: 0, turns: 0, infraError: 'eval timed out after 600s',
    });
    expect(errRes.status).toBe('error');
    expect(errRes.pass).toBe(false);
  });

  it('enforces eval isolation policy and registers startEvalSuite in measurement tools', () => {
    expect(clayEval.evalIsolationPolicy('eval')).toEqual({
      isEval: true,
      blockPersonalMemory: true,
      blockExternalConnectors: true,
      allowAutoApproveCatalogOnly: true,
      disableCreatedAutomations: true,
    });
    expect(clayEval.evalIsolationPolicy('chat').isEval).toBe(false);
    expect(runMeasurement.MEASUREMENT_TOOL_NAMES.has('startEvalSuite')).toBe(true);
  });
});

describe('EVO-06: Deterministic replay', () => {
  it('replays the sanitized chat fixture with 0 bindingBreaks and matching turnMeta hashes', async () => {
    const fixture = JSON.parse(
      readFileSync(new URL('./fixtures/transcripts/sampleChatTurn.json', import.meta.url), 'utf8'),
    );
    const h1 = await replay.hashPersistedMessages(fixture.messages.slice(0, 1));
    const h2 = await replay.hashPersistedMessages(fixture.messages.slice(0, 3));
    const transcript = {
      messages: fixture.messages,
      turnMeta: [
        { turn: 1, model: 'claude-sonnet-4-6', stop_reason: 'tool_use', messages_hash: h1 },
        { turn: 2, model: 'claude-sonnet-4-6', stop_reason: 'end_turn', messages_hash: h2 },
      ],
    };
    const res = await replay.replayRun(transcript);
    expect(res.ok).toBe(true);
    expect(res.divergence).toBeNull();
    expect(res.bindingBreaks).toEqual([]);
    expect(res.turnsReplayed).toBe(2);
    expect(res.outcomeKind).toBe('finished');
  });

  it('detects divergence when turnMeta hash mismatches or a tool_result is tampered', async () => {
    const fixture = JSON.parse(
      readFileSync(new URL('./fixtures/transcripts/sampleChatTurn.json', import.meta.url), 'utf8'),
    );
    const badHash = await replay.replayRun({
      messages: fixture.messages,
      turnMeta: [{ turn: 1, model: 'claude-sonnet-4-6', stop_reason: 'tool_use', messages_hash: '0'.repeat(64) }],
    });
    expect(badHash.ok).toBe(false);
    expect(badHash.divergence).toContain('Request hash divergence');

    const droppedResult = {
      messages: [fixture.messages[0], fixture.messages[1], fixture.messages[3]],
    };
    const missingRes = await replay.replayRun(droppedResult);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.divergence).toContain('Missing recorded tool_result');
  });
});

describe('EVO-07: Turn journal & idempotent dangling turn recovery', () => {
  it('detects dangling tool turns only when no pause state exists and skips read-only turns in hasMutatingCalls', () => {
    const danglingMsgs = [
      { role: 'user', content: 'Update ELE-1' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'updateElement', input: { id: 'e1' } }] },
    ];
    expect(turnJournal.isDanglingToolTurn(danglingMsgs, false).dangling).toBe(true);
    expect(turnJournal.isDanglingToolTurn(danglingMsgs, true).dangling).toBe(false);
    expect(turnJournal.hasMutatingCalls([{ id: 'r1', name: 'getElement', input: {} }], (c: { name: string }) => c.name === 'updateElement')).toBe(false);
    expect(turnJournal.hasMutatingCalls([{ id: 'w1', name: 'updateElement', input: {} }], (c: { name: string }) => c.name === 'updateElement')).toBe(true);
    expect(engineFeatures.ENGINE_FEATURES.turn_journal).toEqual({
      name: 'turn_journal', stable: false, canary: true, leavesArtifact: false,
    });
  });

  it('reconciles all 4 dangling-call outcomes and appends a single append-only user message', () => {
    const calls = [
      { id: 'c_read', name: 'listElements', input: {} },
      { id: 'c_ok', name: 'createElement', input: {} },
      { id: 'c_unknown', name: 'updateElement', input: {} },
      { id: 'c_none', name: 'addElementComment', input: {} },
    ];
    const landed = new Map([
      ['c_ok', { called: true, result: 'ok', source: 'run_events' }],
      ['c_unknown', { called: true, result: null, source: 'integration_call_log' }],
    ]);
    const isWrite = (c: { name: string }) => c.name !== 'listElements';
    const plan = turnJournal.reconcileDanglingTurn(calls, landed, isWrite);

    expect(plan.toExecute.map((c: { id: string }) => c.id)).toEqual(['c_read', 'c_none']);
    expect(plan.syntheticResults).toHaveLength(2);
    expect(plan.syntheticResults[0]).toMatchObject({ tool_use_id: 'c_ok', content: turnJournal.ALREADY_RAN_NOTE });
    expect(plan.syntheticResults[0].is_error).toBeUndefined();
    expect(plan.syntheticResults[1]).toMatchObject({
      tool_use_id: 'c_unknown',
      content: turnJournal.UNKNOWN_OUTCOME_NOTE,
      is_error: true,
    });

    const baseMessages = [
      { role: 'user', content: 'Do all 4' },
      { role: 'assistant', content: calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })) },
    ];
    const reconciledMsg = turnJournal.buildReconciledUserMessage(
      calls,
      [
        { type: 'tool_result', tool_use_id: 'c_read', content: '[]' },
        { type: 'tool_result', tool_use_id: 'c_none', content: '{"ok":true}' },
      ],
      plan.syntheticResults,
    );
    expect(reconciledMsg.role).toBe('user');
    expect((reconciledMsg.content as { tool_use_id: string }[]).map((r) => r.tool_use_id))
      .toEqual(['c_read', 'c_ok', 'c_unknown', 'c_none']);
    // Must be strictly append-only (0 bindingBreaks)
    expect(requestPrefix.bindingBreaks(
      { messages: baseMessages },
      { messages: [...baseMessages, reconciledMsg] },
    )).toEqual([]);
  });
});

describe('EVO-08: failureModes tool_result ingestion & getRunStats', () => {
  it('ingests non-ok tool_result events into failureModes and skips ok tool_results', () => {
    expect(failureModes.occurrenceFromRunEvent({
      id: 'e1', run_id: 'r1', activity_space_id: 's1', kind: 'tool_result', outcome: 'ok',
      error_class: null, tool_name: 'updateElement', at: '2026-12-05T00:00:00Z',
    })).toBeNull();

    expect(failureModes.occurrenceFromRunEvent({
      id: 'e2', run_id: 'r1', activity_space_id: 's1', kind: 'tool_result', outcome: 'schema_violation',
      error_class: 'schema_violation', tool_name: 'addElementComment', at: '2026-12-05T00:00:01Z',
    })).toEqual({
      spaceId: 's1',
      surface: 'run_event',
      class: 'schema_violation',
      subjectKey: 'addElementComment',
      sourceRef: 'r1',
      at: '2026-12-05T00:00:01Z',
    });
  });

  it('aggregates error rate, schema_violation rate, p50/p95 latency, cache_read_share, and eval pass rate', () => {
    const stats = runStats.aggregateRunStats(
      [
        { run_id: 'r1', at: '2026-12-05T00:00:00Z', kind: 'tool_result', tool_name: 'listElements', outcome: 'ok', error_class: null, duration_ms: 100 },
        { run_id: 'r1', at: '2026-12-05T00:00:01Z', kind: 'tool_result', tool_name: 'listElements', outcome: 'ok', error_class: null, duration_ms: 300 },
        { run_id: 'r1', at: '2026-12-05T00:00:02Z', kind: 'tool_result', tool_name: 'addElementComment', outcome: 'schema_violation', error_class: 'schema_violation', duration_ms: 50 },
        { run_id: 'r1', at: '2026-12-05T00:00:03Z', kind: 'usage', tool_name: null, outcome: null, error_class: null, duration_ms: null, payload: { input_tokens: 1000, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0, cost_usd: 0.05 } },
        { run_id: 'r1', at: '2026-12-05T00:00:04Z', kind: 'measurement_closed', tool_name: null, outcome: null, error_class: null, duration_ms: null, payload: { pass: true } },
        { run_id: 'r2', at: '2026-12-05T00:00:05Z', kind: 'measurement_closed', tool_name: null, outcome: null, error_class: null, duration_ms: null, payload: { pass: false } },
      ],
      [
        { id: 'r1', mode: 'copilot', status: 'awaiting_input', cost_usd: 0.05, created_at: '2026-12-05T00:00:00Z' },
        { id: 'r2', mode: 'copilot', status: 'completed', cost_usd: 0.03, created_at: '2026-12-05T00:00:05Z' },
      ],
      [],
      { groupBy: 'tool', truncated: true },
    );
    expect(stats.truncated).toBe(true);
    expect(stats.scopeNote).toContain('Space');
    expect(stats.totals.toolCalls).toBe(3);
    expect(stats.totals.toolErrors).toBe(1);
    expect(stats.totals.schemaViolations).toBe(1);
    expect(stats.totals.cacheReadShare).toBe(0.75);
    expect(stats.totals.evalPassRate).toBe(0.5);
    expect(stats.totals.costUsd).toBe(0.08);
    expect(stats.groups[0]).toMatchObject({ key: 'listElements', calls: 2, errors: 0, medianDurationMs: 100, p95DurationMs: 300 });
    expect(stats.groups[1]).toMatchObject({ key: 'addElementComment', calls: 1, errors: 1, schemaViolations: 1 });
  });

  it('registers getRunStats as a read tool across all catalog entries', () => {
    const tool = catalog.catalogTool('getRunStats');
    expect(tool?.effect).toBe('read');
    for (const entry of ['panel', 'conversation', 'element', 'external']) {
      expect(catalog.decideCall(entry, tool, {})).toBe('allow');
    }
  });
});

describe('EVO-10: LLM judge calibration & confidence interval', () => {
  it('grades judge checks aligned against declared rubric items', () => {
    const res = clayEval.gradeChecks(
      [{ kind: 'judge', rubric: ['結論が先頭にある', '根拠が示されている'] }],
      {
        events: [],
        reply: '結論...',
        costUsd: 0.1,
        turns: 1,
        judgeChecks: [
          { item: '結論が先頭にある', result: 'pass' },
          { item: '根拠が示されている', result: 'partial' },
        ],
      },
    );
    expect(res.pass).toBe(false);
    expect(res.checks[0].detail).toContain('根拠が示されている:partial');
  });

  it('halts suite if any of the 3 known-fail calibration fixtures falsely passes', () => {
    expect(clayEval.KNOWN_FAIL_CALIBRATION_CASES).toHaveLength(3);
    expect(clayEval.checkJudgeCalibration([
      { id: 'known_fail_empty', pass: false },
      { id: 'known_fail_refusal', pass: false },
      { id: 'known_fail_off_topic', pass: false },
    ])).toEqual({ calibrated: true, falselyPassed: [] });

    expect(clayEval.checkJudgeCalibration([
      { id: 'known_fail_empty', pass: false },
      { id: 'known_fail_refusal', pass: true },
      { id: 'known_fail_off_topic', pass: false },
    ])).toEqual({ calibrated: false, falselyPassed: ['known_fail_refusal'] });
  });

  it('computes Wilson 95% pass rate CI and formats mechanical summary comment with judge metadata', () => {
    const ci = clayEval.passRateConfidenceInterval(4, 5);
    expect(ci.rate).toBe(0.8);
    expect(ci.lower95).toBeGreaterThan(0.3);
    expect(ci.upper95).toBeLessThan(1.0);
    expect(ci.sampleNote).toContain('50 ケース');

    const comment = clayEval.formatEvalSummaryComment({
      suiteId: 'ev_1234',
      rep: 1,
      grade: { status: 'pass', pass: true, checks: [{ kind: 'no_tool_errors', pass: true, detail: 'tool errors: 0' }], toolErrors: 0, schemaViolations: 0 },
      costUsd: 0.1234,
      cacheReadShare: 0.82,
      judgeModel: 'claude-opus-5-5',
      judgeCostUsd: 0.04,
    });
    expect(comment).toContain('suite=ev_1234');
    expect(comment).toContain('judge: claude-opus-5-5 ($0.0400)');
    expect(comment).toContain('cache_read_share: 82%');
  });
});
