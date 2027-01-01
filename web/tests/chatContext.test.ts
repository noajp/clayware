import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ctxMod = await import(new URL('../../supabase/functions/_shared/chatContext.ts', import.meta.url).pathname);
const turnMod = await import(new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname);
const defMod = await import(new URL('../../supabase/functions/_shared/aiDefinition.ts', import.meta.url).pathname);

describe('chatContext (chat-prefix-freeze + CUX-00 + chat-wire-stable)', () => {
  it('announces full context on first turn, nothing when unchanged, and only delta on change', () => {
    const first = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'polite',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      memoriesText: '# 記憶\n- 税込表示',
      memoryIndexIds: ['m1'],
      memoryBodyIds: ['m1'],
    });
    expect(first.deltaText).toContain('現在のビュー: ボード');
    expect(first.deltaText).toContain('ユーザーの業務日付: 2026-12-04');
    expect(first.deltaText).toContain('敬語');
    expect(first.deltaText).toContain('Gmail');
    expect(first.deltaText).toContain('税込表示');

    // Same turn inputs → empty delta
    const second = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'polite',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      memoriesText: '# 記憶\n- 税込表示',
      memoryIndexIds: ['m1'],
      memoryBodyIds: ['m1'],
      announced: first.nextAnnounced,
    });
    expect(second.deltaText).toBeNull();

    // Tone changes only → emits only tone section
    const third = ctxMod.buildTurnContextDelta({
      context: { viewLabel: 'ボード', spaceId: 'sp1', today: '2026-12-04' },
      tone: 'casual',
      connectorsSection: '# この Space の連携\n- Gmail',
      connectorsIndex: 'gmail_search(q)',
      announced: second.nextAnnounced,
    });
    expect(third.deltaText).toContain('ためぐち');
    expect(third.deltaText).not.toContain('現在のビュー');
    expect(third.deltaText).not.toContain('Gmail');
  });

  it('merges frozen tools keeping original entries untouched, deferring new ones, and flagging removed ones', () => {
    const frozen = [
      { type: 'tool_search_tool_bm25_20251119', name: 'tool_search' },
      { name: 'listElements', description: 'v1 desc', input_schema: { type: 'object' } },
      { name: 'gmail__search', description: 'old', input_schema: { type: 'object' }, defer_loading: true },
    ];
    const live = [
      { type: 'tool_search_tool_bm25_20251119', name: 'tool_search' },
      { name: 'listElements', description: 'v2 changed desc', input_schema: { type: 'object' } },
      { name: 'slack__post', description: 'new tool', input_schema: { type: 'object' } },
    ];
    const merged = ctxMod.mergeFrozenTools(frozen, live);
    // Original frozen entry description preserved unchanged
    expect(merged.toolParams[1].description).toBe('v1 desc');
    // Removed tool stays in frozen prefix and is reported unavailable
    expect(merged.toolParams[2].name).toBe('gmail__search');
    expect(merged.unavailableNames.has('gmail__search')).toBe(true);
    // New tool appended with defer_loading: true
    expect(merged.addedNames).toEqual(['slack__post']);
    expect(merged.toolParams[3]).toMatchObject({ name: 'slack__post', defer_loading: true });
  });

  it('refuses unavailable frozen tools in buildCopilotTurn before approval or catalog dispatch', async () => {
    const turn = await turnMod.buildCopilotTurn({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userDb: {} as any,
      admin: null,
      context: { today: '2026-12-04' },
      supabaseUrl: null,
      actor: { agent: 'Clayware Copilot', userId: 'u1' },
      unavailableTools: new Set(['gmail__send']),
    });
    expect(turn.kindOf('gmail__send')).toBe('board');
    expect(turn.needsApproval({ id: 'c1', name: 'gmail__send', input: {} })).toBe(false);
    const res = await turn.execute({ id: 'c1', name: 'gmail__send', input: {} });
    expect(res.is_error).toBe(true);
    expect(res.content).toContain('今は使えません');
  });

  it('preserves exact wire JSON key ordering across messagesJson round-trip (chat-wire-stable)', () => {
    const msgs = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'createElement', input: { z: 1, a: 2, m: 3 } }] },
    ];
    const raw = ctxMod.serializeMessagesWire(msgs);
    const back = ctxMod.deserializeMessagesWire({ messagesJson: raw, messages: [] });
    expect(JSON.stringify(back)).toBe(raw);
    expect(Object.keys((back[1].content as { input: Record<string, unknown> }[])[0].input)).toEqual(['z', 'a', 'm']);
  });

  it('strips NUL bytes at ingestion time without touching clean strings', () => {
    expect(ctxMod.stripNulText('hello\u0000world')).toBe('helloworld');
    expect(ctxMod.stripNulText('clean')).toBe('clean');
  });

  it('flags idle runs frozen on older toolsetVersion for retirement', () => {
    expect(ctxMod.shouldRetireFrozenRun(0, 1)).toBe(true);
    expect(ctxMod.shouldRetireFrozenRun(1, 1)).toBe(false);
    expect(ctxMod.shouldRetireFrozenRun(undefined, 1)).toBe(false);
  });

  it('appends mid-conversation tool_addition / tool_removal blocks only when beta is enabled and placement is valid (tools-05 Part B)', async () => {
    const chatReq = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);
    const msgs = [{ role: 'user', content: '新しいツールで調べて' }];
    const withBeta = ctxMod.appendToolChanges(msgs, {
      added: ['slack__post'],
      removed: ['gmail__send'],
      useBetaToolChanges: true,
    });
    expect(withBeta.usedBeta).toBe(true);
    expect(withBeta.messages).toHaveLength(2);
    expect(withBeta.messages[1]).toEqual({
      role: 'system',
      content: [
        { type: 'tool_addition', tool: { type: 'tool_reference', name: 'slack__post' } },
        { type: 'tool_removal', tool: { type: 'tool_reference', name: 'gmail__send' } },
      ],
    });
    // buildChatRequest automatically enables the mid-conversation tool changes beta.
    const req = chatReq.buildChatRequest({
      model: 'claude-sonnet-5-5',
      systemText: 'sys',
      tools: [],
      messages: withBeta.messages,
    });
    expect(req.betas).toContain(ctxMod.MID_CONVERSATION_TOOL_CHANGES_BETA);

    // Must not place tool_addition/tool_removal immediately after an assistant message.
    const afterAssistant = ctxMod.appendToolChanges(
      [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }],
      { added: ['slack__post'], removed: [], useBetaToolChanges: true },
    );
    expect(afterAssistant.usedBeta).toBe(false);

    // Fallback text note when beta is off.
    const fallback = ctxMod.appendToolChanges(msgs, {
      added: ['slack__post'],
      removed: ['gmail__send'],
      useBetaToolChanges: false,
    });
    expect(fallback.usedBeta).toBe(false);
    expect(JSON.stringify(fallback.messages[1])).toContain('slack__post');
    expect(JSON.stringify(fallback.messages[1])).toContain('gmail__send');
  });

  it('announces who the turn runs as, and only when that changed', async () => {
    const ai = {
      definitionId: 'd1', revisionId: 'r1', revision: 1, name: 'テストAI', role: '本番実証の相棒',
      behavior: '短く答える。', model: 'claude-sonnet-5-5', effort: 'medium', capabilities: {},
      memoryScope: 'conversation', caution: 'standard', avatarUrl: null, avatarColor: null,
    };
    const turn = await turnMod.buildCopilotTurn({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      userDb: {} as any, admin: null,
      context: { today: '2026-12-17' }, supabaseUrl: null,
      actor: { agent: 'Clayware Copilot', userId: 'u1' }, ai,
    });
    // The frozen, shared prefix names nobody; the delta is the road.
    expect(turn.staticSystem).not.toContain('あなたは Agent、');
    expect(turn.staticSystem).not.toContain('Agent（あなた）');
    expect(turn.aiSection).toContain('あなたは「テストAI」です');
    // And the driver actually takes that road: the section used to
    // sit in a context block no driver read, so a test AI answered
    // as the Agent in production.
    const driver = readFileSync(
      new URL('../../supabase/functions/clay/engine/drivers/chat.ts', import.meta.url), 'utf8');
    expect(driver).toContain('aiDefinitionSection: turn.aiSection');

    const input = { context: { today: '2026-12-17' }, aiDefinitionSection: turn.aiSection };
    // A transcript frozen before this was announced hears it next message.
    const first = ctxMod.buildTurnContextDelta({ ...input, announced: { date: 'ユーザーの業務日付: 2026-12-17' } });
    expect(first.deltaText).toContain('あなたは「テストAI」です');
    expect(first.deltaText).toContain('役割は「本番実証の相棒」です');
    expect(first.deltaText).toContain('Agent は Clayware のAIの総称');
    expect(ctxMod.buildTurnContextDelta({ ...input, announced: first.nextAnnounced }).deltaText).toBeNull();

    // A switch or an edit announces the new face; no definition
    // announces the Agent again rather than leaving the old face on.
    const switched = ctxMod.buildTurnContextDelta({
      context: { today: '2026-12-17' },
      aiDefinitionSection: defMod.aiDefinitionSection({ ...ai, name: '調査員', role: '裏取る' }),
      announced: first.nextAnnounced,
    });
    expect(switched.deltaText).toContain('あなたは「調査員」です');
    const gone = ctxMod.buildTurnContextDelta({
      context: { today: '2026-12-17' }, announced: switched.nextAnnounced,
    });
    expect(gone.deltaText).toContain('あなたは「ヘキサゴン」です');
    expect(gone.deltaText).toContain('引き継がないで');
  });

  it('diffs frozen vs live connector tool frames (CM-04)', () => {
    const frozen = [{ name: 'gmail__search', description: 'g', input_schema: { type: 'object' } }];
    const live = [{ name: 'slack__post', description: 's', input_schema: { type: 'object' } }];
    const diff = ctxMod.diffConnectionFrame(frozen, live, 'Gmail: ok', 'Slack: ok');
    expect(diff).toEqual({ added: ['slack__post'], removed: ['gmail__search'], statusChanged: true });
  });
});
