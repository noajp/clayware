import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// What a chat message may spend (run-agent/chatBudget.ts): a conversation
// keeps one run for life, so the per-run cap judges the person's current
// message, while the month's budget judges the whole conversation.
const chatBudget = await import(new URL('../../supabase/functions/run-agent/chatBudget.ts', import.meta.url).pathname);
const runAgent = readFileSync(new URL('../../supabase/functions/run-agent/index.ts', import.meta.url), 'utf8');
const chatDriver = runAgent.slice(runAgent.indexOf('async function chat(a: ExecArgs'));

const at = (over: Record<string, number>) => chatBudget.chatBudgetStop({
  budget: 20, spentBefore: 0, runCost: 0, startCost: 0, messageCap: 5, ...over,
});

describe('messageStartCost', () => {
  it('a message begins at the cost the run stands at', () => {
    expect(chatBudget.messageStartCost(true, 5.19, undefined)).toBe(5.19);
    expect(chatBudget.messageStartCost(true, 5.19, 1.2)).toBe(5.19);
  });

  it('a continuation or a decision keeps the start it was given', () => {
    expect(chatBudget.messageStartCost(false, 7.4, 5.19)).toBe(5.19);
    expect(chatBudget.messageStartCost(false, 2, 0)).toBe(0);
  });

  it('a transcript that kept no start counts the whole run', () => {
    expect(chatBudget.messageStartCost(false, 7.4, undefined)).toBe(0);
    expect(chatBudget.messageStartCost(false, 7.4, '5.19')).toBe(0);
    expect(chatBudget.messageStartCost(false, 7.4, Number.NaN)).toBe(0);
    expect(chatBudget.messageStartCost(false, 7.4, -3)).toBe(0);
  });

  it('a start never stands past the cost itself', () => {
    expect(chatBudget.messageStartCost(false, 3, 4)).toBe(3);
  });
});

describe('chatBudgetStop', () => {
  it('a conversation past the cap over its life still takes a new message', () => {
    const startCost = chatBudget.messageStartCost(true, 5.193431, 0);
    expect(at({ runCost: 5.193431, startCost })).toBeNull();
    expect(at({ runCost: 9, startCost })).toBeNull();
  });

  it('one message stops at the cap, across its slices and approvals', () => {
    const startCost = chatBudget.messageStartCost(true, 5.2, undefined);
    expect(at({ runCost: 7, startCost })).toBeNull();
    // The next slice and the decision go on from the kept start.
    const kept = chatBudget.messageStartCost(false, 7, startCost);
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
  const note = (stop: string, inSpace = true) => chatBudget.chatBudgetNote(stop, { budget: 20, messageCap: 5, inSpace });

  it('each limit is named, with how to go on', () => {
    expect(note('message')).toBe('1 回の発言に使える AI 費用の上限（$5）に達したため、続きは止まりました。もう一度話しかけると、続きから進められます。');
    expect(note('month')).toBe('この Space の今月の AI 予算の上限（$20）に達したため、続きは止まりました。来月、新しい会話で話しかけると進められます。');
    expect(note('month', false)).toContain('今月の AI 予算（個人）の上限（$20）');
  });
});

describe('the chat driver', () => {
  it('keeps the start in both transcripts it writes: the turn’s and the approval stop’s', () => {
    expect(chatDriver.match(/messageStartCost: startCost/g)).toHaveLength(2);
  });

  it('judges the cap by the message alone', () => {
    expect(chatDriver).not.toContain('usage.cost >= MAX_RUN_COST_USD');
    expect(chatDriver).toContain('budgetExceeded: () => budgetStop() !== null');
  });

  it('the cap itself stands', () => {
    expect(runAgent).toContain('const MAX_RUN_COST_USD = 5;');
  });
});
