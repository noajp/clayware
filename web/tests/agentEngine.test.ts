import { describe, expect, it } from 'vitest';

const loop = await import(new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/clay/agentTools.ts', import.meta.url).pathname);
const ctx = await import(new URL('../../supabase/functions/clay/context.ts', import.meta.url).pathname);
const pricing = await import(new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname);
const verify = await import(new URL('../../supabase/functions/clay/verify.ts', import.meta.url).pathname);
const advance = await import(new URL('../../supabase/functions/clay/advance.ts', import.meta.url).pathname);
const runner = await import(new URL('../../supabase/functions/clay/runnerTools.ts', import.meta.url).pathname);
const artifactFile = await import(new URL('../../supabase/functions/clay/artifactFile.ts', import.meta.url).pathname);
const client = await import(new URL('../../supabase/functions/_shared/integrationClient.ts', import.meta.url).pathname);

const { runLoop, appendDecisionResults, canonicalCalls, orderResults } = loop;

type Block = Record<string, unknown>;
const toolUse = (id: string, name: string, input: Record<string, unknown> = {}): Block => ({ type: 'tool_use', id, name, input });
const text = (t: string): Block => ({ type: 'text', text: t });

/** A scripted model: each call returns the next turn. Records what it was sent. */
function scripted(turns: { content: Block[]; stop_reason?: string }[]) {
  const sent: unknown[][] = [];
  let i = 0;
  return {
    sent,
    callModel: async (messages: unknown[]) => {
      sent.push(JSON.parse(JSON.stringify(messages)));
      const t = turns[i++] ?? { content: [text('done')], stop_reason: 'end_turn' };
      return { content: t.content, stop_reason: t.stop_reason ?? (t.content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'), usage: { input_tokens: 10, output_tokens: 5 } };
    },
  };
}

const KIND: Record<string, string> = { log_progress: 'internal', getElement: 'board', send_email: 'write', read_inbox: 'read', finish: 'finish' };

function deps(model: ReturnType<typeof scripted>, over: Partial<Record<string, unknown>> = {}) {
  const executed: string[] = [];
  return {
    executed,
    deps: {
      callModel: model.callModel,
      kindOf: (n: string) => (KIND[n] === 'read' ? 'write' : KIND[n] ?? 'board'),
      needsApproval: (c: { name: string }) => KIND[c.name] === 'write',
      execute: async (c: { name: string; input: Record<string, unknown> }) => {
        executed.push(c.name);
        if (c.name === 'finish') return { content: 'ok', finish: { outcome: c.input.outcome ?? 'completed', summary: String(c.input.summary ?? ''), message: String(c.input.message ?? '') } };
        return { content: `${c.name} ok` };
      },
      onUsage: async () => {},
      budgetExceeded: () => false,
      cancelled: async () => false,
      ...over,
    },
  };
}

const limits = (over = {}) => ({ maxTurnsThisCall: 10, maxTotalTurns: 50, deadline: Date.now() + 60_000, ...over });
const fresh = () => ({ messages: [{ role: "user", content: "task" }] as { role: string; content: unknown }[], turns: 0, nudges: 0, revisions: 0 as number | undefined });

const CODE_TOOL = (await import(new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname) as unknown as { CODE_EXECUTION_TOOL: { type: string } }).CODE_EXECUTION_TOOL;

describe('agent loop', () => {
  const finishTurn = (id: string) => ({ content: [toolUse(id, 'finish', { outcome: 'completed', summary: 's', message: 'm' })] });

  it('sends a completed finish back with the verifier\'s gaps, then accepts the revised one', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2')]);
    const verdicts = [{ pass: false, gaps: ['出典 URL がない'] }, { pass: true, gaps: [] }];
    const { deps: d } = deps(m, { verify: async () => verdicts.shift() });
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    expect(state.revisions).toBe(1);
    const sentBack = state.messages[2] as { content: { is_error?: boolean; content: string }[] };
    expect(sentBack.content[0].is_error).toBe(true);
    expect(sentBack.content[0].content).toContain('出典 URL がない');
  });

  it('lets a finish stand after the revision limit, or when the verifier cannot answer', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2'), finishTurn('f3')]);
    let calls = 0;
    const { deps: d } = deps(m, { verify: async () => { calls++; return { pass: false, gaps: ['x'] }; } });
    const out = await runLoop(fresh(), d, limits());
    expect(out.kind).toBe('finished');
    expect(calls).toBe(loop.MAX_REVISIONS);

    const m2 = scripted([finishTurn('g1')]);
    const { deps: d2 } = deps(m2, { verify: async () => null });
    expect((await runLoop(fresh(), d2, limits())).kind).toBe('finished');
  });

  it('does not verify a partial or blocked finish', async () => {
    const m = scripted([{ content: [toolUse('f', 'finish', { outcome: 'blocked', summary: 's', message: 'm' })] }]);
    let called = false;
    const { deps: d } = deps(m, { verify: async () => { called = true; return { pass: false, gaps: [] }; } });
    await runLoop(fresh(), d, limits());
    expect(called).toBe(false);
  });

  it('runs the tools of one turn at the same time, answering in their order', async () => {
    const m = scripted([
      { content: [toolUse('a', 'getElement', { id: '1' }), toolUse('b', 'getElement', { id: '2' })] },
      { content: [toolUse('c', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    let inFlight = 0; let peak = 0;
    const { deps: d } = deps(m, {
      execute: async (c: { name: string; input: Record<string, unknown> }) => {
        if (c.name === 'finish') return { content: 'ok', finish: { outcome: 'completed', summary: 's', message: 'm' } };
        inFlight++; peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, c.input.id === '1' ? 10 : 1));
        inFlight--;
        return { content: `got ${c.input.id}` };
      },
    });
    const state = fresh();
    await runLoop(state, d, limits());
    expect(peak).toBe(2);
    const answer = state.messages[2] as { content: { tool_use_id: string; content: string }[] };
    expect(answer.content.map((r) => r.content)).toEqual(['got 1', 'got 2']);
  });

  it('sends a paused server-tool turn straight back, with no user message between', async () => {
    const m = scripted([
      { content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } }], stop_reason: 'pause_turn' },
      { content: [toolUse('c', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    const { deps: d } = deps(m);
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    const resent = m.sent[1] as { role: string }[];
    expect(resent[resent.length - 1].role).toBe('assistant');
  });

  it('runs tools, answers every tool_use in one user message, and finishes', async () => {
    const m = scripted([
      { content: [text('plan'), toolUse('a', 'getElement', { id: 'x' }), toolUse('b', 'log_progress', { title: 't' })] },
      { content: [toolUse('c', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    const { deps: d, executed } = deps(m);
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out).toEqual({ kind: 'finished', finish: { outcome: 'completed', summary: 's', message: 'm' } });
    expect(executed).toEqual(['getElement', 'log_progress', 'finish']);
    const answer = state.messages[2] as { role: string; content: { tool_use_id: string }[] };
    expect(answer.role).toBe('user');
    expect(answer.content.map((r) => r.tool_use_id)).toEqual(['a', 'b']);
  });

  it('stops for approval with every write of the turn batched, after running the reads', async () => {
    const m = scripted([{ content: [toolUse('r', 'read_inbox'), toolUse('w1', 'send_email', { to: 'a' }), toolUse('w2', 'send_email', { to: 'b' })] }]);
    const { deps: d, executed } = deps(m);
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('approval');
    expect(out.pending.calls.map((c: { id: string }) => c.id)).toEqual(['w1', 'w2']);
    expect(out.pending.partial.map((r: { tool_use_id: string }) => r.tool_use_id)).toEqual(['r']);
    expect(executed).toEqual(['read_inbox']);
    // The paused turn is the last message; nothing has answered it yet.
    expect((state.messages.at(-1) as { role: string }).role).toBe('assistant');

    appendDecisionResults(state, out.pending, [
      { type: 'tool_result', tool_use_id: 'w2', content: 'sent' },
      { type: 'tool_result', tool_use_id: 'w1', content: 'sent' },
    ]);
    const answer = state.messages.at(-1) as { role: string; content: { tool_use_id: string }[] };
    expect(answer.role).toBe('user');
    expect(answer.content.map((r) => r.tool_use_id)).toEqual(['r', 'w1', 'w2']);
  });

  it('a gate may answer from an async lookup: the write parks, nothing runs', async () => {
    const m = scripted([{ content: [toolUse('r', 'read_inbox'), toolUse('w', 'send_email', { to: 'a' })] }]);
    const { deps: d, executed } = deps(m, {
      needsApproval: async (c: { name: string }) => { await new Promise((r) => setTimeout(r, 1)); return KIND[c.name] === 'write'; },
    });
    const out = await runLoop(fresh(), d, limits());
    expect(out.kind).toBe('approval');
    expect(out.pending.calls.map((c: { id: string }) => c.id)).toEqual(['w']);
    expect(executed).toEqual(['read_inbox']);
  });

  it('an async gate that clears the write lets it run in the same turn', async () => {
    const m = scripted([
      { content: [toolUse('w', 'send_email', { to: 'a' })] },
      { content: [toolUse('c', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    const { deps: d, executed } = deps(m, { needsApproval: async () => false });
    const out = await runLoop(fresh(), d, limits());
    expect(out.kind).toBe('finished');
    expect(executed).toEqual(['send_email', 'finish']);
  });

  it('does not let a run finish in the same turn as writes still waiting', async () => {
    const m = scripted([{ content: [toolUse('w', 'send_email'), toolUse('f', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] }]);
    const { deps: d, executed } = deps(m);
    const out = await runLoop(fresh(), d, limits());
    expect(out.kind).toBe('approval');
    expect(executed).not.toContain('finish');
    expect(out.pending.partial).toEqual([expect.objectContaining({ tool_use_id: 'f', is_error: true })]);
  });

  it('runs a fully delegated write without stopping', async () => {
    const m = scripted([
      { content: [toolUse('w', 'send_email')] },
      { content: [toolUse('f', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    const { deps: d, executed } = deps(m, { needsApproval: () => false });
    const out = await runLoop(fresh(), d, limits());
    expect(out.kind).toBe('finished');
    expect(executed).toEqual(['send_email', 'finish']);
  });

  it('treats a plain answer as the end of the run', async () => {
    const out = await runLoop(fresh(), deps(scripted([{ content: [text('返信しました\n詳細')] }])).deps, limits());
    expect(out).toEqual({ kind: 'finished', finish: { outcome: 'completed', summary: '返信しました', message: '返信しました\n詳細' } });
  });

  it('yields when the slice is used up, and stops on budget, cancellation, the turn cap and refusal', async () => {
    const busy = () => scripted(Array.from({ length: 20 }, (_, i) => ({ content: [toolUse(`t${i}`, 'getElement')] })));
    expect((await runLoop(fresh(), deps(busy()).deps, limits({ maxTurnsThisCall: 3 }))).kind).toBe('yield');
    expect((await runLoop(fresh(), deps(busy()).deps, limits({ maxTotalTurns: 2 }))).kind).toBe('limit');
    expect((await runLoop(fresh(), deps(busy(), { budgetExceeded: () => true }).deps, limits())).kind).toBe('budget');
    expect((await runLoop(fresh(), deps(busy(), { cancelled: async () => true }).deps, limits())).kind).toBe('cancelled');
    expect((await runLoop(fresh(), deps(scripted([{ content: [text('no')], stop_reason: 'refusal' }])).deps, limits())).kind).toBe('refusal');
  });

  it('never executes a tool call from a max_tokens turn — its input may be a truncated shell (DEF-P1-001)', async () => {
    const m = scripted([
      { content: [toolUse('t1', 'getElement', {})], stop_reason: 'max_tokens' },
      { content: [toolUse('f1', 'finish', { outcome: 'completed', summary: 's', message: 'm' })] },
    ]);
    const { deps: d, executed } = deps(m);
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    expect(executed).not.toContain('getElement');
    const answered = state.messages[2] as { content: { tool_use_id: string; is_error?: boolean; content: string }[] };
    expect(answered.content[0].tool_use_id).toBe('t1');
    expect(answered.content[0].is_error).toBe(true);
    expect(answered.content[0].content).toContain('実行されませんでした');
  });

  it('binds a decision to the exact batch regardless of key order', () => {
    const a = canonicalCalls([{ id: '1', name: 'x', input: { b: 1, a: { d: 2, c: 3 } } }]);
    const b = canonicalCalls([{ id: '1', name: 'x', input: { a: { c: 3, d: 2 }, b: 1 } }]);
    expect(a).toBe(b);
    expect(canonicalCalls([{ id: '1', name: 'x', input: { b: 2 } }])).not.toBe(canonicalCalls([{ id: '1', name: 'x', input: { b: 1 } }]));
  });

  it('fills a missing result rather than leaving a tool_use unanswered', () => {
    expect(orderResults([{ id: 'a', name: 'n', input: {} }], [])).toEqual([{ type: 'tool_result', tool_use_id: 'a', content: 'No result.', is_error: true }]);
  });
});

describe('auto-advance', () => {
  const edge = (from_element: string, to_element: string) => ({ from_element, to_element });
  const cand = (id: string, over = {}) => ({ id, status: 'todo', ai: true, openRun: false, ...over });

  it('goes on only when every Portfolio the Element serves allows it', () => {
    expect(advance.delegationOf([{ delegation: 'auto' }, { delegation: 'auto' }])).toBe('auto');
    expect(advance.delegationOf([{ delegation: 'auto' }, { delegation: 'manual' }])).toBe('manual');
    expect(advance.delegationOf([])).toBe('manual');
  });

  it('starts the AI Elements the finished one unblocks, once all their prerequisites are settled', () => {
    const next = advance.readyDownstream({
      doneId: 'a',
      edges: [edge('a', 'b'), edge('a', 'c'), edge('x', 'c'), edge('a', 'd'), edge('a', 'e'), edge('a', 'f'), edge('y', 'b')],
      candidates: [cand('b'), cand('c'), cand('d', { ai: false }), cand('e', { openRun: true }), cand('f', { status: 'review' })],
      statusOf: new Map([['x', 'in_progress'], ['y', 'cancelled']]),
    });
    // b: its other prerequisite is cancelled. c waits on x. d is a person's,
    // e is already running, f is not open.
    expect(next).toEqual(['b']);
  });
});

describe('PC runner', () => {
  const now = Date.parse('2026-11-04T12:00:00Z');
  const row = (id: string, caps: unknown, seenSecsAgo: number | null) => ({
    id, name: id, manifest: { capabilities: caps }, last_seen_at: seenSecsAgo == null ? null : new Date(now - seenSecsAgo * 1000).toISOString(),
  });

  it('picks the most recently seen runner that offers a browser and is on', () => {
    expect(runner.pickRunner([row('old', ['browser'], 90), row('new', ['browser'], 5), row('nobrowser', ['files'], 1), row('off', ['browser'], 600), row('never', ['browser'], null)], now)?.id).toBe('new');
    expect(runner.pickRunner([row('off', ['browser'], 600)], now)).toBeNull();
  });

  it('gives a shell only to an isolated runner', () => {
    const vm = { id: 'vm', name: 'vm', manifest: { capabilities: ['browser', 'shell', 'files'], isolated: true }, last_seen_at: new Date(now - 5000).toISOString() };
    const pcWithShell = { id: 'pc', name: 'pc', manifest: { capabilities: ['browser', 'shell'] }, last_seen_at: new Date(now - 1000).toISOString() };
    expect(runner.pickRunner([vm, pcWithShell], now, 'shell')?.id).toBe('vm');
    expect(runner.pickRunner([pcWithShell], now, 'shell')).toBeNull();
    expect(runner.pickRunner([vm, pcWithShell], now, 'browser')?.id).toBe('pc');
    expect(runner.runnerOperation('vm_shell')).toBe('shell');
    expect(runner.isMachineTool('vm_write_file')).toBe(true);
    expect(runner.machineResultText({ exit_code: 0, stdout: 'hi', stderr: '' })).toBe('exit 0\n--- stdout\nhi');
  });

  it('names the runner\'s operation, logs the call and reads the answer', () => {
    expect(runner.runnerOperation('pc_open')).toBe('open');
    expect(runner.isRunnerTool('pc_click')).toBe(true);
    expect(runner.isRunnerTool('getElement')).toBe(false);
    expect(runner.runnerStep('pc_open', { url: 'https://suumo.jp' })).toBe('PC: 開く https://suumo.jp');
    const text = runner.runnerResultText({ url: 'https://x', title: 'T', text: '本文', links: [{ text: '次へ', href: 'https://x?p=2' }], note: 'n' });
    for (const t of ['URL: https://x', 'タイトル: T', '本文', '- 次へ → https://x?p=2', '注: n']) expect(text).toContain(t);
  });

  it('never puts typed text for a password field into the run record', () => {
    // A caller that does not yet know the field says nothing: the
    // title is the masked form, because a step title is a
    // member-readable record and a typed password must never land
    // in it.
    const masked = runner.runnerStep('pc_type', { field: 'パスワード', text: 's3cret-value' }, true);
    expect(masked).toContain('パスワード');
    expect(masked).not.toContain('s3cret-value');
    // An affirmatively ordinary field keeps the typed text, the
    // record the person used to get.
    const plain = runner.runnerStep('pc_type', { field: '検索', text: '三鷹' }, false);
    expect(plain).toContain('三鷹');
    // The runner's own report is the only source of that fact.
    expect(runner.passwordFieldOf({ password_field: true })).toBe(true);
    expect(runner.passwordFieldOf({ password_field: false })).toBe(false);
    expect(runner.passwordFieldOf({})).toBeUndefined();
  });

  it('proves an order only from a browser action record, never candidate browsing', () => {
    const call = (id: string, tool: string, text: string, status = 'done') => ({ id, tool, status, result: { url: `https://shop.example/${id}`, title: 'Shop', text } });
    expect(runner.commitmentEvidenceOf([call('a', 'open', '候補 ORD-123')], 'ORD-123')).toBeNull();
    expect(runner.commitmentEvidenceOf([call('a', 'click', '注文完了 ORD-123')], 'ORD-123'))
      .toEqual({ callId: 'a', url: 'https://shop.example/a' });
    expect(runner.commitmentEvidenceOf([call('a', 'click', '送信中'), call('b', 'read', '予約 RSV-9')], 'RSV-9')?.callId).toBe('b');
    expect(runner.commitmentEvidenceOf([call('a', 'click', 'ORD-123', 'failed')], 'ORD-123')).toBeNull();
    expect(runner.COMMITMENT_EVIDENCE_TOOL.name).toBe('record_commitment');
    expect(runner.runnerCanWrite({ id: 'x', name: 'x', manifest: { read_only: false }, last_seen_at: null })).toBe(true);
    expect(runner.runnerCanWrite({ id: 'x', name: 'x', manifest: {}, last_seen_at: null })).toBe(false);
    expect(runner.commitmentComment({ kind: 'order', provider: 'Shop', reference: 'ORD-123', summary: '部品 2個', total: '¥2,000', url: 'https://shop.example/a', callId: 'a', marker: 'm' }))
      .toContain('確認番号: ORD-123');
  });

  it('offers pc_sign_in with no way to carry a credential in its arguments', () => {
    const def = runner.RUNNER_TOOLS.find((t: { name: string }) => t.name === 'pc_sign_in');
    expect(def).toBeTruthy();
    expect(Object.keys(def.input_schema.properties)).toEqual(['origin']);
    expect(def.description).toContain('パスワードを引数に取ることは決してない');
    expect(runner.runnerOperation('pc_sign_in')).toBe('sign_in');
    expect(runner.isRunnerTool('pc_sign_in')).toBe(true);
  });

  it('records a sign-in as origin only, and words its outcome without a value', () => {
    expect(runner.runnerStep('pc_sign_in', { origin: 'https://example.com' })).toBe('PC: サインイン https://example.com');
    const ok = runner.signInResultText({ signed_in: true, url: 'https://example.com/home', title: 'T', text: 'ようこそ' });
    expect(ok).toContain('サインインしました');
    expect(ok).toContain('ようこそ');
    const walled = runner.signInResultText({ signed_in: false, reason: 'still_walled', url: 'https://example.com/login', title: 'T', text: 'ログイン' });
    expect(walled).toContain('ログイン画面が残りました');
    const moved = runner.signInResultText({ signed_in: false, reason: 'page_moved' });
    expect(moved).toContain('ページが移動');
  });
});

describe('artifact files', () => {
  it('names an output\'s file by its title and format, safe for a file name', () => {
    expect(artifactFile.artifactFileName('候補物件の比較レポート（第2版）', 'markdown')).toBe('候補物件の比較レポート（第2版）.md');
    expect(artifactFile.artifactFileName('a/b: c?', 'csv')).toBe('a b c.csv');
    expect(artifactFile.artifactFileName('   ', 'json')).toBe('output.json');
    expect(artifactFile.artifactFileName('x', 'unknown')).toBe('x.md');
  });
});

describe('typed finish gate', () => {
  const finishTurn = (id: string) => ({ content: [toolUse(id, 'finish', { outcome: 'completed', summary: 's', message: 'm' })] });

  it('fails a finish on structure alone — the verifier is never consulted for it', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2')]);
    let verifyCalls = 0; let mechCalls = 0;
    const { deps: d } = deps(m, {
      mechanicalCheck: () => { mechCalls++; return mechCalls === 1 ? { gaps: ['主張「PR を作成した」に出典がありません'] } : { gaps: [] }; },
      verify: async () => { verifyCalls++; return { pass: true, gaps: [] }; },
    });
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    expect(state.revisions).toBe(1);
    // The verifier judged only the mechanically sound second finish.
    expect(verifyCalls).toBe(1);
    expect(mechCalls).toBe(2);
    const sentBack = state.messages[2] as { content: { is_error?: boolean; content: string }[] };
    expect(sentBack.content[0].is_error).toBe(true);
    expect(sentBack.content[0].content).toContain('主張「PR を作成した」に出典がありません');
    // The revision points the agent at the typed fields, not at prose.
    expect(sentBack.content[0].content).toContain('claims');
    expect(sentBack.content[0].content).toContain('unconfirmed');
  });

  it('lets a mechanically sound finish stand with no verifier at all', async () => {
    const m = scripted([finishTurn('f1')]);
    const { deps: d } = deps(m, { mechanicalCheck: () => ({ gaps: [] }) });
    const state = fresh();
    expect((await runLoop(state, d, limits())).kind).toBe('finished');
    expect(state.revisions ?? 0).toBe(0);
  });

  it('lets a finish stand after the revision limit on mechanical findings too', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2'), finishTurn('f3')]);
    let calls = 0;
    const { deps: d } = deps(m, { mechanicalCheck: () => { calls++; return { gaps: ['古い'] }; } });
    expect((await runLoop(fresh(), d, limits())).kind).toBe('finished');
    expect(calls).toBe(loop.MAX_REVISIONS);
  });

  it('does not gate a partial or blocked finish mechanically either', async () => {
    const m = scripted([{ content: [toolUse('f', 'finish', { outcome: 'blocked', summary: 's', message: 'm' })] }]);
    let called = false;
    const { deps: d } = deps(m, { mechanicalCheck: () => { called = true; return { gaps: ['x'] }; } });
    await runLoop(fresh(), d, limits());
    expect(called).toBe(false);
  });

  it('an unconfirmed-only finish completes: the list marks it, it never fails it', async () => {
    const m = scripted([finishTurn('f1')]);
    let verifyCalls = 0;
    const { deps: d } = deps(m, {
      execute: async (c: { name: string }) => (c.name === 'finish'
        ? { content: 'ok', finish: { outcome: 'completed', summary: 's', message: 'm', unconfirmed: ['在庫は未確認'] } }
        : { content: 'ok' }),
      mechanicalCheck: () => ({ gaps: [] }),
      verify: async () => { verifyCalls++; return { pass: true, gaps: [] }; },
    });
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    if (out.kind === 'finished') expect(out.finish.unconfirmed).toEqual(['在庫は未確認']);
    expect(state.revisions ?? 0).toBe(0);
    expect(verifyCalls).toBe(1);
  });
});

describe('correction envelope returns', () => {
  const finishTurn = (id: string) => ({ content: [toolUse(id, 'finish', { outcome: 'completed', summary: 's', message: 'm' })] });
  const sentBackTexts = (state: { messages: unknown[] }) => state.messages
    .filter((m) => (m as { role: string }).role === 'user' && Array.isArray((m as { content: unknown }).content))
    .flatMap((m) => ((m as { content: { content: string; is_error?: boolean }[] }).content).filter((r) => r.is_error).map((r) => r.content));

  it('renders each return through the driver\'s hook, numbered, and never a third', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2'), finishTurn('f3')]);
    const seen: { gaps: string[]; revision: number }[] = [];
    const { deps: d } = deps(m, {
      verify: async () => ({ pass: false, gaps: ['不足'] }),
      revisionMessage: (v: { gaps: string[] }, revision: number) => { seen.push({ gaps: v.gaps, revision }); return `ENVELOPE ${revision}`; },
    });
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    // Two finishes were sent back; the third stood — the cap is a
    // finish-attempt cap, so no envelope is ever made for a fourth.
    expect(seen).toEqual([{ gaps: ['不足'], revision: 1 }, { gaps: ['不足'], revision: 2 }]);
    expect(sentBackTexts(state)).toEqual(['ENVELOPE 1', 'ENVELOPE 2']);
    expect(state.revisions).toBe(loop.MAX_REVISIONS);
  });

  it('falls back to the plain return when the hook has nothing to say', async () => {
    const m = scripted([finishTurn('f1'), finishTurn('f2')]);
    const verdicts = [{ pass: false, gaps: ['出典 URL がない'] }, { pass: true, gaps: [] }];
    const { deps: d } = deps(m, {
      verify: async () => verdicts.shift(),
      revisionMessage: () => null,
    });
    const state = fresh();
    const out = await runLoop(state, d, limits());
    expect(out.kind).toBe('finished');
    expect(sentBackTexts(state)[0]).toContain('出典 URL がない');
  });
});

describe('verifier', () => {
  it('reads a verdict, and nothing it cannot read', () => {
    expect(verify.readVerdict('{"pass":false,"gaps":["a","",3,"b"]}')).toEqual({ pass: false, gaps: ['a', 'b'] });
    expect(verify.readVerdict('{"gaps":[]}')).toBeNull();
    expect(verify.readVerdict('not json')).toBeNull();
  });

  it('puts the task, the success conditions, the report and the outputs in front of the verifier', () => {
    const p = verify.verifyPrompt({
      element: { title: '物件を集める', description: '10 件以上' }, intents: ['成功条件: 候補を複数挙げる'],
      finish: { outcome: 'completed', summary: '12 件集めた', message: '一覧を保存' },
      artifacts: [{ title: '候補一覧', content: '| 物件 | URL |' }], usedWeb: true,
    });
    for (const t of ['物件を集める', '10 件以上', '候補を複数挙げる', '12 件集めた', '候補一覧', 'Web で調べている']) expect(p).toContain(t);
  });

  it('hands the verifier the typed claims and the mechanical counts as data', () => {
    const p = verify.verifyPrompt({
      element: { title: '相場を調べる', description: null }, intents: [],
      finish: {
        outcome: 'completed', summary: '調べた', message: '報告',
        claims: [
          { text: '価格は 1,200 円', source: 'https://example.com/p', retrievedAt: '2026-11-09T11:50:00Z', type: 'price' },
          { text: 'PR を作成した', source: 'run-record', retrievedAt: null, type: null },
        ],
        unconfirmed: ['在庫は未確認'],
      },
      artifacts: [], usedWeb: true,
      claimCheck: { counts: { total: 2, sourced: 2, stale: 0 }, gaps: [] },
    });
    for (const t of ['価格は 1,200 円', 'https://example.com/p', 'run-record', '出典 2/2', '在庫は未確認']) expect(p).toContain(t);
  });

  it('no longer asks the verifier to grade sourcing or freshness — code owns those', () => {
    expect(verify.VERIFY_SYSTEM).not.toContain('出典の URL が添えられているか');
    expect(verify.VERIFY_SYSTEM).not.toContain('「未確認」と明記されていれば可');
    expect(verify.VERIFY_SYSTEM).toContain('コードが機械的に検査済み');
    expect(verify.VERIFY_SYSTEM).toContain('unconfirmed');
  });

  it('v3: the schema gains the scoring blocks as optional properties — pass/gaps stay the only required answer', () => {
    expect(verify.VERDICT_SCHEMA.required).toEqual(['pass', 'gaps']);
    expect(Object.keys(verify.VERDICT_SCHEMA.properties)).toEqual(['pass', 'gaps', 'checks', 'deliverables']);
    expect(verify.VERDICT_SCHEMA.properties.checks.items.properties.result.enum).toEqual(['pass', 'partial', 'fail']);
    expect(verify.VERDICT_SCHEMA.properties.deliverables.items.properties.depth.enum).toEqual(['substantial', 'thin', 'empty']);
    // The model names artifacts by title — it never sees their ids.
    expect(Object.keys(verify.VERDICT_SCHEMA.properties.deliverables.items.properties)).toEqual(['artifactTitle', 'depth', 'note']);
  });

  it('v3: the prompt names the declared Checks items and the Output shape as the scoring frame, and the system defines thin/empty', () => {
    const p = verify.verifyPrompt({
      element: { title: '資料を作る', description: '10 ページの提案資料' }, intents: [],
      finish: { outcome: 'completed', summary: '作った', message: '保存した' },
      artifacts: [{ id: 'a1', title: '提案資料', content: '# 表紙' }], usedWeb: false,
      checksItems: ['根拠資料を 3 件以上挙げる', '価格を税込で書く'],
      outputShape: { format: 'markdown', body: '# 概要\n# 根拠\n# 価格' },
    });
    for (const t of ['根拠資料を 3 件以上挙げる', '価格を税込で書く', 'format: markdown', '# 根拠']) expect(p).toContain(t);
    expect(verify.VERIFY_SYSTEM).toContain('substantial');
    expect(verify.VERIFY_SYSTEM).toContain('thin');
    expect(verify.VERIFY_SYSTEM).toContain('empty');
    expect(verify.VERIFY_SYSTEM).toContain('見出しやアウトラインだけで');
  });

  it('v3: readVerdict reads the scoring blocks tolerantly — off-vocabulary entries drop, the verdict stands', () => {
    const v = verify.readVerdict(JSON.stringify({
      pass: false, gaps: ['不足'],
      checks: [
        { item: '件数を満たす', result: 'partial' },
        { item: '言い換えた項目', result: 'great' },
        { item: '', result: 'pass' },
        'junk',
      ],
      deliverables: [
        { artifactTitle: '提案資料', depth: 'thin', note: '見出しだけ' },
        { artifactTitle: '壊れた成果物', depth: 'deep', note: 'x' },
        { artifactTitle: '注のない成果物', depth: 'empty' },
      ],
    }));
    expect(v).toEqual({
      pass: false, gaps: ['不足'],
      checks: [{ item: '件数を満たす', result: 'partial' }],
      deliverables: [{ artifactTitle: '提案資料', depth: 'thin', note: '見出しだけ' }],
    });
    // No blocks in the answer: no blocks on the verdict (not empty ones).
    const plain = verify.readVerdict('{"pass":true,"gaps":[]}');
    expect(plain?.checks).toBeUndefined();
    expect(plain?.deliverables).toBeUndefined();
  });

  it('v3: alignVerdictScoring binds the answer to the declared items and the shown artifacts — code, not the model, owns the mapping', () => {
    const verdict = {
      pass: true, gaps: [],
      checks: [
        { item: '宣言されていない項目', result: 'pass' },
        { item: '項目 B', result: 'fail' },
        { item: '項目 A', result: 'pass' },
      ],
      deliverables: [
        { artifactTitle: '同名', depth: 'thin', note: '先勝ち' },
        { artifactTitle: '同名', depth: 'empty', note: '二件目には付けない' },
        { artifactTitle: '提示されていない', depth: 'empty', note: '落ちる' },
        { artifactTitle: '資料', depth: 'substantial', note: '揃っている' },
      ],
    };
    const aligned = verify.alignVerdictScoring(verdict, {
      checksItems: ['項目 A', '項目 B', '項目 C'],
      artifacts: [
        { id: 'a1', title: '同名' },
        { id: 'a2', title: '同名' },
        { id: 'a3', title: '資料' },
      ],
    });
    // Declaration order, declared items only; 項目 C unscored stays
    // unscored here — the seal derives its fail.
    expect(aligned.checks).toEqual([
      { item: '項目 A', result: 'pass' },
      { item: '項目 B', result: 'fail' },
    ]);
    // Titles map to ids; a shared title judges the FIRST artifact
    // only — a2 keeps no judgement rather than a borrowed one.
    expect(aligned.deliverables).toEqual([
      { artifactId: 'a1', depth: 'thin', note: '先勝ち' },
      { artifactId: 'a3', depth: 'substantial', note: '揃っている' },
    ]);
    // Absent blocks stay absent.
    expect(verify.alignVerdictScoring({ pass: true, gaps: [] }, { checksItems: ['項目 A'], artifacts: [] })).toEqual({});
  });
});

describe('agent tools', () => {
  it('gives the web tools by model and logs each server-tool call', () => {
    expect(tools.webTools('claude-sonnet-5-5').map((t: { type: string }) => t.type)).toEqual(['web_search_20260209', 'web_fetch_20260209']);
    expect(tools.webSteps([{ type: 'server_tool_use', name: 'code_execution', input: {} }])).toEqual(['コードを実行']);
    expect(tools.webSteps([{ type: 'server_tool_use', name: 'code_execution', input: { code: '\nimport pandas as pd\ndf = 1' } }])).toEqual(['コードを実行: import pandas as pd']);
    expect(tools.webTools('claude-haiku-5-5').map((t: { type: string }) => t.type)).toEqual(['web_search_20250305']);
    expect(tools.webSteps([
      { type: 'text', text: 'x' },
      { type: 'server_tool_use', name: 'web_search', input: { query: '古民家 東京' } },
      { type: 'server_tool_use', name: 'web_fetch', input: { url: 'https://example.com' } },
    ])).toEqual(['Web 検索: 古民家 東京', 'Web ページ: https://example.com']);
    // The Agent's own code execution: the sandbox's sub-tools read as what they did.
    expect(CODE_TOOL.type).toBe('code_execution_20260521');
    expect(tools.webSteps([
      { type: 'server_tool_use', name: 'bash_code_execution', input: { command: 'python3 chart.py\nls' } },
      { type: 'server_tool_use', name: 'text_editor_code_execution', input: { path: '/tmp/chart.py' } },
    ])).toEqual(['コードを実行: python3 chart.py', '作業ファイル: /tmp/chart.py']);
  });


  it('finds the file ids this conversation’s code execution produced, once each, oldest first', async () => {
    const web = await import(new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname) as unknown as { conversationFileIds: (m: unknown) => string[] };
    const messages = [
      { role: 'assistant', content: [{ type: 'code_execution_tool_result', content: { type: 'code_execution_result', content: [{ type: 'code_execution_output', file_id: 'file_01A' }] } }] },
      { role: 'assistant', content: [{ type: 'bash_code_execution_tool_result', content: { type: 'bash_code_execution_result', content: [{ type: 'bash_code_execution_output', file_id: 'file_01B' }, { type: 'bash_code_execution_output', file_id: 'file_01A' }] } }] },
    ];
    expect(web.conversationFileIds(messages)).toEqual(['file_01A', 'file_01B']);
    // Keys in either order (the API's, or a jsonb row's).
    expect(web.conversationFileIds([{ role: 'assistant', content: [{ type: 'bash_code_execution_tool_result', content: { content: [{ file_id: 'file_01C', type: 'bash_code_execution_output' }] } }] }])).toEqual(['file_01C']);
    // A file a person uploaded is not an output the Agent may keep.
    expect(web.conversationFileIds([{ role: 'user', content: [{ type: 'container_upload', file_id: 'file_01U' }] }])).toEqual([]);
    expect(web.conversationFileIds([])).toEqual([]);
  });

  it('offers the catalog\'s reads and writes, the Portfolio and files included, never a delete', () => {
    const names = tools.baseAgentTools().map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['finish', 'save_artifact', 'getElement', 'createElement', 'getInitiative', 'createInitiative', 'readFile', 'writeFile', 'readHarness']));
    expect(names.some((n: string) => /delete|remove(Intent|Element)/i.test(n) && n !== 'removeElementAssignee')).toBe(false);
    expect(tools.baseKindOf('finish')).toBe('finish');
    expect(tools.baseKindOf('updateElement')).toBe('board');
    expect(tools.baseKindOf('linear_ab12__create_issue')).toBeNull();
  });

  it('asks the finish call for typed claims and an unconfirmed list', () => {
    const finish = tools.baseAgentTools().find((t: { name: string }) => t.name === 'finish');
    const props = finish.input_schema.properties;
    expect(Object.keys(props)).toEqual(expect.arrayContaining(['claims', 'unconfirmed']));
    expect(props.claims.items.required).toEqual(['text']);
    expect(Object.keys(props.claims.items.properties)).toEqual(expect.arrayContaining(['text', 'source', 'retrievedAt', 'type']));
    expect(props.unconfirmed.items).toEqual({ type: 'string' });
    expect(finish.input_schema.required).toEqual(['outcome', 'summary', 'message']);
  });

  it('summarises a batch of writes in one line', () => {
    expect(tools.approvalSummary([
      { integration: 'Echo Test', operation: 'POST /notify' },
      { integration: 'Echo Test', operation: 'POST /notify' },
      { integration: 'Linear', operation: 'create_issue' },
    ])).toBe('Echo Test · POST /notify × 2、Linear · create_issue');
  });

  it('keeps integration tool prefixes stable and valid', () => {
    expect(tools.integrationPrefix('Linear', '4f3a2b1c-0000-0000-0000-000000000000')).toBe('linear_4f3a');
    expect(tools.integrationPrefix('Google ドライブ', 'abcd')).toBe('google_abcd');
    expect(tools.integrationPrefix('日本語', 'ffff0000')).toBe('x_ffff');
  });
});

describe('integration client guards', () => {
  it('only calls https on public hosts', () => {
    expect(client.isSafeEndpoint('https://mcp.linear.app/mcp')).toBe(true);
    for (const bad of ['http://example.com', 'https://localhost:3000', 'https://127.0.0.1', 'https://10.0.0.5', 'https://192.168.1.2', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://user:pw@example.com', 'https://intranet', 'https://db.internal']) {
      expect(client.isSafeEndpoint(bad)).toBe(false);
    }
  });

  it('refuses trailing-dot, IPv6 and benchmark-range hosts too', () => {
    for (const bad of ['https://localhost./x', 'https://metadata.google.internal./x', 'https://[::127.0.0.1]/', 'https://[64:ff9b::a00:1]/', 'https://[fec0::1]/', 'https://198.18.0.1/']) {
      expect(client.isSafeEndpoint(bad)).toBe(false);
    }
    expect(client.isSafeEndpoint('https://app.asana.com/api/1.0')).toBe(true);
  });

  it('judges resolved addresses, not just the host name', () => {
    for (const ok of ['8.8.8.8', '151.101.1.69', '192.0.78.9', '2606:4700::6810:84e5', '2001:4860:4860::8888']) expect(client.isPublicAddress(ok)).toBe(true);
    for (const bad of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.3.4', '192.168.0.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1',
      '::1', '::', 'fd00::1', 'fe80::1', 'fec0::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2001:db8::1']) {
      expect(client.isPublicAddress(bad)).toBe(false);
    }
  });

  it('refuses a public name that resolves to a private address', async () => {
    const dns = (table: Record<string, string[]>) => async (host: string, type: 'A' | 'AAAA') => {
      const hit = table[`${host}/${type}`];
      if (!hit) throw new Error('NXDOMAIN');
      return hit;
    };
    expect(await client.resolvesToPublic('https://api.example.com/x', dns({ 'api.example.com/A': ['93.184.216.34'] }))).toBe(true);
    expect(await client.resolvesToPublic('https://evil.example.com/x', dns({ 'evil.example.com/A': ['169.254.169.254'] }))).toBe(false);
    expect(await client.resolvesToPublic('https://mixed.example.com/x', dns({ 'mixed.example.com/A': ['93.184.216.34'], 'mixed.example.com/AAAA': ['::1'] }))).toBe(false);
    const nx = async () => { const e = new Error('no record'); e.name = 'NotFound'; throw e; };
    expect(await client.resolvesToPublic('https://nothing.example.com/x', nx)).toBe(false);
    // No usable resolver: the host-name check alone decides, as before.
    expect(await client.resolvesToPublic('https://api.example.com/x', null)).toBe(true);
    expect(await client.resolvesToPublic('https://api.example.com/x', async () => { throw new Error('PermissionDenied'); })).toBe(true);
    // Address literals are judged as written, without DNS.
    expect(await client.resolvesToPublic('https://93.184.216.34/x', nx)).toBe(true);
    expect(await client.resolvesToPublic('https://10.0.0.1/x', nx)).toBe(false);
    expect(await client.resolvesToPublic('http://api.example.com/x', dns({ 'api.example.com/A': ['93.184.216.34'] }))).toBe(false);
  });

  it('believes a server\'s readOnlyHint only from vetted presets, and never for a write-named tool', () => {
    const github = { preset: 'github', endpoint: 'https://api.githubcopilot.com/mcp/' };
    expect(client.trustsReadOnlyHint(github, 'get_issue')).toBe(true);
    expect(client.trustsReadOnlyHint(github, 'list_pull_requests')).toBe(true);
    expect(client.trustsReadOnlyHint(github, 'create_issue')).toBe(false);
    expect(client.trustsReadOnlyHint(github, 'merge_pull_request')).toBe(false);
    expect(client.trustsReadOnlyHint({ preset: 'linear', endpoint: 'https://mcp.linear.app/mcp' }, 'search_issues')).toBe(true);
    // Custom servers, or a preset pointed somewhere else, label nothing.
    expect(client.trustsReadOnlyHint({ preset: null, endpoint: 'https://mcp.example.com/mcp' }, 'get_secret')).toBe(false);
    expect(client.trustsReadOnlyHint({ preset: 'github', endpoint: 'https://evil.example.com/mcp' }, 'get_issue')).toBe(false);
  });

  it('reads at most the cap of a response body', async () => {
    const big = new Response('x'.repeat(5000));
    expect((await client.readCapped(big, 1000)).length).toBe(1000);
    expect(await client.readCapped(new Response('ok'), 1000)).toBe('ok');
  });

  it('keeps an http_request under its base URL', () => {
    expect(client.resolveUnderBase('https://app.asana.com/api/1.0', '/tasks/1', { opt_fields: 'name' })).toBe('https://app.asana.com/api/1.0/tasks/1?opt_fields=name');
    for (const bad of ['https://evil.com/x', '//evil.com/x', '../../../admin', '/../1.1/x']) {
      expect(() => client.resolveUnderBase('https://app.asana.com/api/1.0', bad)).toThrow();
    }
  });

  it('reads the matching JSON-RPC reply from JSON or SSE', () => {
    expect(client.parseRpcBody('application/json', '{"jsonrpc":"2.0","id":2,"result":{"ok":1}}', 2)).toEqual({ jsonrpc: '2.0', id: 2, result: { ok: 1 } });
    const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: {"jsonrpc":"2.0","id":3,"result":{"tools":[]}}\n';
    expect(client.parseRpcBody('text/event-stream', sse, 3)).toEqual({ jsonrpc: '2.0', id: 3, result: { tools: [] } });
    expect(client.parseRpcBody('application/json', 'nope', 1)).toBeNull();
  });

  it('puts the secret only in the configured header', () => {
    const row = { id: 'i', kind: 'http', name: 'n', description: null, endpoint: 'https://x.io', auth_type: 'header', auth_header: 'X-Api-Key', delegation: 'approve_each' };
    expect(client.authHeaders(row, 's')).toEqual({ 'X-Api-Key': 's' });
    expect(client.authHeaders({ ...row, auth_type: 'bearer' }, 's')).toEqual({ Authorization: 'Bearer s' });
    expect(client.authHeaders({ ...row, auth_type: 'none' }, 's')).toEqual({});
  });
});

describe('pricing and prompts', () => {
  it('prices usage including cache writes and reads', () => {
    // 1M input on Sonnet 5.5 = $2; 1M output = $10; cache write 1.25x; read 0.1x.
    expect(pricing.costOf('claude-sonnet-5-5', { input_tokens: 1_000_000 })).toBe(2);
    expect(pricing.costOf('claude-sonnet-5-5', { output_tokens: 100_000 })).toBe(1);
    // Haiku 5.5: <=100K input at $0.10/M (50K write * 1.25 + 50K read * 0.1 = $0.00675);
    // >100K input moves to $0.50/M tier (1M write * 1.25 + 1M read * 0.1 = $0.675).
    expect(pricing.costOf('claude-haiku-5-5', { cache_creation_input_tokens: 50_000, cache_read_input_tokens: 50_000 })).toBe(0.00675);
    expect(pricing.costOf('claude-haiku-5-5', { cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 })).toBe(0.675);
    expect(pricing.costOf('claude-sonnet-5-5', { server_tool_use: { web_search_requests: 3 } })).toBe(0.03);
    expect(pricing.costOf('claude-opus-5-5', { cache_read_input_tokens: 1_000_000 })).toBe(0.2);
    expect(pricing.costAt({ input: 0.3, output: 1.2, cacheRead: 0.3 }, { input_tokens: 1_000_000, output_tokens: 500_000 })).toBe(0.9);
    expect(pricing.isAgentModel('claude-opus-5-5')).toBe(true);
    expect(pricing.isAgentModel('gpt-5')).toBe(false);
  });

  it('frames a reply around the comment and treats outside text as data', () => {
    const base = {
      mode: 'reply', prompt: '税込にして', element: { id: 'e', display_id: 'ELE_X-1', title: '経費処理', description: null, status: 'todo', due_date: null, labels: [] },
      objectName: null, subElements: [], initiatives: [], comments: [], previousRuns: [], artifacts: [], upstream: [], integrations: [], today: '2026-10-03',
    };
    const msg = ctx.taskMessage(base);
    expect(msg).toContain('税込にして');
    expect(msg).toContain('経費処理');
    expect(ctx.systemPrompt({ name: 'Claude', instructions: null })).toContain('データ');
  });

  it('tells the agent which connections are down, and to stop and ask rather than work around them', () => {
    const msg = ctx.taskMessage({
      mode: 'execute', prompt: null, element: { id: 'e', display_id: 'ELE_R-1', title: 'リファクタ候補', description: null, status: 'todo', due_date: null, labels: [] },
      objectName: null, subElements: [], initiatives: [], comments: [], previousRuns: [], artifacts: [], upstream: [], today: '2026-11-05',
      integrations: [{ name: 'GitHub', kind: '使えない', delegation: '', tools: 0, down: '認証が切れている（Settings › Customize でサインインし直す必要がある）' }],
    });
    expect(msg).toContain('今は使えない外部連携');
    expect(msg).toContain('- GitHub: 認証が切れている');
    expect(msg).toContain('finish(blocked)');
    // A down GitHub is not offered as a usable one, nor its software-task rules.
    expect(msg).toContain('(なし — 外部サービスへの操作が要る任務なら');
    expect(msg).not.toContain('ソフトウェアを作る任務のとき');
  });

  it('recognizes a refused credential among connection errors', () => {
    expect(client.isAuthFailure('GitHub: 認証に失敗しました（401）')).toBe(true);
    expect(client.isAuthFailure('unauthorized: token authentication failed: credential expired')).toBe(true);
    expect(client.isAuthFailure('HTTP 403 Forbidden')).toBe(true);
    expect(client.isAuthFailure('fetch failed: connection reset')).toBe(false);
    expect(client.isAuthFailure('took 4010 ms')).toBe(false);
  });

  it('hands over what the earlier Elements left: the person\'s words, the report and the outputs', () => {
    const msg = ctx.taskMessage({
      mode: 'execute', prompt: null, element: { id: 'e', display_id: 'ELE_B-1', title: '予算を試算する', description: null, status: 'todo', due_date: null, labels: [] },
      objectName: null, subElements: [], initiatives: [], comments: [], previousRuns: [], artifacts: [], integrations: [], today: '2026-11-04',
      upstream: [{ display_id: 'ELE_A-1', title: '条件を確認する', status: 'done', report: '条件メモを作成', artifacts: [{ title: '条件メモ v1', content: 'エリア: 三鷹〜立川' }], comments: [{ author: 'TAKANORi', content: '賃貸がいいな' }] }],
    });
    expect(msg).toContain('ELE_A-1 条件を確認する（done）');
    expect(msg).toContain('賃貸がいいな');
    expect(msg).toContain('条件メモを作成');
    expect(msg).toContain('成果物「条件メモ v1」');
    expect(msg).toContain('エリア: 三鷹〜立川');
  });
});

describe('stop / interrupt semantics (CUX-02 + G6)', () => {
  it('executes zero tools and appends is_error tool_results when cancelled flips right after callModel returns tool_use', async () => {
    const state = { messages: [{ role: 'user', content: '消して' }], turns: 0, nudges: 0 };
    let executed = 0;
    let cancelChecks = 0;
    const outcome = await loop.runLoop(state, {
      callModel: async () => ({
        content: [
          { type: 'tool_use', id: 'tu1', name: 'deleteElement', input: { id: 'e1' } },
          { type: 'tool_use', id: 'tu2', name: 'deleteElement', input: { id: 'e2' } },
        ],
        stop_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
      kindOf: () => 'board',
      needsApproval: () => false,
      execute: async () => { executed += 1; return { content: 'ok' }; },
      onUsage: async () => {},
      budgetExceeded: () => false,
      cancelled: async () => ++cancelChecks >= 2,
    }, { maxTurnsThisCall: 5, maxTotalTurns: 10, deadline: Date.now() + 60_000 });

    expect(outcome).toEqual({ kind: 'cancelled' });
    expect(executed).toBe(0);
    // Assistant message + paired user message with is_error tool_results for every tool_use
    expect(state.messages).toHaveLength(3);
    const results = state.messages[2].content as unknown as { type: string; tool_use_id: string; is_error?: boolean; content: string }[];
    expect(results.map((r) => r.tool_use_id)).toEqual(['tu1', 'tu2']);
    expect(results.every((r) => r.is_error === true && r.content.includes('停止'))).toBe(true);
  });

  it('does not append partial assistant blocks on aborted model call and strips Anthropic interruption marker', async () => {
    const state = { messages: [{ role: 'user', content: '教えて' }], turns: 0, nudges: 0 };
    const usages: unknown[] = [];
    const outcome = await loop.runLoop(state, {
      callModel: async () => ({
        content: [],
        stop_reason: 'end_turn',
        usage: { input_tokens: 120 },
        aborted: true,
        partialText: '途中までの回答です。This part of the response was interrupted before it finished.',
      }),
      kindOf: () => 'board',
      needsApproval: () => false,
      execute: async () => ({ content: 'ok' }),
      onUsage: async (u: unknown) => { usages.push(u); },
      budgetExceeded: () => false,
      cancelled: async () => false,
    }, { maxTurnsThisCall: 5, maxTotalTurns: 10, deadline: Date.now() + 60_000 });

    expect(outcome).toEqual({ kind: 'cancelled', partialText: '途中までの回答です。' });
    expect(state.messages).toHaveLength(1);
    expect(state.turns).toBe(0);
    expect(usages).toEqual([{ input_tokens: 120 }]);
  });
});
