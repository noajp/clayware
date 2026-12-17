import { describe, expect, it } from 'vitest';
import {
  clayRequestsIntervalMs, inboxRequests, isReadTool, lineTitle, linesOf, plainReply, requestPingDelayMs, requestsOfRun, worthListing,
  type ClayAsk, type ClayRunRow, type ClayStepRow,
} from '@/AIP/ai/clayRequestModel';

const run = (over: Partial<ClayRunRow> = {}): ClayRunRow => ({
  id: 'r1', mode: 'copilot', status: 'awaiting_input', prompt: null, summary: null, error: null,
  element_id: 'el-anchor', ai_session_id: 's1', created_at: '2026-11-29T10:00:00Z', ...over,
});
let n = 0;
const step = (type: string, title: string, detail: string | null = null, at?: string): ClayStepRow => {
  n += 1;
  return { run_id: 'r1', idx: n, type, title, detail, created_at: at ?? `2026-11-29T10:${String(n).padStart(2, '0')}:00Z` };
};

describe('reading a call', () => {
  it('folds reads, keeps writes apart', () => {
    expect(isReadTool('listElements')).toBe(true);
    expect(isReadTool('Web 検索: 日経平均')).toBe(true);
    expect(isReadTool('createNote')).toBe(false);
    expect(isReadTool('writeFile')).toBe(false);
    expect(isReadTool('remember')).toBe(false);
    expect(isReadTool('tableData', { action: 'insert' })).toBe(false);
    expect(isReadTool('tableData', { action: 'list' })).toBe(true);
  });
});

describe('lines', () => {
  it('folds look-ups between writes, groups repeated writes, and drops a failure a retry recovered', () => {
    n = 0;
    const lines = linesOf([
      step('action', 'listNotes'), step('action', 'getElement'),
      step('error', 'createNote'),
      step('action', 'createNote', JSON.stringify({ input: { title: 'Memo' } })),
      step('action', 'createNote'),
      step('action', 'findByText'),
      step('error', 'updateElement'),
    ]);
    expect(lines).toEqual([
      { kind: 'looked', tools: ['listNotes', 'getElement'], count: 2 },
      { kind: 'wrote', tool: 'createNote', count: 2, created: [] },
      { kind: 'looked', tools: ['findByText'], count: 1 },
      { kind: 'failed', tool: 'updateElement' },
    ]);
  });

  it('carries what a write created', () => {
    n = 0;
    const created = [{ kind: 'element', id: 'e1', title: 'Call the vendor', displayId: 'ELE-1' }];
    const [line] = linesOf([step('write', 'createElement', JSON.stringify({ input: {}, created }))]);
    expect(line).toMatchObject({ kind: 'wrote', created: [{ id: 'e1', displayId: 'ELE-1' }] });
  });

  it('titles each line in a person’s words', () => {
    expect(lineTitle({ kind: 'looked', tools: ['listElements', 'getObject', 'listElements'], count: 3 }))
      .toEqual({ message: 'Looked up {things}', values: { things: 'Elements, Objects' } });
    expect(lineTitle({ kind: 'wrote', tool: 'createNote', count: 1, created: [] }))
      .toEqual({ message: 'Made {thing}', values: { thing: 'Notes' } });
    expect(lineTitle({ kind: 'wrote', tool: 'tableData', count: 1, created: [] })).toEqual({ message: 'Recorded in a table' });
  });
});

describe('requests', () => {
  it('splits a conversation into one request per message, with its own work and answer', () => {
    n = 0;
    const steps = [
      step('message', '何ができる？'), step('reply', 'いろいろ', 'いろいろできます'),
      step('message', 'ノート書いて'), step('action', 'listNotes'), step('action', 'createNote'),
      step('reply', '書きました'),
    ];
    const [first, second] = requestsOfRun(run(), steps, []);
    expect(first).toMatchObject({ asked: '何ができる？', lines: [], reply: 'いろいろできます', state: 'done' });
    expect(second.asked).toBe('ノート書いて');
    expect(second.lines.map((l) => l.kind)).toEqual(['looked', 'wrote']);
    expect(second.key).toBe(`r1:${steps[2].idx}`);
    // Talk alone stays in the Agent screen; work that made something is listed.
    expect(worthListing(first)).toBe(false);
    expect(worthListing(second)).toBe(true);
  });

  it('is working only on the latest request of a running run', () => {
    n = 0;
    const steps = [step('message', 'a'), step('reply', 'ok'), step('message', 'b'), step('action', 'listElements')];
    const [a, b] = requestsOfRun(run({ status: 'running' }), steps, []);
    expect(a.state).toBe('done');
    expect(b.state).toBe('working');
  });

  it('waits on the approvals and questions asked during that request', () => {
    n = 0;
    const steps = [step('message', 'a', null, '2026-11-29T10:00:00Z'), step('message', 'send it', null, '2026-11-29T11:00:00Z')];
    const asks: ClayAsk[] = [{ kind: 'approval', id: 'act1', run_id: 'r1', text: 'Send mail', created_at: '2026-11-29T11:05:00Z' }];
    const [a, b] = requestsOfRun(run(), steps, asks);
    expect(a.waiting).toEqual([]);
    expect(b.state).toBe('waiting');
    expect(b.waiting[0].id).toBe('act1');
  });

  it('reads a run with no messages as one request from its prompt', () => {
    n = 0;
    const [only] = requestsOfRun(run({ mode: 'execute', status: 'failed', prompt: 'Tidy the board', summary: null }), [step('error', 'updateElement')], []);
    expect(only).toMatchObject({ asked: 'Tidy the board', state: 'failed' });
  });

  it('lists waiting requests first, then the most recently active', () => {
    n = 0;
    const r1 = run({ id: 'r1' });
    const r2 = run({ id: 'r2', ai_session_id: 's2' });
    const steps: ClayStepRow[] = [
      { ...step('message', 'old work', null, '2026-11-29T09:00:00Z'), run_id: 'r1' },
      { ...step('action', 'createNote', null, '2026-11-29T09:01:00Z'), run_id: 'r1' },
      { ...step('message', 'new work', null, '2026-11-29T12:00:00Z'), run_id: 'r2' },
      { ...step('action', 'createElement', null, '2026-11-29T12:01:00Z'), run_id: 'r2' },
    ];
    const asks: ClayAsk[] = [{ kind: 'question', id: 'q1', run_id: 'r1', text: 'Who?', created_at: '2026-11-29T09:02:00Z' }];
    expect(inboxRequests([r1, r2], steps, asks).map((r) => r.asked)).toEqual(['old work', 'new work']);
  });
});

describe('words a person reads', () => {
  it('names a connected service’s tool by the service, and tells one failure once', () => {
    n = 0;
    const lines = linesOf([step('error', 'gmail_cd47_gmail_search'), step('action', 'listHarnesses'), step('error', 'gmail_cd47_gmail_search')]);
    expect(lines.filter((l) => l.kind === 'failed')).toHaveLength(1);
    expect(lineTitle(lines[0])).toEqual({ message: 'Couldn’t finish: {thing}', values: { thing: 'Gmail' } });
  });

  it('reads an answer without its Markdown marks', () => {
    expect(plainReply('**作ったもの**\n\n\n- **項目**: 氏名\n- `code`')).toBe('作ったもの\n\n・項目: 氏名\n・code');
  });
});

describe('how often the requests are read', () => {
  it('a ping reads at once, then the window rides one trailing read', () => {
    expect(requestPingDelayMs(0, 100_000)).toBe(0);
    expect(requestPingDelayMs(100_000, 101_000)).toBe(14_000);
    expect(requestPingDelayMs(100_000, 115_000)).toBe(0);
  });

  it('the interval is only the safety net for what no ping covers', () => {
    expect(clayRequestsIntervalMs([{ state: 'working' }])).toBe(60_000);
    expect(clayRequestsIntervalMs([{ state: 'done' }, { state: 'waiting' }])).toBe(60_000);
    expect(clayRequestsIntervalMs([{ state: 'done' }, { state: 'failed' }])).toBe(300_000);
    expect(clayRequestsIntervalMs([])).toBe(300_000);
  });
});
