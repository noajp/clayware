import { describe, expect, it } from 'vitest';
import { canRefreshWorktree, implementPrompt, pickDispatchable, pollDelayMs, promptFileFor, sessionName } from '../../.claude/ops/dispatch.mjs';

const now = Date.parse('2026-11-07T10:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 'e1', display_id: 'ELE_FN-001', status: 'todo', labels: ['dispatch'],
  claimed_by: null, claim_expires_at: null, phase_id: null, created_at: '2026-11-01T00:00:00Z',
  runners: ['claude-code'], ...over,
});

describe('pickDispatchable', () => {
  it('starts only labelled work handed to a Claude Code runner', () => {
    const rows = [
      row({ id: 'ok' }),
      row({ id: 'no-label', labels: [] }),
      row({ id: 'other-runner', runners: [] }),
      row({ id: 'done', status: 'done' }),
      row({ id: 'proposal', status: 'backlog' }),
    ];
    expect(pickDispatchable(rows, { running: new Set(), slots: 5, now }).map((r) => r.id)).toEqual(['ok']);
  });

  it('leaves work someone holds, unless the lease has lapsed', () => {
    const rows = [
      row({ id: 'held', claimed_by: 'agent-x', claim_expires_at: '2026-11-07T10:30:00Z' }),
      row({ id: 'lapsed', claimed_by: 'agent-y', claim_expires_at: '2026-11-07T09:00:00Z' }),
    ];
    expect(pickDispatchable(rows, { running: new Set(), slots: 5, now }).map((r) => r.id)).toEqual(['lapsed']);
  });

  it('skips what it is already running and respects the free slots', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })];
    expect(pickDispatchable(rows, { running: new Set(['a']), slots: 1, now }).map((r) => r.id)).toEqual(['b']);
    expect(pickDispatchable(rows, { running: new Set(), slots: 0, now })).toEqual([]);
  });

  it('takes sprint work first, then the oldest', () => {
    const rows = [
      row({ id: 'newest', created_at: '2026-11-05T00:00:00Z' }),
      row({ id: 'sprint', phase_id: 'p1', created_at: '2026-11-06T00:00:00Z' }),
      row({ id: 'oldest', created_at: '2026-10-01T00:00:00Z' }),
      row({ id: 'middle' }),
    ];
    expect(pickDispatchable(rows, { running: new Set(), slots: 5, now }).map((r) => r.id))
      .toEqual(['sprint', 'oldest', 'middle', 'newest']);
  });
});

describe('sessionName', () => {
  it('names the worktree after the Element, with the prefix sync cleans up', () => {
    expect(sessionName({ id: 'x', display_id: 'ELE_FN-001' })).toBe('agent-ele-fn-001');
    expect(sessionName({ id: 'abc', display_id: null })).toBe('agent-abc');
  });
});

describe('implementPrompt', () => {
  it('fills in the Element', () => {
    expect(implementPrompt({ id: 'u1', display_id: 'ELE_FN-001', title: '検索' }, '{{display_id}} {{title}} {{element_id}} {{display_id}}'))
      .toBe('ELE_FN-001 検索 u1 ELE_FN-001');
  });
});

describe('the vessel loop', () => {
  const sim = (over: Record<string, unknown> = {}) => row({ id: 'sim', labels: ['dispatch', 'simulate'], ...over });
  const gap = (over: Record<string, unknown> = {}) => row({ id: 'gap', labels: ['dispatch', 'vessel'], ...over });
  const pick = (rows: ReturnType<typeof row>[], running = new Set<string>()) =>
    pickDispatchable(rows, { running, slots: 5, now }).map((r) => r.id);

  it('runs a simulation when no gap is open', () => {
    expect(pick([sim(), gap({ status: 'done' })])).toEqual(['sim']);
  });

  it('holds the simulation while a gap is open, even one being worked on', () => {
    expect(pick([sim(), gap()])).toEqual(['gap']);
    expect(pick([sim(), gap({ claimed_by: 'agent-ves-001', claim_expires_at: '2026-11-07T10:30:00Z' })])).toEqual([]);
  });

  it('runs one simulation at a time', () => {
    expect(pick([sim({ id: 'a' }), sim({ id: 'b' })])).toEqual(['a']);
    expect(pick([sim({ id: 'a' }), sim({ id: 'b' })], new Set(['a']))).toEqual([]);
    expect(pick([sim({ id: 'a', claimed_by: 'agent-a', claim_expires_at: '2026-11-07T10:30:00Z' }), sim({ id: 'b' })])).toEqual([]);
  });

  it('leaves other work alone', () => {
    expect(pick([sim(), gap(), row({ id: 'other' })])).toEqual(['gap', 'other']);
  });

  it('starts a simulation with its own prompt', () => {
    expect(promptFileFor({ labels: ['dispatch', 'simulate'] })).toBe('simulate.md');
    expect(promptFileFor({ labels: ['dispatch', 'vessel'] })).toBe('implement.md');
    expect(promptFileFor({ labels: null })).toBe('implement.md');
  });

  it('gives each role its own prompt', () => {
    expect(promptFileFor({ labels: ['dispatch', 'sim-review'] })).toBe('sim-review.md');
    expect(promptFileFor({ labels: ['dispatch', 'build'] })).toBe('build.md');
  });

  it('starts an Element only once what it waits on is handed over (review or done)', () => {
    const review = (waitsOn: (string | null)[]) => row({ id: 'rev', labels: ['dispatch', 'sim-review'], waitsOn });
    expect(pick([review(['in_progress'])])).toEqual([]);
    expect(pick([review(['todo', 'done'])])).toEqual([]);
    expect(pick([review(['review'])])).toEqual(['rev']);
    expect(pick([review(['done', 'review'])])).toEqual(['rev']);
    expect(pick([row({ id: 'other', waitsOn: [null] })])).toEqual([]);
  });

  it('lets a scenario run past a gap stuck behind stopped work, not past one behind moving work', () => {
    expect(pick([sim(), gap({ id: 'g', waitsOn: ['blocked'] })])).toEqual(['sim']);
    expect(pick([sim(), gap({ id: 'g', waitsOn: ['cancelled'] })])).toEqual(['sim']);
    expect(pick([sim(), gap({ id: 'g', waitsOn: ['done'] })])).toEqual(['g']);
    // Its blocker is being worked on: the gap starts soon, so the scenario waits.
    expect(pick([sim(), gap({ id: 'g', waitsOn: ['in_progress'] })])).toEqual([]);
    expect(pick([sim(), row({ id: 'impl' }), gap({ id: 'g', waitsOn: [{ id: 'impl', status: 'todo' }] })])).toEqual(['impl']);
  });

  it('follows the wait down the chain', () => {
    // B waits on gap A (to do), which waits on blocked work: nothing will move.
    const a = gap({ id: 'A', waitsOn: [{ id: 'C', status: 'blocked' }] });
    const b = gap({ id: 'B', waitsOn: [{ id: 'A', status: 'todo' }] });
    expect(pick([sim(), a, b])).toEqual(['sim']);
    // A waits on done work instead: A starts, and B holds the scenario back.
    const a2 = gap({ id: 'A', waitsOn: [{ id: 'C', status: 'done' }] });
    expect(pick([sim(), a2, b])).toEqual(['A']);
    // A gap filed held (to do, no dispatch label) moves nothing.
    expect(pick([sim(), gap({ id: 'B', waitsOn: [{ id: 'held', status: 'todo' }] })])).toEqual(['sim']);
    // A cycle reads as stopped.
    const x = gap({ id: 'X', waitsOn: [{ id: 'Y', status: 'todo' }] });
    const y = gap({ id: 'Y', waitsOn: [{ id: 'X', status: 'todo' }] });
    expect(pick([sim(), x, y])).toEqual(['sim']);
  });

  it('runs one Element of the chain at a time, and holds only the scenario for open gaps', () => {
    const build = row({ id: 'build', labels: ['dispatch', 'build'] });
    const review = row({ id: 'rev', labels: ['dispatch', 'sim-review'] });
    expect(pick([build, gap()]).sort()).toEqual(['build', 'gap']);
    expect(pick([build, review])).toEqual(['build']);
    expect(pick([sim(), build], new Set(['build']))).toEqual([]);
  });
});

describe('canRefreshWorktree', () => {
  it('moves a leftover worktree to today\'s main only when it holds no work of its own', () => {
    expect(canRefreshWorktree({ dirty: false, ahead: 0 })).toBe(true);
    expect(canRefreshWorktree({ dirty: true, ahead: 0 })).toBe(false);
    expect(canRefreshWorktree({ dirty: false, ahead: 2 })).toBe(false);
  });
});

describe('pollDelayMs', () => {
  it('polls every minute while healthy and backs off to a half hour', () => {
    expect(pollDelayMs(0)).toBe(60_000);
    expect(pollDelayMs(1)).toBe(120_000);
    expect(pollDelayMs(4)).toBe(16 * 60_000);
    expect(pollDelayMs(20)).toBe(30 * 60_000);
  });
});
