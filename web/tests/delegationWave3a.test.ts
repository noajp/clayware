import { describe, expect, it } from 'vitest';

const delegation = await import(new URL('../../supabase/functions/_shared/delegationTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const integrationTools = await import(new URL('../../supabase/functions/_shared/integrationTools.ts', import.meta.url).pathname);
const failurePolicy = await import(new URL('../../supabase/functions/_shared/failurePolicy.ts', import.meta.url).pathname);
const definitionMod = await import(new URL('../../supabase/functions/_shared/definition.ts', import.meta.url).pathname);
const agentLoop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const corrEnv = await import(new URL('../../supabase/functions/_shared/correctionEnvelope.ts', import.meta.url).pathname);
const copilotTurn = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);
const clayVoice = await import(new URL('../../supabase/functions/_shared/clayVoice.ts', import.meta.url).pathname);
const webTools = await import(new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname);
const toolImgs = await import(new URL('../../supabase/functions/_shared/toolResultImages.ts', import.meta.url).pathname);

describe('D1 + D8: startElementRuns & stopRuns', () => {
  it('parses workerId, planMode, mode=reply, and validates reply instruction', () => {
    const ok = delegation.parseStartRequests({
      runs: [
        { elementId: 'ELE-1', planMode: true, weight: 'light', workerId: '11111111-1111-1111-1111-111111111111' },
        { elementId: 'ELE-2', mode: 'reply', instruction: '確認お願いします' },
      ],
    });
    expect('requests' in ok && ok.requests).toEqual([
      { elementId: 'ELE-1', mode: 'execute', planMode: true, weight: 'light', workerId: '11111111-1111-1111-1111-111111111111' },
      { elementId: 'ELE-2', mode: 'reply', instruction: '確認お願いします' },
    ]);

    const badReply = delegation.parseStartRequests({ runs: [{ elementId: 'ELE-2', mode: 'reply' }] });
    expect('error' in badReply && badReply.error).toContain('instruction');

    const badWorker = delegation.parseStartRequests({ runs: [{ elementId: 'ELE-1', workerId: 'not-a-uuid' }] });
    expect('error' in badWorker && badWorker.error).toContain('UUID');
  });

  it('requires approval for >=4 runs, ask mode, or >3 cumulative runs (bypassing PERMISSION_ZERO)', () => {
    expect(delegation.startRunsNeedsApproval({ requestCount: 3, approvalMode: 'auto' })).toBe(false);
    expect(delegation.startRunsNeedsApproval({ requestCount: 4, approvalMode: 'auto' })).toBe(true);
    expect(delegation.startRunsNeedsApproval({ requestCount: 1, approvalMode: 'ask' })).toBe(true);
    expect(delegation.startRunsNeedsApproval({ requestCount: 2, approvalMode: 'auto', priorStartedThisTurn: 2 })).toBe(true);
  });

  it('renders dedicated ApprovalDisplay for startElementRuns and updateInitiative delegation=auto', () => {
    const d1 = integrationTools.approvalDisplayForCall(new Map(), {
      id: 'c1',
      name: 'startElementRuns',
      input: { runs: [{ elementId: 'ELE-1' }, { elementId: 'ELE-2' }, { elementId: 'ELE-3' }, { elementId: 'ELE-4' }] },
    });
    expect(d1.title).toBe('AI に 4 件の実行を任せる');
    expect(d1.rememberable).toBe(false);

    const d9 = integrationTools.approvalDisplayForCall(new Map(), {
      id: 'c2',
      name: 'updateInitiative',
      input: { id: '11111111-1111-1111-1111-111111111111', delegation: 'auto' },
    });
    expect(d9.title).toContain('auto');
    expect(d9.preview).toContain('人の確認なしで完了');
    expect(d9.rememberable).toBe(false);
  });

  it('refuses human verb for execute, allows done/human verb for reply, and keeps queued on 503 start failure', async () => {
    const updates: Record<string, unknown>[] = [];
    const comments: Record<string, unknown>[] = [];
    const elements: Record<string, Record<string, unknown>> = {
      '11111111-1111-1111-1111-111111111111': {
        id: '11111111-1111-1111-1111-111111111111', title: 'Decision Item', display_id: 'ELE-1',
        status: 'todo', action: 'decide', object_id: null, activity_space_id: 'sp1', definition_id: null,
        claimed_by: null, claim_expires_at: null,
      },
      '22222222-2222-2222-2222-222222222222': {
        id: '22222222-2222-2222-2222-222222222222', title: 'Done Item', display_id: 'ELE-2',
        status: 'done', action: 'decide', object_id: null, activity_space_id: 'sp1', definition_id: null,
        claimed_by: null, claim_expires_at: null,
      },
      '33333333-3333-3333-3333-333333333333': {
        id: '33333333-3333-3333-3333-333333333333', title: 'Retry Item', display_id: 'ELE-3',
        status: 'todo', action: 'research', object_id: null, activity_space_id: 'sp1', definition_id: null,
        claimed_by: null, claim_expires_at: null,
      },
    };
    const fakeDb = {
      from: (table: string) => {
        if (table === 'elements') {
          return {
            select: () => ({
              eq: (_col: string, val: string) => ({
                maybeSingle: async () => ({ data: elements[val] ?? null }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
          };
        }
        if (table === 'element_assignees') {
          return { select: () => ({ eq: async () => ({ data: [] }) }) };
        }
        if (table === 'element_edges') {
          return { select: () => ({ eq: () => ({ eq: async () => ({ count: 0 }) }) }) };
        }
        if (table === 'element_comments') {
          return {
            insert: (row: Record<string, unknown>) => {
              comments.push(row);
              return { select: () => ({ maybeSingle: async () => ({ data: { id: 'cmt-1' } }) }) };
            },
          };
        }
        if (table === 'agent_runs') {
          return {
            select: () => ({
              eq: () => ({
                in: () => ({
                  order: () => ({ limit: async () => ({ data: [] }) }),
                }),
              }),
            }),
            insert: (row: Record<string, unknown>) => ({
              select: () => ({ single: async () => ({ data: { id: `run-${row.element_id}` }, error: null }) }),
            }),
            update: (patch: Record<string, unknown>) => {
              updates.push(patch);
              return { eq: () => ({ eq: async () => ({ error: null }) }) };
            },
          };
        }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) };
      },
    };

    const res = await delegation.startElementRuns(
      {
        db: fakeDb as never,
        userId: 'u1',
        startEngine: async (runId: string) =>
          runId.includes('33333333') ? { ok: false, status: 503 } : { ok: true, status: 200 },
      },
      [
        { elementId: '11111111-1111-1111-1111-111111111111', mode: 'execute' },
        { elementId: '22222222-2222-2222-2222-222222222222', mode: 'reply', instruction: '根拠を教えて' },
        { elementId: '33333333-3333-3333-3333-333333333333', mode: 'execute' },
      ],
    );

    expect(res.refused).toHaveLength(1);
    expect(res.refused[0].reason).toContain('人の判断の動詞');
    expect(res.started).toHaveLength(2);
    expect(res.started[0].mode).toBe('reply');
    expect(comments).toHaveLength(1);
    expect(comments[0].content).toBe('根拠を教えて');
    expect(res.started[1].queuedPendingRetry).toBe(true);
    // 503 did NOT cancel the run
    expect(updates.every((u) => u.status !== 'cancelled')).toBe(true);
  });
});

describe('D6: fixed-vocabulary background notices & role=system passthrough', () => {
  it('never includes untrusted Element titles in delegation notices and deduplicates deliveredRuns', () => {
    const runs = [
      { runId: 'aaaaaaaa-1111-1111-1111-111111111111', displayId: 'ELE-12', status: 'completed', verdictResult: 'pass' as const },
      { runId: 'bbbbbbbb-2222-2222-2222-222222222222', displayId: 'ELE-13', status: 'awaiting_approval', verdictResult: null },
      { runId: 'cccccccc-3333-3333-3333-333333333333', displayId: 'ELE-14', status: 'running', verdictResult: null },
    ];
    const fresh = delegation.settledUnreportedRuns(runs, ['aaaaaaaa-1111-1111-1111-111111111111']);
    expect(fresh.map((r: { runId: string }) => r.runId)).toEqual(['bbbbbbbb-2222-2222-2222-222222222222']);

    const text = delegation.formatDelegationNotice(runs.slice(0, 2));
    expect(text).toBe('委任した実行の状態: ELE-12 completed (verdict pass), ELE-13 awaiting_approval。詳細は getRunReport。');
    expect(delegation.supportsMidConversationSystem('claude-sonnet-5-5')).toBe(true);
    expect(delegation.supportsMidConversationSystem('claude-haiku-5-5')).toBe(true);
    expect(delegation.supportsMidConversationSystem('custom-external-model')).toBe(false);
  });

  it('pure message helpers pass through role=system cleanly', () => {
    const msgs = [
      { role: 'user' as const, content: 'hello' },
      { role: 'system' as const, content: '委任した実行の状態: ELE-1 completed。詳細は getRunReport。' },
      { role: 'assistant' as const, content: [{ type: 'text', text: '了解しました' }] },
    ];
    expect(clayVoice.revisedSinceLastMessage(msgs)).toBe(false);
    expect(webTools.conversationFileIds(msgs)).toEqual([]);
    expect(toolImgs.stripToolResultImages(msgs)).toHaveLength(3);
  });
});

describe('D9: updateInitiative delegation policy & chat approval gate', () => {
  it('denies updateInitiative with delegation in conversation/element entries and requires approval for auto in panel', async () => {
    const tool = catalog.catalogTool('updateInitiative');
    expect(tool).toBeTruthy();
    expect(catalog.decideCall('conversation', tool, { id: 'x', delegation: 'auto' })).toBe('deny');
    expect(catalog.decideCall('element', tool, { id: 'x', delegation: 'auto' })).toBe('deny');
    expect(catalog.decideCall('panel', tool, { id: 'x', delegation: 'auto' })).toBe('allow');

    const turn = await copilotTurn.buildCopilotTurn({
      userDb: {} as never, admin: null, context: {}, supabaseUrl: null,
      actor: { agent: 'Agent', userId: 'u1' },
    });
    expect(turn.kindOf('updateInitiative')).toBe('write');
    expect(turn.needsApproval({ id: 'c1', name: 'updateInitiative', input: { id: 's1', delegation: 'auto' } })).toBe(true);
    expect(turn.needsApproval({ id: 'c2', name: 'updateInitiative', input: { id: 's1', delegation: 'manual' } })).toBe(false);
    expect(turn.needsApproval({ id: 'c3', name: 'updateInitiative', input: { id: 's1', name: 'New' } })).toBe(false);
  });
});

describe('D12: revisions_exhausted retry policy drives LoopLimits.maxRevisions & correctionEnvelope.maxAttempts', () => {
  it('reads revisions_exhausted retry from definition (1..5), defaults to 2, and bounds runLoop send-backs', async () => {
    const def = definitionMod.parseDefinition('# 失敗\n- 差し戻し枯渇: 再試行 4 回、通知先: inbox');
    expect(failurePolicy.maxRevisionsOf(def)).toBe(4);
    expect(failurePolicy.maxRevisionsOf(null)).toBe(2);

    const env = corrEnv.correctionEnvelopeOf({
      unit: { id: 'e1', title: 'Task' },
      source: 'verifier',
      reason: ['missing source'],
      evidence: { verifyStepIdx: 1, artifactIds: [] },
      attempt: 1,
      maxAttempts: 5,
    });
    expect(env.maxAttempts).toBe(5);
    expect(corrEnv.formatCorrectionEnvelope(env)).toContain('上限 5 回');

    // runLoop with maxRevisions: 1 sends back only once before accepting completed finish
    let verifyCalls = 0;
    const state = { messages: [{ role: 'user' as const, content: 'do it' }], turns: 0, nudges: 0, revisions: 0 };
    const outcome = await agentLoop.runLoop(state, {
      callModel: async () => ({
        content: [{ type: 'tool_use', id: `f-${verifyCalls}`, name: 'finish', input: { outcome: 'completed', summary: 'done', message: 'done' } }],
        stop_reason: 'tool_use',
        usage: {},
      }),
      kindOf: () => 'finish',
      needsApproval: () => false,
      execute: async () => ({ content: 'ok', finish: { outcome: 'completed', summary: 'done', message: 'done' } }),
      verify: async () => {
        verifyCalls += 1;
        return { pass: false, gaps: ['still missing'] };
      },
      onUsage: async () => {},
      budgetExceeded: () => false,
      cancelled: async () => false,
    }, { maxTurnsThisCall: 10, maxTotalTurns: 10, deadline: Date.now() + 60_000, maxRevisions: 1 });

    expect(outcome.kind).toBe('finished');
    expect(verifyCalls).toBe(1);
    expect(state.revisions).toBe(1);
  });
});
