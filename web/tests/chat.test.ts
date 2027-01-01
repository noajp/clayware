import { describe, expect, it } from 'vitest';
import { daysOf, firstLine, isListed, splitLinks, threadName } from '@/ActivitySpace/action/chat/chatModel';
import { seenAfter } from '@/ActivitySpace/action/chat/seenAiChats';
import { toolCardOf } from '@/AIP/ai/copilotToolCards';
import { handedTurnOf } from '@/AIP/ai/useClaywareCopilot';
import type { ChatMessage, ChatThread } from '@/hooks/chatData';

const team = await import(new URL('../../supabase/functions/_shared/chatTeam.ts', import.meta.url).pathname);
const session = await import(new URL('../../supabase/functions/_shared/copilotSession.ts', import.meta.url).pathname);

const person = (user_id: string, name: string) => ({ user_id, name, avatar_url: null, role: 'member' as const });
const thread = (over: Partial<ChatThread>): ChatThread => ({
  id: 't', kind: 'direct', name: null, created_at: '', members: [person('me', 'Mika'), person('b', 'Ken')],
  last_body: null, last_sender: null, last_at: null, last_deleted: null, unread: 0, ...over,
});

describe('chat with people', () => {
  it('a direct chat is named after the other person, a group after itself', () => {
    expect(threadName(thread({}), 'me')).toBe('Ken');
    expect(threadName(thread({ kind: 'group', name: 'Launch' }), 'me')).toBe('Launch');
  });
  it('a direct chat with nothing said is listed only while open', () => {
    expect(isListed(thread({}), null)).toBe(false);
    expect(isListed(thread({}), 't')).toBe(true);
    expect(isListed(thread({ kind: 'group' }), null)).toBe(true);
  });
  it('the last words are one line without Markdown', () => {
    expect(firstLine('\n## **結論**\n- a')).toBe('結論');
    expect(firstLine('1. see [the note](https://x.y) `now`')).toBe('see the note now');
    expect(firstLine(null)).toBe('');
  });
  it('a link ends before the punctuation around it', () => {
    expect(splitLinks('見て https://a.b/c。次')).toEqual([{ text: '見て ' }, { text: 'https://a.b/c', href: 'https://a.b/c' }, { text: '。次' }]);
    expect(splitLinks('(https://a.b).')[1]).toEqual({ text: 'https://a.b', href: 'https://a.b' });
  });
  it('lines written in a row by one person stand together, by day', () => {
    const m = (id: string, sender_id: string, d: Date): ChatMessage => ({ id, thread_id: 't', sender_id, body: id, created_at: d.toISOString(), edited_at: null, deleted_at: null });
    const days = daysOf([
      m('1', 'b', new Date(2027, 0, 1, 9, 0)), m('2', 'b', new Date(2027, 0, 1, 9, 2)), m('3', 'b', new Date(2027, 0, 1, 9, 20)),
      m('4', 'me', new Date(2027, 0, 1, 9, 21)), m('5', 'me', new Date(2027, 0, 2, 9, 0)),
    ]);
    expect(days.map((d) => d.runs.map((r) => r.messages.map((x) => x.id).join('')))).toEqual([['12', '3', '4'], ['5']]);
  });
  it('an Agent chat first met counts as seen, and a later answer does not', () => {
    const first = seenAfter({}, [{ id: 'a', updated_at: '1' }], null);
    expect(first).toEqual({ a: '1' });
    expect(seenAfter(first, [{ id: 'a', updated_at: '2' }], null)).toBe(first);
    expect(seenAfter(first, [{ id: 'a', updated_at: '2' }], 'a')).toEqual({ a: '2' });
  });
});

describe('several Agents in one chat', () => {
  const members = [
    { definitionId: 'lead', name: 'Agent', role: '' },
    { definitionId: 'r', name: '調査員', role: '調べる' },
    { definitionId: 'w', name: '書き手', role: '書く' },
  ];
  it('the first answers unless another is named', () => {
    expect(team.openTeam('まとめて', members)).toMatchObject({ opener: 'lead', speaker: 'lead', queue: [], handed: 0 });
    expect(team.openTeam('＠調査員お願い', members)).toMatchObject({ opener: 'r', queue: [] });
    expect(team.openTeam('@書き手 と @調査員 で', members)).toMatchObject({ opener: 'w', queue: [{ to: 'r' }] });
    expect(team.openTeam('mail@agentx.com @agents', members).opener).toBe('lead');
  });
  it('each asked Agent takes a turn in order, then the one who asked closes', () => {
    const out = team.handOut(team.openTeam('分担して', members), members, { tasks: [{ agent: '調査員', instruction: '調べる' }, { agent: '@書き手', instruction: '書く' }] });
    expect(out.to).toEqual(['調査員', '書き手']);
    const one = team.teamAfterTurn(out.team);
    expect(one).toMatchObject({ speaker: 'r', next: { to: 'r', closing: false } });
    const two = team.teamAfterTurn({ ...one, next: undefined });
    expect(two).toMatchObject({ speaker: 'w', queue: [] });
    const close = team.teamAfterTurn({ ...two, next: undefined });
    expect(close).toMatchObject({ speaker: 'lead', next: { to: 'lead', closing: true } });
    expect(team.teamAfterTurn({ ...close, next: undefined })).toBeNull();
  });
  it('an asked Agent cannot ask on, nobody asks themself or a stranger, and there is an end to it', () => {
    const open = team.openTeam('x', members);
    const ask = (agent: string, n = 1) => ({ tasks: Array.from({ length: n }, () => ({ agent, instruction: 'x' })) });
    expect(team.handOut({ ...open, speaker: 'r' }, members, ask('書き手'))).toHaveProperty('error');
    expect(team.handOut(open, members, ask('Agent'))).toHaveProperty('error');
    expect(team.handOut(open, members, ask('誰か'))).toHaveProperty('error');
    expect(team.handOut(open, members, ask('調査員', team.MAX_TEAM_HANDS + 1))).toHaveProperty('error');
  });
  it('what another Agent said is never seeded as one\'s own, nor counted as the person\'s', () => {
    const kept = [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: 'found', ai: { definitionId: 'r', name: '調査員' } },
      { role: 'assistant', content: 'mine', ai: { definitionId: 'lead', name: 'Agent' } },
      { role: 'user', content: 'q2' },
    ];
    const seeded = session.seedMessagesFromPanel(kept, 'lead');
    expect(seeded.map((m: { role: string }) => m.role)).toEqual(['user', 'user', 'assistant', 'user']);
    expect(seeded[1].content).toContain('「調査員」の返答');
    expect(session.cutTranscriptAtPersonMessage(seeded, 1)).toHaveLength(3);
  });
  it('the step that gave the work names who got it', () => {
    const card = toolCardOf({ name: 'hand_to_agents', input: { tasks: [{ agent: '調査員', instruction: 'x' }, { agent: '書き手', instruction: 'y' }] }, result: { ok: true } });
    expect([card.verb, card.subject]).toEqual(['Gave work to', '調査員, 書き手']);
  });
  it('the screen reads a handed turn from its step', () => {
    const ai = { definitionId: 'r', revisionId: 'v', revision: 1, name: '調査員', runId: 'run' };
    expect(handedTurnOf([{ type: 'message', detail: 'q' }])).toBeNull();
    expect(handedTurnOf([{ type: 'message', detail: 'q' }, { type: 'reply' }, { type: 'message', detail: JSON.stringify({ team: ai, closing: false }) }])?.ai?.name).toBe('調査員');
  });
});
