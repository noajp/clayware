import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chainStatusOf, emptyChain } from '@/ActivitySpace/execution/chain/ExecutionChain';
import { AGENT_RUN_OPEN_STATUSES } from '@/AIP/ai/agentData';
import { STATUS_ORDER } from '@/shared/designTokens';

const runStatus = await import(new URL('../../supabase/functions/_shared/runStatus.ts', import.meta.url).pathname);
const advance = await import(new URL('../../supabase/functions/run-agent/advance.ts', import.meta.url).pathname);
const boardTools = await import(new URL('../../supabase/functions/_shared/boardTools.ts', import.meta.url).pathname);

describe('emptyChain', () => {
  it('has a column for every Status, each one empty — every column renders, empty or not', () => {
    const columns = emptyChain<string>();
    expect(Object.keys(columns)).toEqual([...STATUS_ORDER]);
    for (const s of STATUS_ORDER) expect(columns[s]).toEqual([]);
  });
});

describe('chainStatusOf', () => {
  it('passes a known Status through to its own column', () => {
    for (const s of STATUS_ORDER) expect(chainStatusOf(s)).toBe(s);
  });

  it('reads no Status, and a Status the chain does not have, as To do', () => {
    expect(chainStatusOf(null)).toBe('todo');
    expect(chainStatusOf(undefined)).toBe('todo');
    expect(chainStatusOf('doing')).toBe('todo');
  });
});

describe('D3 open run statuses, human-verb gate & migration', () => {
  it('keeps web AGENT_RUN_OPEN_STATUSES in exact order with _shared/runStatus.ts OPEN_RUN_STATUSES', () => {
    expect([...AGENT_RUN_OPEN_STATUSES]).toEqual([...runStatus.OPEN_RUN_STATUSES]);
    expect(AGENT_RUN_OPEN_STATUSES).toContain('awaiting_input');
  });

  it('excludes human-verb Elements from readyDownstream (D3b)', () => {
    for (const v of ['judge', 'decide', 'approve', 'answer']) {
      expect(boardTools.isHumanElementAction(v)).toBe(true);
    }
    expect(boardTools.isHumanElementAction(null)).toBe(false);
    expect(boardTools.isHumanElementAction('execute')).toBe(false);

    const ready = advance.readyDownstream({
      doneId: 'e0',
      edges: [
        { from_element: 'e0', to_element: 'e-human' },
        { from_element: 'e0', to_element: 'e-ai' },
      ],
      candidates: [
        { id: 'e-human', status: 'todo', ai: true, openRun: false, humanVerb: true },
        { id: 'e-ai', status: 'todo', ai: true, openRun: false, humanVerb: false },
      ],
      statusOf: new Map([['e0', 'done']]),
    });
    expect(ready).toEqual(['e-ai']);
  });

  it('guards 20270226090000_open_runs_awaiting_input.sql with to_regclass, duplicate checks, and revoke execute', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20270226090000_open_runs_awaiting_input.sql', import.meta.url), 'utf8');
    expect(sql).toContain("to_regclass('public.agent_runs') is null");
    expect(sql).toContain("'awaiting_input'");
    expect(sql).toContain("'awaiting_runs'");
    expect(sql).toContain('agent_runs_guard_client');
    expect(sql).toContain('agent_runs_one_open_per_element');
    expect(sql).toContain('having count(*) > 1');
    expect(sql).toContain('revoke execute on function public.agent_runs_guard_client() from public, anon, authenticated');
  });
});
