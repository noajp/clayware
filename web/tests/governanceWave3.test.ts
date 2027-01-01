import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentRunEvents } from '@/Function/audit/auditModel';
import { deletedOf as webDeletedOf, flattenDeleted } from '@/AIP/ai/copilotSteps';
import { findPendingApproval, routeComposerSubmit, shouldDrainQueuedMessage } from '@/AIP/ai/copilotQueue';
import type { CopilotApproval, CopilotMessage } from '@/AIP/ai/useClaywareCopilot';

const boardTools = await import(new URL('../../supabase/functions/_shared/boardTools.ts', import.meta.url).pathname);
const catalog = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const createdEntities = await import(new URL('../../supabase/functions/_shared/createdEntities.ts', import.meta.url).pathname);
const clayVoice = await import(new URL('../../supabase/functions/_shared/clayVoice.ts', import.meta.url).pathname);
const runEvents = await import(new URL('../../supabase/functions/_shared/runEvents.ts', import.meta.url).pathname);
const copilotAnchor = await import(new URL('../../supabase/functions/_shared/copilotAnchor.ts', import.meta.url).pathname);

/** Minimal PostgREST mock builder for testing boardTools delete/undo behavior. */
function makeMockDb(handlers: {
  deleteRows?: Record<string, { id: string }[]>;
  selectRows?: Record<string, unknown[]>;
  insertCapture?: { table: string; row: unknown }[];
}) {
  const from = (table: string) => {
    let mode: 'select' | 'delete' | 'insert' | 'update' = 'select';
    const chain: Record<string, unknown> = {
      select: () => chain,
      delete: () => { mode = 'delete'; return chain; },
      insert: (row: unknown) => {
        mode = 'insert';
        handlers.insertCapture?.push({ table, row });
        return chain;
      },
      update: () => { mode = 'update'; return chain; },
      eq: () => chain,
      in: () => chain,
      not: () => chain,
      or: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        if (mode === 'update') return { data: { id: 'run-1' }, error: null };
        const rows = handlers.selectRows?.[table] ?? [];
        return { data: rows[0] ?? null, error: null };
      },
      single: async () => {
        if (mode === 'insert') return { data: { id: 'act-1' }, error: null };
        const rows = handlers.selectRows?.[table] ?? [];
        return { data: rows[0] ?? null, error: null };
      },
      then: (resolve: (v: unknown) => void) => {
        if (mode === 'delete') {
          resolve({ data: handlers.deleteRows?.[table] ?? [], error: null });
          return;
        }
        if (mode === 'insert') {
          resolve({ data: { id: 'row-1' }, error: null });
          return;
        }
        resolve({ data: handlers.selectRows?.[table] ?? [], error: null });
      },
    };
    return chain;
  };
  return { from };
}

describe('G2-undo-restore', () => {
  it('orders deletion rows parent-first while preserving relative order', () => {
    const rows = [
      { id: 'd-child-1', element_id: 'e-c1', parent_id: 'e-p1' },
      { id: 'd-parent-1', element_id: 'e-p1', parent_id: null },
      { id: 'd-child-2', element_id: 'e-c2', parent_id: 'e-p2' },
      { id: 'd-parent-2', element_id: 'e-p2', parent_id: null },
    ];
    const ordered = boardTools.orderDeletionsParentFirst(rows);
    expect(ordered.map((r: { id: string }) => r.id)).toEqual([
      'd-parent-1', 'd-parent-2', 'd-child-1', 'd-child-2',
    ]);
  });

  it('extracts undo batches in createdEntities.deletedOf and ignores empty or non-delete tools', () => {
    expect(createdEntities.deletedOf('updateElement', { undo: { deletionIds: ['d1'], count: 1 } })).toBeUndefined();
    expect(createdEntities.deletedOf('deleteElement', { id: 'e1', deleted: true })).toBeUndefined();
    expect(createdEntities.deletedOf('deleteObject', {
      id: 'o1',
      deleted: true,
      undo: { deletionIds: ['d1', 'd2'], count: 2, asPersonal: true, titles: ['Alpha', 'Beta'] },
    })).toEqual({
      deletionIds: ['d1', 'd2'],
      count: 2,
      asPersonal: true,
      titles: ['Alpha', 'Beta'],
    });
  });

  it('refuses deleteElement when 0 rows were actually deleted (RLS / missing)', async () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const db = makeMockDb({
      selectRows: { elements: [{ id: uuid }] },
      deleteRows: { elements: [] },
    });
    const res = await boardTools.runBoardTool(
      db,
      'deleteElement',
      { id: uuid },
      { agent: 'Agent', userId: 'u1' },
    );
    expect(res.ok).toBe(false);
    expect(res.refused).toBe(true);
  });

  it('attaches undo on deleteElement only when element_deletions has rows', async () => {
    const uuid = '11111111-1111-4111-8111-111111111111';
    const dbWithUndo = makeMockDb({
      selectRows: {
        elements: [{ id: uuid, parent_id: null }],
        element_deletions: [{ id: 'del-1', element_id: uuid, title: 'Task A', deleted_at: '2026-12-05T00:00:00Z' }],
      },
      deleteRows: { elements: [{ id: uuid }] },
    });
    const r1 = await boardTools.runBoardTool(dbWithUndo, 'deleteElement', { id: uuid }, { agent: 'Agent', userId: 'u1' });
    expect(r1.ok).toBe(true);
    expect(r1.data.undo).toEqual({ deletionIds: ['del-1'], count: 1, asPersonal: false, titles: ['Task A'] });

    const dbNoUndo = makeMockDb({
      selectRows: { elements: [{ id: uuid, parent_id: null }], element_deletions: [] },
      deleteRows: { elements: [{ id: uuid }] },
    });
    const r2 = await boardTools.runBoardTool(dbNoUndo, 'deleteElement', { id: uuid }, { agent: 'Agent', userId: 'u1' });
    expect(r2.ok).toBe(true);
    expect(r2.data.undo).toBeUndefined();
  });

  it('exposes listDeletedElements (read) & restoreElements (write) to panel + external, not element', () => {
    const listTool = catalog.catalogTool('listDeletedElements');
    const restoreTool = catalog.catalogTool('restoreElements');
    expect(listTool?.effect).toBe('read');
    expect(restoreTool?.effect).toBe('write');
    expect(catalog.decideCall('panel', listTool, {})).toBe('allow');
    expect(catalog.decideCall('external', listTool, {})).toBe('allow');
    expect(catalog.decideCall('element', listTool, {})).toBe('deny');
    expect(catalog.decideCall('panel', restoreTool, { deletionIds: [] })).toBe('allow');
    expect(catalog.decideCall('external', restoreTool, { deletionIds: [] })).toBe('allow');
    expect(catalog.decideCall('element', restoreTool, { deletionIds: [] })).toBe('deny');
    expect(catalog.decideCall('conversation', restoreTool, { deletionIds: [] })).toBe('deny');
  });

  it('parses and dedupes deleted batches on the web side', () => {
    const parsed = webDeletedOf({ deleted: { deletionIds: ['d1', 'd2'], count: 2, asPersonal: true } });
    expect(parsed).toEqual({ deletionIds: ['d1', 'd2'], count: 2, asPersonal: true });
    const flat = flattenDeleted([
      { name: 'deleteObject', deleted: parsed },
      { name: 'deleteObject', deleted: parsed },
    ]);
    expect(flat).toHaveLength(1);
  });
});

describe('G7-unbacked-claim-check (Stage 1)', () => {
  const isWrite = (name: string) =>
    ['createElement', 'updateElement', 'addElementComment', 'saveGeneratedFile', 'remember', 'propose_connection'].includes(name);

  it('tracks succeeded/failed writes since the latest human message across slices and approval turns', () => {
    const messages = [
      // Prior turn: should be ignored
      { role: 'user', content: 'Create old task' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'old1', name: 'createElement', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'old1', is_error: true, content: 'fail' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Failed' }] },
      // Current turn: spans multiple assistant/tool_result slices
      { role: 'user', content: 'Comment on ELE-1 and remember the rule' },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'r1', name: 'getElement', input: {} },
          { type: 'tool_use', id: 'w1', name: 'addElementComment', input: {} },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'r1', content: '{}' },
          { type: 'tool_result', tool_use_id: 'w1', is_error: true, content: 'denied' },
          { type: 'text', text: 'Approval note' },
        ],
      },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'w2', name: 'remember', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w2', content: '{"ok":true}' }] },
    ];
    const ledger = clayVoice.turnWriteLedger(messages, isWrite);
    expect(ledger.succeeded).toEqual(['remember']);
    expect(ledger.failed).toEqual(['addElementComment']);
    expect(ledger.unbackedFailed).toEqual(['addElementComment']);
  });

  it('clears a tool from unbackedFailed if a retry of the same tool later succeeded in the turn', () => {
    const messages = [
      { role: 'user', content: 'Update task' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'u1', name: 'updateElement', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', is_error: true, content: 'bad arg' }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'u2', name: 'updateElement', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u2', content: '{"ok":true}' }] },
    ];
    const ledger = clayVoice.turnWriteLedger(messages, isWrite);
    expect(ledger.succeeded).toEqual(['updateElement']);
    expect(ledger.failed).toEqual(['updateElement']);
    expect(ledger.unbackedFailed).toEqual([]);
  });
});

describe('G8-permission-audit', () => {
  it('widens agent_actions_decision_source_check safely with to_regclass guard', () => {
    const sql = readFileSync(
      new URL('../../supabase/migrations/20270302090000_agent_actions_delegation_source.sql', import.meta.url),
      'utf8',
    );
    expect(sql).toContain("to_regclass('public.agent_actions')");
    expect(sql).toContain("'delegation'");
    expect(sql).toContain("'compensation'");
    expect(sql).not.toMatch(/^\s*(begin|commit)\s*;/im);
    expect(sql).not.toMatch(/\b(concurrently|vacuum)\b/i);
  });

  it('formats delegation lifts distinctly in agentRunEvents', () => {
    const events = agentRunEvents(
      [{ idx: 1, type: 'action', title: 'gmail_send', detail: 'sent', created_at: '2026-12-05T00:00:01Z' }],
      [{ status: 'executed', summary: 'Send email', created_at: '2026-12-05T00:00:00Z', decision_source: 'delegation' }],
    );
    expect(events[0].kind).toBe('approval');
    expect(events[0].reason).toBe('全委任により自動実行: Send email');
  });

  it('attaches payload.gate on write tool_call events only and never raw values', async () => {
    const inserts: { table: string; row: unknown }[] = [];
    const db = makeMockDb({ insertCapture: inserts });
    const sink = runEvents.makeRunEventSink(
      db,
      { id: 'run-1', activity_space_id: 'space-1' },
      undefined,
      (call: { name: string }) => (call.name === 'createElement' ? 'none' : null),
    );
    await sink.toolCall({ id: 'c1', name: 'listElements', input: { secretToken: 'shh-123' } });
    await sink.toolCall({ id: 'c2', name: 'createElement', input: { title: 'Very secret payload' } });

    const eventRows = inserts.filter((i) => i.table === 'run_events').map((i) => i.row as Record<string, unknown>);
    expect(eventRows).toHaveLength(2);
    expect(eventRows[0].payload).toEqual({ call_id: 'c1' });
    expect(eventRows[1].payload).toEqual({ call_id: 'c2', gate: 'none' });
    expect(JSON.stringify(eventRows)).not.toContain('shh-123');
    expect(JSON.stringify(eventRows)).not.toContain('Very secret payload');
  });

  it('records approval_stop in run_events during persistCopilotApproval', async () => {
    const inserts: { table: string; row: unknown }[] = [];
    const db = makeMockDb({ insertCapture: inserts });
    await copilotAnchor.persistCopilotApproval({
      admin: db,
      run: { id: 'run-1', triggered_by: 'user-1', activity_space_id: 'space-1' },
      pending: { calls: [{ id: 'tc-1', name: 'gmail_send', input: { to: 'a@example.com' } }], partial: [] },
      messages: [],
      turns: 1,
      nudges: 0,
      displays: [{
        integration: 'Gmail', operation: 'Send', destination: 'a@example.com',
        detail: null, effect: 'write', critical: 'send', rememberable: false,
      }],
      integrationId: 'int-1',
    });
    const stopEvent = inserts.find(
      (i) => i.table === 'run_events' && (i.row as { kind?: string }).kind === 'approval_stop',
    )?.row as Record<string, unknown> | undefined;
    expect(stopEvent).toBeDefined();
    expect((stopEvent?.payload as { calls?: string[]; input_hash?: string })?.calls).toEqual(['gmail_send']);
    expect((stopEvent?.payload as { input_hash?: string })?.input_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('G13-midturn-message', () => {
  const pendingCard: CopilotApproval = {
    calls: [],
    inputHash: 'abc123',
    status: 'pending',
    runId: 'run-1',
    actionId: 'act-1',
  };

  it('routes streaming input to queue, approval-pending input to decline (even "yes"), and idle to send', () => {
    expect(routeComposerSubmit({ streaming: true, stopping: false, pendingApproval: null, text: 'Next step' }))
      .toEqual({ action: 'queue', text: 'Next step' });
    expect(routeComposerSubmit({ streaming: false, stopping: false, pendingApproval: pendingCard, text: 'yes' }))
      .toEqual({ action: 'decline_approval', approval: pendingCard, note: 'yes' });
    expect(routeComposerSubmit({ streaming: false, stopping: false, pendingApproval: pendingCard, text: 'Change recipient' }))
      .toEqual({ action: 'decline_approval', approval: pendingCard, note: 'Change recipient' });
    expect(routeComposerSubmit({ streaming: false, stopping: false, pendingApproval: null, text: 'Hello' }))
      .toEqual({ action: 'send', text: 'Hello' });
    expect(routeComposerSubmit({ streaming: false, stopping: true, pendingApproval: null, text: 'Hello' }))
      .toEqual({ action: 'noop' });
  });

  it('drains queued message ONLY on awaiting_input (never paused or awaiting_approval)', () => {
    expect(shouldDrainQueuedMessage('awaiting_input')).toBe(true);
    expect(shouldDrainQueuedMessage('paused')).toBe(false);
    expect(shouldDrainQueuedMessage('awaiting_approval')).toBe(false);
    expect(shouldDrainQueuedMessage('failed')).toBe(false);
    expect(shouldDrainQueuedMessage('cancelled')).toBe(false);
    expect(shouldDrainQueuedMessage(null)).toBe(false);
  });

  it('finds the latest pending approval card across messages', () => {
    const msgs: CopilotMessage[] = [
      { role: 'assistant', content: 'Old', approvals: [{ ...pendingCard, status: 'executed' }] },
      { role: 'assistant', content: 'New', approvals: [pendingCard] },
    ];
    expect(findPendingApproval(msgs)).toEqual(pendingCard);
  });
});
