import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// What a chat message may spend (run-agent/chatBudget.ts): a conversation
// keeps one run for life, so the per-run cap judges the person's current
// message, while the month's budget judges the whole conversation.
const chatBudget = await import(new URL('../../supabase/functions/run-agent/chatBudget.ts', import.meta.url).pathname);
const budgetMod = await import(new URL('../../supabase/functions/run-agent/budget.ts', import.meta.url).pathname);
const anchorMod = await import(new URL('../../supabase/functions/_shared/copilotAnchor.ts', import.meta.url).pathname);
const chatSource = readFileSync(new URL('../../supabase/functions/run-agent/clay/drivers/chat.ts', import.meta.url), 'utf8');
const chatDriver = chatSource.slice(chatSource.indexOf('async function chat(a: ExecArgs'));

const at = (over: Record<string, number>) => chatBudget.chatBudgetStop({
  budget: 20, spentBefore: 0, runCost: 0, startCost: 0, messageCap: 5, ...over,
});

// The requests that drive a chat, as the panel, a slice and the tick send them.
const MESSAGE = { message: '続けて' };
const CONTINUE = { continue: true, token: 't1' };
const DECISION = { decision: { actionId: 'a1', approve: true, inputHash: 'h' } };
const RESUME = { resume: true };
const GOING_ON = [CONTINUE, DECISION, RESUME];

const start = (body: object, cost_usd: number | string | null, transcript: object | null = null) =>
  chatBudget.chatStartCost(body, { cost_usd, transcript });

describe('chatStartCost', () => {
  it('a message begins at the cost the run stands at', () => {
    expect(start(MESSAGE, 5.19)).toBe(5.19);
    expect(start(MESSAGE, '5.19', { messageStartCost: 1.2 })).toBe(5.19);
    expect(start(MESSAGE, null)).toBe(0);
    // Files sent without a word are a message too.
    expect(start({ message: '', attachments: [{}] }, 5.19, { messageStartCost: 1.2 })).toBe(5.19);
  });

  it('a continuation, a decision or a revival keeps the start it was given', () => {
    for (const body of GOING_ON) {
      expect(start(body, 7.4, { messageStartCost: 5.19 })).toBe(5.19);
      expect(start(body, 2, { messageStartCost: 0 })).toBe(0);
    }
  });

  it('a transcript that kept no start counts the whole run', () => {
    for (const body of GOING_ON) {
      expect(start(body, 7.4)).toBe(0);
      for (const kept of [undefined, '5.19', Number.NaN, -3]) {
        expect(start(body, 7.4, { messageStartCost: kept })).toBe(0);
      }
    }
  });

  it('a start never stands past the cost itself', () => {
    expect(start(CONTINUE, 3, { messageStartCost: 4 })).toBe(3);
  });

  it('the approval stop’s transcript carries the start to the decision', async () => {
    const written: Record<string, unknown>[] = [];
    const chain = (table: string) => {
      const c: Record<string, unknown> = {
        eq: () => c, select: () => c, insert: () => c,
        update: (patch: { transcript?: Record<string, unknown> }) => { if (patch.transcript) written.push(patch.transcript); return c; },
        maybeSingle: async () => ({ data: { id: 'run-1' } }),
        single: async () => ({ data: { id: `${table}-1` }, error: null }),
        then: (resolve: (v: { data: null; error: null }) => void) => resolve({ data: null, error: null }),
      };
      return c;
    };
    await anchorMod.persistCopilotApproval({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      admin: { from: chain } as any,
      run: { id: 'run-1', triggered_by: 'u1' },
      pending: { calls: [{ id: 'c1', name: 'ext__send', input: {} }], otherResults: [] },
      messages: [{ role: 'user', content: '送って' }], turns: 1, nudges: 0, displays: [], integrationId: null,
      keep: { context: {}, messageStartCost: start(MESSAGE, 5.2) },
    });
    expect(written).toHaveLength(1);
    expect(start(DECISION, 7, written[0])).toBe(5.2);
  });
});

describe('chatBudgetStop', () => {
  it('a conversation past the cap over its life still takes a new message', () => {
    const startCost = start(MESSAGE, 5.193431, { messageStartCost: 0 });
    expect(at({ runCost: 5.193431, startCost })).toBeNull();
    expect(at({ runCost: 9, startCost })).toBeNull();
  });

  it('one message stops at the cap, across its slices and approvals', () => {
    const startCost = start(MESSAGE, 5.2);
    expect(at({ runCost: 7, startCost })).toBeNull();
    // The next slice and the decision go on from the kept start.
    const kept = start(DECISION, 7, { messageStartCost: start(CONTINUE, 6, { messageStartCost: startCost }) });
    expect(kept).toBe(startCost);
    expect(at({ runCost: 10.1999, startCost: kept })).toBeNull();
    expect(at({ runCost: 10.2, startCost: kept })).toBe('message');
    expect(at({ runCost: 11, startCost: kept })).toBe('message');
  });

  it('the month counts the whole conversation, whatever this message cost', () => {
    expect(at({ spentBefore: 14, runCost: 6, startCost: 6 })).toBe('month');
    expect(at({ spentBefore: 13.9, runCost: 6, startCost: 6 })).toBeNull();
    expect(at({ budget: 0 })).toBe('month');
  });

  it('where both are reached the month is named, since speaking again does not lift it', () => {
    expect(at({ spentBefore: 15, runCost: 6, startCost: 0 })).toBe('month');
  });
});

describe('chatBudgetNote', () => {
  const note = (stop: string, over: Record<string, unknown> = {}) => chatBudget.chatBudgetNote(stop, {
    budget: 20, spentBefore: 12, messageCap: 5, inSpace: true,
    runCreatedAt: '2026-12-01T00:00:00+00:00', monthStart: new Date('2026-12-01T00:00:00Z'), ...over,
  });

  it('each limit is named, with how to go on', () => {
    expect(note('message')).toBe('1 回の発言に使える AI 費用の上限（$5）に達したため、続きは止まりました。もう一度話しかけると、続きから進められます。');
    expect(note('month')).toBe('この Space の今月の AI 予算の上限（$20）に達したため、続きは止まりました。来月、新しい会話で話しかけると進められます。');
    expect(note('month', { inSpace: false })).toContain('今月の AI 予算（個人）の上限（$20）');
  });

  it('a conversation begun before this month goes on in a new one now, while the month is not used up', () => {
    const before = { runCreatedAt: '2026-11-30T23:59:59.999+00:00' };
    expect(note('month', before)).toBe('前の月に始まったこの会話の費用の累計を合わせると、この Space の今月の AI 予算の上限（$20）に達するため、続きは止まりました。新しい会話で話しかけると、今月のうちに進められます。');
    expect(note('month', { ...before, inSpace: false })).toContain('今月の AI 予算（個人）の上限（$20）に達するため');
    // The other runs used the month up: a new conversation would stop too.
    expect(note('month', { ...before, spentBefore: 20 })).toBe(note('month'));
    // This message's cap reads the same whenever the conversation began.
    expect(note('message', before)).toBe(note('message'));
  });
});

describe('budgetMonthStart', () => {
  it('is the first UTC midnight of the month', () => {
    const of = (now: string) => budgetMod.budgetMonthStart(new Date(now)).toISOString();
    expect(of('2026-12-02T09:00:00Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(of('2026-12-01T00:00:00Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(of('2027-01-31T23:59:59.999Z')).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('the chat driver', () => {
  it('starts from the request and carries the start in both transcripts it writes', () => {
    expect(chatDriver).toContain('const startCost = chatStartCost(a.body, run);');
    expect(chatDriver).toContain('const carried = () => ({ context, messageStartCost: startCost,');
    expect(chatDriver).toContain('      ...carried(),');
    expect(chatDriver).toContain('keep: carried(),');
  });
});
