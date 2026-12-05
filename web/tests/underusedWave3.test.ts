import { describe, expect, it } from 'vitest';
import { parseChoicesSpec, splitAnswer } from '../src/AIP/ai/chartSpec';

const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const harnessTools = await import(new URL('../../supabase/functions/_shared/harnessTools.ts', import.meta.url).pathname);
const automationTools = await import(new URL('../../supabase/functions/_shared/automationTools.ts', import.meta.url).pathname);
const batchTools = await import(new URL('../../supabase/functions/_shared/batchTools.ts', import.meta.url).pathname);
const heartbeatSignals = await import(new URL('../../supabase/functions/_shared/heartbeatSignals.ts', import.meta.url).pathname);
const copilotTurn = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);

const { catalogTool, decideCall, ENTRY_POLICIES, offeredIn } = catalog;
const { runHarnessTool } = harnessTools;
const { aiWorkerWarning, groupRecentAutomationEvents } = automationTools;
const { validateBatchDependencies } = batchTools;
const { summarizeWaitingWork } = heartbeatSignals;
const { COPILOT_SYSTEM_PROMPT } = copilotTurn;

const EL_ID = '11111111-1111-4111-8111-111111111111';
const DEF_ID = '22222222-2222-4222-8222-222222222222';
const SPACE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SPACE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function mockDb(tables: Record<string, Record<string, unknown>[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      let patch: Record<string, unknown> | null = null;
      const chain = {
        select() { return chain; },
        update(p: Record<string, unknown>) { patch = p; return chain; },
        eq(col: string, val: unknown) { rows = rows.filter((r) => r[col] === val); return chain; },
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then(resolve: (v: { data: unknown[]; error: null }) => void) {
          if (patch) {
            rows = rows.map((r) => ({ ...r, ...patch }));
          }
          resolve({ data: rows, error: null });
        },
      };
      return chain;
    },
  };
}

describe('UND-05: setElementHarness policy & validation', () => {
  it('requires approval in element entry and allows panel / external', () => {
    const tool = catalogTool('setElementHarness');
    expect(tool).toBeTruthy();
    expect(tool.area).toBe('harness');
    expect(tool.effect).toBe('write');
    expect(decideCall('element', tool, { elementId: EL_ID, definitionId: DEF_ID })).toBe('approve');
    expect(decideCall('panel', tool, { elementId: EL_ID, definitionId: DEF_ID })).toBe('allow');
    expect(decideCall('external', tool, { elementId: EL_ID, definitionId: DEF_ID })).toBe('allow');
    expect(decideCall('conversation', tool, { elementId: EL_ID, definitionId: DEF_ID })).toBe('deny');
  });

  it('rejects disabled or cross-space harnesses and binds valid ones', async () => {
    const dbDisabled = mockDb({
      elements: [{ id: EL_ID, title: 'Task', object_id: 'obj-1', objects: { activity_space_id: SPACE_A } }],
      definitions: [{ id: DEF_ID, name: 'Disabled', enabled: false, activity_space_id: SPACE_A }],
    });
    const rDisabled = await runHarnessTool(dbDisabled, 'setElementHarness', { elementId: EL_ID, definitionId: DEF_ID });
    expect(rDisabled.ok).toBe(false);
    expect(rDisabled.error).toContain('無効化');

    const dbCross = mockDb({
      elements: [{ id: EL_ID, title: 'Task', object_id: 'obj-1', objects: { activity_space_id: SPACE_A } }],
      definitions: [{ id: DEF_ID, name: 'Other', enabled: true, activity_space_id: SPACE_B }],
    });
    const rCross = await runHarnessTool(dbCross, 'setElementHarness', { elementId: EL_ID, definitionId: DEF_ID });
    expect(rCross.ok).toBe(false);
    expect(rCross.error).toContain('別の Space');

    const dbOk = mockDb({
      elements: [{ id: EL_ID, title: 'Task', object_id: 'obj-1', objects: { activity_space_id: SPACE_A } }],
      definitions: [{ id: DEF_ID, name: 'Research', enabled: true, activity_space_id: SPACE_A }],
    });
    const rOk = await runHarnessTool(dbOk, 'setElementHarness', { elementId: EL_ID, definitionId: DEF_ID, aiWeight: 'heavy' });
    expect(rOk.ok).toBe(true);
    expect(rOk.data).toMatchObject({ id: EL_ID, definition_id: DEF_ID, ai_weight: 'heavy', harnessName: 'Research' });
  });
});

describe('UND-06: runAutomationNow, AI Worker warning & recent events', () => {
  it('offers runAutomationNow only in panel and external', () => {
    const tool = catalogTool('runAutomationNow');
    expect(tool).toBeTruthy();
    expect(offeredIn('panel', tool)).toBe(true);
    expect(offeredIn('external', tool)).toBe(true);
    expect(offeredIn('element', tool)).toBe(false);
    expect(offeredIn('conversation', tool)).toBe(false);
  });

  it('aiWorkerWarning warns when no active in-Clayware AI Worker exists', () => {
    expect(aiWorkerWarning([])).toContain('AI Worker');
    expect(aiWorkerWarning([{ type: 'ai_agent', status: 'active', ai_config: { runner: 'claude-code' } }])).toContain('AI Worker');
    expect(aiWorkerWarning([{ type: 'ai_agent', status: 'inactive', ai_config: null }])).toContain('AI Worker');
    expect(aiWorkerWarning([{ type: 'ai_agent', status: 'active', ai_config: null }])).toBeNull();
  });

  it('groupRecentAutomationEvents keeps up to 3 newest events per automation', () => {
    const map = groupRecentAutomationEvents([
      { id: '1', automation_id: 'a1', source: 'schedule', status: 'succeeded', element_id: null, run_id: null, error: null, created_at: '2026-12-01T00:00:00Z' },
      { id: '2', automation_id: 'a1', source: 'manual', status: 'failed', element_id: null, run_id: null, error: 'boom', created_at: '2026-12-04T00:00:00Z' },
      { id: '3', automation_id: 'a1', source: 'schedule', status: 'succeeded', element_id: null, run_id: null, error: null, created_at: '2026-12-03T00:00:00Z' },
      { id: '4', automation_id: 'a1', source: 'schedule', status: 'succeeded', element_id: null, run_id: null, error: null, created_at: '2026-12-02T00:00:00Z' },
    ], 3);
    expect(map.get('a1')?.map((e: { id: string }) => e.id)).toEqual(['2', '3', '4']);
  });
});

describe('UND-07: listWaitingWork & listRuns in panel core', () => {
  it('exposes listWaitingWork as a read tool in every entry and puts listRuns in panel core', () => {
    const tool = catalogTool('listWaitingWork');
    expect(tool).toBeTruthy();
    expect(tool.effect).toBe('read');
    for (const entry of ['panel', 'conversation', 'element', 'external']) {
      expect(offeredIn(entry, tool)).toBe(true);
    }
    expect(ENTRY_POLICIES.panel.core).toContain('listRuns');
  });

  it('summarizeWaitingWork groups by kind and preserves oldest since', () => {
    const res = summarizeWaitingWork([
      { kind: 'approval_element', id: 'a2', since: '2026-12-03T10:00:00Z', label: 'Newer', place: 'Element' },
      { kind: 'approval_element', id: 'a1', since: '2026-12-01T10:00:00Z', label: 'Older', place: 'Element' },
      { kind: 'run_failed', id: 'r1', since: '2026-12-02T10:00:00Z', label: 'Failed run', place: 'Element' },
    ]);
    expect(res.total).toBe(3);
    expect(res.byKind[0]).toMatchObject({ kind: 'approval_element', count: 2, oldestSince: '2026-12-01T10:00:00Z' });
    expect(res.items[0].id).toBe('a1');
  });
});

describe('UND-08: createElements batch key & dependsOn validation', () => {
  it('resolves valid DAG dependencies and rejects unknown keys, self-deps, duplicate keys, and cycles', () => {
    const ok = validateBatchDependencies([
      { key: 'a' },
      { key: 'b', dependsOn: ['a'] },
      { key: 'c', dependsOn: ['a', 'b'] },
    ]);
    expect(ok).toEqual({
      ok: true,
      edges: [
        { blockerIndex: 0, waitingIndex: 1 },
        { blockerIndex: 0, waitingIndex: 2 },
        { blockerIndex: 1, waitingIndex: 2 },
      ],
    });

    expect(validateBatchDependencies([{ key: 'a', dependsOn: ['missing'] }]).ok).toBe(false);
    expect(validateBatchDependencies([{ key: 'a', dependsOn: ['a'] }]).ok).toBe(false);
    expect(validateBatchDependencies([{ key: 'a' }, { key: 'a' }]).ok).toBe(false);
    expect(validateBatchDependencies([
      { key: 'a', dependsOn: ['b'] },
      { key: 'b', dependsOn: ['a'] },
    ]).ok).toBe(false);
  });
});

describe('UND-09 & UND-13: setPortfolioDelegation & memory prompt', () => {
  it('forbids setPortfolioDelegation in conversation & element, allows in panel & external', () => {
    const tool = catalogTool('setPortfolioDelegation');
    expect(tool).toBeTruthy();
    expect(offeredIn('panel', tool)).toBe(true);
    expect(offeredIn('external', tool)).toBe(true);
    expect(offeredIn('conversation', tool)).toBe(false);
    expect(offeredIn('element', tool)).toBe(false);
  });

  it('documents memory tools and delegation vs engageDrive in COPILOT_SYSTEM_PROMPT', () => {
    expect(COPILOT_SYSTEM_PROMPT).toContain('remember');
    expect(COPILOT_SYSTEM_PROMPT).toContain('recall_memory');
    expect(COPILOT_SYSTEM_PROMPT).toContain('setPortfolioDelegation');
    expect(COPILOT_SYSTEM_PROMPT).toContain('engageDrive');
    expect(COPILOT_SYSTEM_PROMPT).toContain('listWaitingWork');
  });
});

describe('UND-14: choices fenced block parsing', () => {
  it('parses valid 2..5 option choices blocks with at most 1 recommendation', () => {
    const spec = parseChoicesSpec(JSON.stringify({
      question: '進め方を選んでください',
      options: [{ label: '案A', recommended: true }, { label: '案B' }],
    }));
    expect(spec).toEqual({
      question: '進め方を選んでください',
      options: [{ label: '案A', recommended: true }, { label: '案B' }],
    });
  });

  it('rejects malformed, out-of-range, duplicate, or multi-recommended choices blocks and leaves them as prose', () => {
    expect(parseChoicesSpec('{broken')).toBeNull();
    expect(parseChoicesSpec(JSON.stringify({ options: [{ label: 'only one' }] }))).toBeNull();
    expect(parseChoicesSpec(JSON.stringify({
      options: [1, 2, 3, 4, 5, 6].map((n) => ({ label: `opt ${n}` })),
    }))).toBeNull();
    expect(parseChoicesSpec(JSON.stringify({
      options: [{ label: 'A', recommended: true }, { label: 'B', recommended: true }],
    }))).toBeNull();

    const parts = splitAnswer(
      '確認です。\n```choices\n{"question":"どれ？","options":[{"label":"X","recommended":true},{"label":"Y"}]}\n```\n',
    );
    expect(parts).toEqual([
      { kind: 'text', text: '確認です。\n' },
      { kind: 'choices', spec: { question: 'どれ？', options: [{ label: 'X', recommended: true }, { label: 'Y' }] } },
    ]);

    const bad = splitAnswer('```choices\n{"options":[{"label":"only1"}]}\n```');
    expect(bad).toEqual([{ kind: 'text', text: '```choices\n{"options":[{"label":"only1"}]}\n```' }]);
  });
});
