import { describe, expect, it } from 'vitest';

const voice = await import(new URL('../../supabase/functions/_shared/clayVoice.ts', import.meta.url).pathname);
const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);

const { replyShapeGaps, replyRevisionMessage, parseClayTone, claySpeakingStyle, revisedSinceLastMessage, REVISION_MARK, detectRegister, effectiveTone, conversationTone } = voice;
const { runLoop } = loop;

// The reply that started this: a menu handed back with no recommendation.
const MENU_REPLY = `まだ着手していません。まず確認させてください。

どう進めるか、次のどれかを選んでください。

- **A. P-22 の完了を待つ。** 完了したら、上から順に実行して結果を Element に記録します。
- **B. 私にできる範囲だけ先に進める。** 対象は、Clayware の中の状態を読めば判定できるケースです。
- **C. 実行は別の環境で行い、私は記録だけ担当する。** 結果をもらって、Status とコメントを更新します。`;

describe('reply shape check', () => {
  it('sends back options laid out with no recommendation', () => {
    expect(replyShapeGaps(MENU_REPLY)).toHaveLength(1);
  });

  it('sends back a casual menu', () => {
    expect(replyShapeGaps('どっちか選んで。\nA. 待つ\nB. 進める')).toHaveLength(1);
  });

  it('sends back an English menu with a pick-one ask', () => {
    expect(replyShapeGaps('Option A: wait for P-22\nOption B: run what I can now\nWhich option would you like?')).toHaveLength(1);
  });

  it('never sends back ordinary replies that only look like menus', () => {
    const ordinary = [
      '進め方が三つあります。どれかを選んでください。',
      'TC-023 を実行して記録しました。修正が必要な点があればご指示ください。',
      'ほかに必要なことがあれば指示をください。',
      '① 読みました\n② 記録しました\n③ 起票しました',
      '設定 › Preferences で敬語かためぐちを選んでください。',
      '案1: 丁寧な返信\n案2: 短い返信\n案3: 断りの返信\nどれでも送れる形にしてあります。',
      'A. 締切は 12/5 です。\nB. 担当は TAKA です。',
      'A. Le dossier dans lequel nous travaillons\nB. Le budget',
      'A. ventas\nB. costos\n¿Cuál es el siguiente paso?',
    ];
    for (const text of ordinary) expect(replyShapeGaps(text), text).toEqual([]);
  });

  it('reads a recommendation in the other languages the Agent answers in', () => {
    expect(replyShapeGaps('A. 기다린다\nB. 지금 진행한다\n어느 쪽으로 할까요? 추천: B')).toEqual([]);
    expect(replyShapeGaps("Option A: wait\nOption B: go now\nWhich one would you like? I'd suggest B.")).toEqual([]);
  });

  it('lets a menu with a recommendation stand', () => {
    expect(replyShapeGaps(`${MENU_REPLY}\n\nおすすめは B です。判定できるものから今日中に進めます。`)).toEqual([]);
    expect(replyShapeGaps('A. 今週出す\nB. 来週に回す\n推奨は A（締切が近いため）。')).toEqual([]);
  });

  it('lets ordinary results and confirmations stand', () => {
    expect(replyShapeGaps('TC-023 と TC-057 を実行しました。2 件とも合格です。\n1. TC-023 内部検索: 合格\n2. TC-057 担当と依存: 合格')).toEqual([]);
    expect(replyShapeGaps('次の 3 件を削除します。元に戻せません。進めてよいですか？')).toEqual([]);
    expect(replyShapeGaps('A 社の見積もりを Note にまとめました。')).toEqual([]);
  });

  it('reads full-width labels as the same options', () => {
    expect(replyShapeGaps('Ａ．待つ\nＢ．進める\nどちらかを選んでください。')).toHaveLength(1);
  });

  it('checks once per message of the person, across slices', () => {
    const said = { role: 'user', content: 'テストを上から順にこなして' };
    const menu = { role: 'assistant', content: [{ type: 'text', text: MENU_REPLY }] };
    const fix = { role: 'user', content: replyRevisionMessage(['推奨がない']) };
    const tool = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }] };
    expect(revisedSinceLastMessage([said, menu])).toBe(false);
    expect(revisedSinceLastMessage([said, menu, fix, { role: 'assistant', content: [] }, tool])).toBe(true);
    expect(revisedSinceLastMessage([said, menu, fix, { role: 'assistant', content: [] }, { role: 'user', content: '次はこれ' }])).toBe(false);
    expect(fix.content.startsWith(REVISION_MARK)).toBe(true);
  });

  it('says what to fix without speaking as the person', () => {
    const msg = replyRevisionMessage(['推奨がない']);
    expect(msg).toContain('推奨がない');
    expect(msg).toContain('Clayware の検査');
  });
});

describe('tone', () => {
  it('reads anything but casual or polite as polite', () => {
    expect(parseClayTone('casual')).toBe('casual');
    expect(parseClayTone('polite')).toBe('polite');
    expect(parseClayTone(null)).toBe('polite');
    expect(parseClayTone('rude')).toBe('polite');
  });

  it('keeps records in the usual written style whatever the tone', () => {
    expect(claySpeakingStyle('casual')).toContain('ためぐち');
    expect(claySpeakingStyle('polite')).toContain('敬語');
    for (const tone of ['casual', 'polite']) expect(claySpeakingStyle(tone)).toContain('記録に残す文章');
  });

  it('reads the register of the message the person just sent', () => {
    expect(detectRegister('おはよお')).toBe('casual');
    expect(detectRegister('おはようございます')).toBe('polite');
    expect(detectRegister('作業進んでる？')).toBe('casual');
    expect(detectRegister('残り作業は？どこまで終わってるん？')).toBe('casual');
    expect(detectRegister('やってください')).toBe('polite');
    expect(detectRegister('お願いします')).toBe('polite');
    expect(detectRegister('ありがとう')).toBe('casual');
    expect(detectRegister('ありがとうございます')).toBe('polite');
    expect(detectRegister("hey, what's the status?")).toBe('casual');
    expect(detectRegister('店探して吉祥寺で')).toBe('casual');
    expect(detectRegister('調べて')).toBe('casual');
    expect(detectRegister('調べてください')).toBe('polite');
    expect(detectRegister('ぱよ')).toBe('casual');
    expect(detectRegister('カレーかなぁ')).toBe('casual');
    expect(detectRegister('吉祥寺の美味しいカレー屋さん教えて')).toBe('casual');
    expect(detectRegister('やっぱりやめとこっ')).toBe('casual');
    expect(detectRegister('いいね〜')).toBe('casual');
    expect(detectRegister('よろしくお願いしますね')).toBe('polite');
  });

  it('says nothing about register-free messages', () => {
    expect(detectRegister('はい')).toBeNull();
    expect(detectRegister('2026-12-04')).toBeNull();
    expect(detectRegister('')).toBeNull();
  });

  it('lets the message register win over the stored tone', () => {
    expect(effectiveTone('polite', 'おはよお')).toBe('casual');
    expect(effectiveTone('casual', 'お願いします')).toBe('polite');
    expect(effectiveTone('polite', 'はい')).toBe('polite');
    expect(effectiveTone('casual', 'はい')).toBe('casual');
  });
});

describe('loop reply check', () => {
  const text = (t: string) => ({ type: 'text', text: t });
  function scripted(replies: string[]) {
    let i = 0;
    return async () => ({ content: [text(replies[i++] ?? 'done')], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
  }
  const base = {
    kindOf: () => 'board', needsApproval: () => false, execute: async () => ({ content: '' }),
    onUsage: async () => {}, budgetExceeded: () => false, cancelled: async () => false,
  };
  const limits = { maxTurnsThisCall: 10, maxTotalTurns: 50, deadline: Date.now() + 60_000 };
  const fresh = () => ({ messages: [{ role: 'user', content: 'テストを上から順にこなして' }] as { role: string; content: unknown }[], turns: 0, nudges: 0 });

  it('sends a menu back once and ends on the revised answer', async () => {
    const checked: string[] = [];
    const state = fresh();
    const out = await runLoop(state, {
      ...base,
      callModel: scripted([MENU_REPLY, '判定できる 3 件を実行しました。残りは P-22 待ちとして記録しました。']),
      replyCheck: (t: string) => {
        checked.push(t);
        const gaps = replyShapeGaps(t);
        return gaps.length ? replyRevisionMessage(gaps) : null;
      },
    }, limits);
    expect(out.kind).toBe('finished');
    expect(out.finish.message).toContain('判定できる 3 件');
    expect(checked).toHaveLength(1);
    expect(state.messages[2]).toMatchObject({ role: 'user' });
  });

  it('lets the answer stand when no further turn could run', async () => {
    const out = await runLoop(fresh(), {
      ...base,
      callModel: scripted([MENU_REPLY]),
      replyCheck: () => 'fix',
    }, { ...limits, maxTotalTurns: 1 });
    expect(out.kind).toBe('finished');
    expect(out.finish.message).toBe(MENU_REPLY);
  });

  it('checks only once, so a second bad answer still ends the turn', async () => {
    const out = await runLoop(fresh(), {
      ...base,
      callModel: scripted([MENU_REPLY, MENU_REPLY]),
      replyCheck: (t: string) => (replyShapeGaps(t).length ? 'fix' : null),
    }, limits);
    expect(out.kind).toBe('finished');
    expect(out.finish.message).toBe(MENU_REPLY);
  });
});

describe('conversationTone — no setting, read off the person', () => {
  const u = (content: string) => ({ role: 'user', content });
  const a = (content: string) => ({ role: 'assistant', content });

  it('the newest signal wins: a casual latest message overrides a polite history', () => {
    expect(conversationTone([u('お願いいたします'), a('承知しました')], 'おはよお')).toBe('casual');
  });

  it('a register-free latest message falls back to the conversation register', () => {
    expect(conversationTone([u('これをお願いします'), a('承知しました')], 'これを')).toBe('polite');
    expect(conversationTone([u('おはよお'), a('おはよー')], 'これを')).toBe('casual');
  });

  it('no signal anywhere reads as the natural register', () => {
    expect(conversationTone([], 'これを')).toBe('casual');
    expect(conversationTone([u('えぇ')])).toBe('casual');
  });
});
