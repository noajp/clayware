import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { latestPlanFromSteps, liveTurnFromSteps, planOf, questionRefsOf, startProposalOf } from '../src/AIP/ai/copilotSteps';
import { toKeptMessages, type CopilotMessage } from '../src/AIP/ai/useClaywareCopilot';
import { filterStartableElementIds } from '../src/AIP/ai/StartRunsCard';
import { sessionIndicatorOf } from '../src/hooks/useAiConversations';

const dispatch = await import(new URL('../../supabase/functions/run-agent/dispatch.ts', import.meta.url).pathname);
const qt = await import(new URL('../../supabase/functions/_shared/questionTickets.ts', import.meta.url).pathname);
const planStepsMod = await import(new URL('../../supabase/functions/_shared/planSteps.ts', import.meta.url).pathname);
const copilotSession = await import(new URL('../../supabase/functions/_shared/copilotSession.ts', import.meta.url).pathname);

const { CHAT_ASK_QUESTION_TOOL, validateChatTicket } = qt;
const { normalizePlanSteps, serializePlanStepDetail } = planStepsMod;
const { resumedAssistantMessage, shouldNotifyChatTurn, stoppedAssistantMessage } = copilotSession;

const migrationSql = readFileSync(
  new URL('../../supabase/migrations/20270301090000_question_tickets_copilot_rls.sql', import.meta.url),
  'utf8',
);

describe('CUX-05: ask_question in Copilot chat + private RLS', () => {
  it('migration guards tables, sets default on tried, and isolates copilot tickets to triggered_by', () => {
    expect(migrationSql).toContain("to_regclass('public.question_tickets')");
    expect(migrationSql).toContain("to_regclass('public.agent_runs')");
    expect(migrationSql).toContain("alter column tried set default ''");
    expect(migrationSql).toContain('drop policy if exists question_tickets_select on public.question_tickets');
    expect(migrationSql).toContain("r.mode = 'copilot'");
    expect(migrationSql).toContain('r.triggered_by = auth.uid()');
    expect(migrationSql).toContain("r.mode <> 'copilot'");
    expect(migrationSql).not.toMatch(/^\s*(begin|commit)\s*;/im);
    expect(migrationSql).not.toMatch(/\b(concurrently|vacuum)\b/i);
  });

  it('answerAllowed admits both execute and chat drivers', () => {
    expect(dispatch.answerAllowed('chat')).toBe(true);
    expect(dispatch.answerAllowed('execute')).toBe(true);
    expect(dispatch.answerAllowed('converse')).toBe(false);
    expect(dispatch.answerAllowed('heartbeat')).toBe(false);
  });

  it('validateChatTicket accepts chat questions without tried and enforces 2..5 options', () => {
    expect(CHAT_ASK_QUESTION_TOOL.name).toBe('ask_question');
    const ok = validateChatTicket({
      question: 'どの出力形式にしますか？',
      options: [{ label: 'PDF', recommended: true }, { label: 'Markdown' }],
      context: { decision: '資料の形式が決まります' },
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.tried).toBe('');
      expect(ok.value.options).toEqual([{ label: 'PDF', recommended: true }, { label: 'Markdown' }]);
    }

    const tooFew = validateChatTicket({ question: '確認', options: [{ label: 'はい' }] });
    expect(tooFew.ok).toBe(false);

    const dupRec = validateChatTicket({
      question: '確認',
      options: [{ label: 'A', recommended: true }, { label: 'B', recommended: true }],
    });
    expect(dupRec.ok).toBe(false);
  });

  it('preserves questions in toKeptMessages and parses question steps in liveTurnFromSteps', () => {
    const msgs: CopilotMessage[] = [
      { role: 'user', content: '進めて' },
      { role: 'assistant', content: '確認させてください', questions: [{ ticketId: 'tk-1' }], done: true },
    ];
    const kept = toKeptMessages(msgs);
    expect(kept[1].questions).toEqual([{ ticketId: 'tk-1' }]);

    const live = liveTurnFromSteps([
      { type: 'message', title: '進めて', detail: '進めて' },
      { type: 'question', title: '質問: 形式は？', detail: JSON.stringify({ ticketId: 'tk-1', question: '形式は？' }) },
      { type: 'question', title: '回答待ち', detail: JSON.stringify({ ticketIds: ['tk-1', 'tk-2'] }) },
    ]);
    expect(live.questions).toEqual([{ ticketId: 'tk-1' }, { ticketId: 'tk-2' }]);
    expect(questionRefsOf({ type: 'question', title: 'bad', detail: 'not-json' })).toEqual([]);
  });
});

describe('CUX-06 & CUX-20: record_plan structured steps & latest plan extraction', () => {
  it('normalizePlanSteps supports structured {title, status} and legacy string arrays', () => {
    expect(normalizePlanSteps(['調べる', 'まとめる'])).toEqual([
      { title: '調べる', status: 'todo' },
      { title: 'まとめる', status: 'todo' },
    ]);
    expect(normalizePlanSteps([
      { title: '調査', status: 'done' },
      { title: '作成', status: 'in_progress' },
      { title: '確認', status: 'unknown' },
      { title: '   ', status: 'todo' },
    ])).toEqual([
      { title: '調査', status: 'done' },
      { title: '作成', status: 'in_progress' },
      { title: '確認', status: 'todo' },
    ]);
  });

  it('planOf rejects malformed JSON and parses valid plan step details', () => {
    expect(planOf(null)).toBeNull();
    expect(planOf('1. 調べる\n2. 書く')).toBeNull();
    expect(planOf('{"steps": []}')).toBeNull();
    const detail = serializePlanStepDetail([
      { title: 'Step 1', status: 'done' },
      { title: 'Step 2', status: 'in_progress' },
    ]);
    expect(planOf(detail)).toEqual([
      { title: 'Step 1', status: 'done' },
      { title: 'Step 2', status: 'in_progress' },
    ]);
  });

  it('liveTurnFromSteps and latestPlanFromSteps return the newest plan step, and toKeptMessages preserves plan', () => {
    const first = serializePlanStepDetail([{ title: 'A', status: 'todo' }]);
    const second = serializePlanStepDetail([{ title: 'A', status: 'done' }, { title: 'B', status: 'in_progress' }]);
    const steps = [
      { type: 'message', title: 'やって', detail: 'やって' },
      { type: 'plan', title: '実行計画', detail: first },
      { type: 'plan', title: '実行計画', detail: 'corrupted' },
      { type: 'plan', title: '実行計画', detail: second },
    ];
    expect(liveTurnFromSteps(steps).plan).toEqual([
      { title: 'A', status: 'done' },
      { title: 'B', status: 'in_progress' },
    ]);
    expect(latestPlanFromSteps(steps)).toEqual([
      { title: 'A', status: 'done' },
      { title: 'B', status: 'in_progress' },
    ]);

    const kept = toKeptMessages([
      { role: 'assistant', content: '完了', plan: [{ title: 'A', status: 'done' }] },
    ]);
    expect(kept[0].plan).toEqual([{ title: 'A', status: 'done' }]);

    const resumed = resumedAssistantMessage({ text: 'ok', plan: [{ title: 'A', status: 'done' }] });
    expect(resumed.plan).toEqual([{ title: 'A', status: 'done' }]);
    const stopped = stoppedAssistantMessage({ text: 'partial', plan: [{ title: 'A', status: 'in_progress' }] });
    expect(stopped.plan).toEqual([{ title: 'A', status: 'in_progress' }]);
  });
});

describe('CUX-08: StartRunsCard proposal parsing & startable filtering', () => {
  it('parses start_request steps and ignores invalid ones', () => {
    const step = {
      type: 'start_request',
      title: '実行の開始を提案しました',
      detail: JSON.stringify({ elementIds: ['e1', 'e2'], titles: ['調査', '執筆'] }),
    };
    expect(startProposalOf(step)).toEqual({ elementIds: ['e1', 'e2'], titles: ['調査', '執筆'] });
    expect(startProposalOf({ type: 'start_request', title: 'x', detail: 'bad' })).toBeNull();
    expect(liveTurnFromSteps([{ type: 'message', title: 'go', detail: 'go' }, step]).startRequests)
      .toEqual([{ elementIds: ['e1', 'e2'], titles: ['調査', '執筆'] }]);
  });

  it('filterStartableElementIds excludes done, cancelled, missing, open-run, started, and blocked Elements', () => {
    const res = filterStartableElementIds({
      elementIds: ['ok', 'done', 'cancelled', 'missing', 'busy', 'alreadyStarted', 'blocked'],
      elementStatus: new Map([
        ['ok', 'todo'],
        ['done', 'done'],
        ['cancelled', 'cancelled'],
        ['busy', 'in_progress'],
        ['alreadyStarted', 'todo'],
        ['blocked', 'todo'],
      ]),
      runStatuses: { busy: 'running' },
      startedIds: new Set(['alreadyStarted']),
      blockedIds: new Set(['blocked']),
    });
    expect(res.startable).toEqual(['ok']);
    expect(res.skipped).toEqual(['done', 'cancelled', 'missing', 'busy']);
  });
});

describe('CUX-15: background turn notifications and sidebar session indicators', () => {
  it('shouldNotifyChatTurn fires on multi-slice turns, waiting stops, and unattended resumes', () => {
    expect(shouldNotifyChatTurn({ continuations: 0, outcomeKind: 'finished' })).toBe(false);
    expect(shouldNotifyChatTurn({ continuations: 1, outcomeKind: 'finished' })).toBe(true);
    expect(shouldNotifyChatTurn({ continuations: 0, outcomeKind: 'approval' })).toBe(true);
    expect(shouldNotifyChatTurn({ continuations: 0, outcomeKind: 'question' })).toBe(true);
    expect(shouldNotifyChatTurn({ continuations: 0, outcomeKind: 'finished', unattended: true })).toBe(true);
  });

  it('sessionIndicatorOf distinguishes working, waiting, and idle awaiting_input runs', () => {
    expect(sessionIndicatorOf('queued')).toBe('working');
    expect(sessionIndicatorOf('running')).toBe('working');
    expect(sessionIndicatorOf('awaiting_approval')).toBe('waiting');
    expect(sessionIndicatorOf('awaiting_runs')).toBe('waiting');
    expect(sessionIndicatorOf('awaiting_input', false)).toBeNull();
    expect(sessionIndicatorOf('awaiting_input', true)).toBe('waiting');
    expect(sessionIndicatorOf('completed')).toBeNull();
    expect(sessionIndicatorOf(null)).toBeNull();
  });
});
