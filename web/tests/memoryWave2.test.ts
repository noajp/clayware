import { describe, expect, it } from 'vitest';

const retrieve = await import(new URL('../../supabase/functions/_shared/memoryRetrieve.ts', import.meta.url).pathname);
const memDb = await import(new URL('../../supabase/functions/_shared/memoryDb.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const capture = await import(new URL('../../supabase/functions/run-agent/memoryCapture.ts', import.meta.url).pathname);
const harness = await import(new URL('../../supabase/functions/_shared/harnessTools.ts', import.meta.url).pathname);
const defRes = await import(new URL('../../supabase/functions/_shared/definitionResolution.ts', import.meta.url).pathname);
const taskCtx = await import(new URL('../../supabase/functions/run-agent/context.ts', import.meta.url).pathname);
const turnMod = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  layer: 'durable',
  kind: 'fact',
  status: 'active',
  scope: 'space',
  activity_space_id: 'sp1',
  user_id: null,
  title: `Title ${id}`,
  gist: `Gist ${id}`,
  body: `Body ${id}`,
  topic_key: null,
  fingerprint: null,
  element_id: null,
  strategy_id: null,
  integration_name: null,
  origin: 'person',
  created_by: 'u1',
  edited_by: null,
  source_run_id: null,
  source_session_id: null,
  supersedes_id: null,
  pinned: false,
  use_count: 1,
  last_used_at: null,
  expires_at: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  promotion_offered_at: null,
  ...over,
});

describe('memory-turn-block-append-only', () => {
  it('wraps memory index + bodies in <clay-memory>, emits only deltas on turn 2, and marks personal memories', () => {
    const m1 = row('m1', { title: '締日は25日', scope: 'space' });
    const m2 = row('m2', { title: '箇条書き好み', scope: 'personal' });
    const t1 = retrieve.memoryTurnBlock([m1, m2], [m1], [], []);
    expect(t1.blockText).toContain('<clay-memory>');
    expect(t1.blockText).toContain('</clay-memory>');
    expect(t1.blockText).toContain('箇条書き好み（個人）');
    expect(t1.usedIds).toEqual(['m1']);
    expect(t1.nextAnnouncedIndexIds.sort()).toEqual(['m1', 'm2']);

    // Turn 2 with unchanged index & bodies emits nothing
    const t2 = retrieve.memoryTurnBlock([m1, m2], [m1], t1.nextAnnouncedIndexIds, t1.nextAnnouncedBodyIds);
    expect(t2.blockText).toBeNull();
    expect(t2.usedIds).toEqual([]);

    // Turn 3 with a newly added durable memory emits only the delta
    const m3 = row('m3', { title: '請求書はPDF' });
    const t3 = retrieve.memoryTurnBlock([m1, m2, m3], [m1, m3], t1.nextAnnouncedIndexIds, t1.nextAnnouncedBodyIds);
    expect(t3.blockText).toContain('<clay-memory>');
    expect(t3.blockText).toContain('請求書はPDF');
    expect(t3.blockText).not.toContain('締日は25日');
    expect(t3.usedIds).toEqual(['m3']);
  });

  it('keeps buildCopilotTurn staticSystem byte-identical across changing view and memories', async () => {
    const base = { userDb: {} as never, admin: null, supabaseUrl: null, actor: { agent: 'Clay', userId: 'u1' } };
    const a = await turnMod.buildCopilotTurn({ ...base, context: { viewLabel: 'Board', today: '2026-12-01' }, memories: 'M1' });
    const b = await turnMod.buildCopilotTurn({ ...base, context: { viewLabel: 'Calendar', today: '2026-12-05' }, memories: 'M2' });
    expect(a.staticSystem).toBe(b.staticSystem);
  });
});

describe('memory-tools-core-scope', () => {
  it('places memory and harness tools in the right entry cores and marks forget_memory as delete', () => {
    expect(catalog.ENTRY_POLICIES.panel.core).toEqual(expect.arrayContaining(['recall_memory', 'remember', 'readHarness']));
    expect(catalog.ENTRY_POLICIES.conversation.core).toEqual(expect.arrayContaining(['recall_memory', 'remember']));
    expect(catalog.ENTRY_POLICIES.element.core).toEqual(expect.arrayContaining(['recall_memory', 'readHarness', 'listHarnesses']));

    const forget = catalog.catalogTool('forget_memory');
    expect(forget?.effect).toBe('delete');
    expect(catalog.decideCall('conversation', forget, {})).toBe('deny');
    expect(catalog.decideCall('element', forget, {})).toBe('deny');
    expect(catalog.decideCall('panel', forget, {})).toBe('allow');
  });

  it('scopes personal memories to panel only and filters them out for Space-shared runs', () => {
    expect(memDb.memoryIndexFilterOf({ spaceId: 'sp1', includePersonal: true })).toEqual({
      mode: 'space_and_personal', spaceId: 'sp1', filterPersonalFromSearch: false,
    });
    expect(memDb.memoryIndexFilterOf({ spaceId: 'sp1', includePersonal: false })).toEqual({
      mode: 'space_only', spaceId: 'sp1', filterPersonalFromSearch: true,
    });
    expect(memDb.memoryIndexFilterOf({ spaceId: null, includePersonal: false })).toEqual({
      mode: 'all', spaceId: null, filterPersonalFromSearch: false,
    });
  });
});

describe('memory-capture-repair', () => {
  it('slices steps after the last message step and counts action/write/error tool steps', () => {
    const steps = [
      { type: 'message', title: 'first' },
      { type: 'action', title: 'listElements' },
      { type: 'action', title: 'getElement' },
      { type: 'reply', title: 'done 1' },
      { type: 'message', title: 'second' },
      { type: 'status', title: 'thinking' },
      { type: 'action', title: 'Web を検索' },
      { type: 'write', title: 'createElement' },
      { type: 'error', title: 'addElementComment' },
      { type: 'reply', title: 'done 2' },
    ];
    expect(capture.turnStepsSinceLastMessage(steps).map((s: { title: string }) => s.title)).toEqual([
      'thinking', 'Web を検索', 'createElement', 'addElementComment', 'done 2',
    ]);
    expect(capture.turnToolCount(steps)).toBe(3);
    expect(capture.DISTILL_MODEL).toBe('claude-haiku-5-5');
  });

  it('logs purpose=memory_distill run_events on skipped attempts', async () => {
    const inserted: Record<string, unknown>[] = [];
    const admin = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserted.push(row);
          return Promise.resolve({ error: null });
        },
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null }),
            order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }),
          }),
        }),
      }),
    };
    const count = await capture.captureMemories({
      admin, userId: 'u1', scope: 'space', spaceId: 'sp1',
      material: { finishSummary: 's', finishMessage: 'm', stepTitles: [], verdictGaps: [], integrationNames: [], subjectTitle: null, subjectDescription: null },
      call: null, budgetOk: true, thresholdOk: false,
      sourceRunId: 'r1', sourceSessionId: 's1', links: {},
    });
    expect(count).toBe(0);
    expect(inserted.some((r) => r.kind === 'usage' && (r.payload as { purpose?: string; skipped?: string })?.purpose === 'memory_distill' && (r.payload as { skipped?: string })?.skipped === 'threshold')).toBe(true);
  });
});

describe('harness-index-in-context', () => {
  it('resolves Element > Portfolio > Space default with proper scope and skips disabled definitions', () => {
    const byId = new Map([
      ['d-el', { id: 'd-el', name: 'El', enabled: false }],
      ['d-port', { id: 'd-port', name: 'Port', enabled: false }],
      ['d-space', { id: 'd-space', name: 'SpaceDefault', enabled: true }],
    ]);
    const res = defRes.resolveDefinitionWithScope({
      ownId: 'd-el', portfolioIds: ['d-port'], spaceDefaultId: 'd-space', byId,
    });
    expect(res).toEqual({ id: 'd-space', scope: 'space', skippedDisabled: ['El', 'Port'] });

    const byId2 = new Map([
      ['d-port', { id: 'd-port', name: 'Port', enabled: true }],
      ['d-space', { id: 'd-space', name: 'SpaceDefault', enabled: true }],
    ]);
    expect(defRes.resolveDefinitionWithScope({
      ownId: null, portfolioIds: ['d-port'], spaceDefaultId: 'd-space', byId: byId2,
    })).toEqual({ id: 'd-port', scope: 'strategy', skippedDisabled: [] });
  });

  it('formats harnessIndexLines with Space default first, capped at 30 lines, and renders in taskMessage', () => {
    const defs = Array.from({ length: 40 }, (_, i) => ({
      id: `h-${i}`, name: `Harness ${String(i).padStart(2, '0')}`, body: `# 目的\nGoal ${i}`,
    }));
    const index = harness.harnessIndexLines(defs, 'h-25');
    const lines = index.split('\n');
    expect(lines.length).toBeLessThanOrEqual(30);
    expect(lines[0]).toContain('Harness 25');
    expect(lines[0]).toContain('（既定）');

    const msg = taskCtx.taskMessage({
      mode: 'execute', prompt: null,
      element: { id: 'e1', display_id: 'ELE-1', title: 'Test', description: null, status: 'todo', priority: null, due_date: null, labels: [] },
      objectName: null, subElements: [], initiatives: [], comments: [], previousRuns: [], artifacts: [], upstream: [], integrations: [], tables: null,
      harnessIndex: index,
      today: '2026-12-04',
    });
    expect(msg).toContain('# この Space のハーネス');
    expect(msg).toContain('Harness 25');
  });
});
