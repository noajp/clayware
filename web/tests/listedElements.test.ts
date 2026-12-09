import { describe, expect, it } from 'vitest';
import { matchListedTitle, nextCycleStatus, titleCandidates } from '@/Function/shared/listedElements';

describe('nextCycleStatus', () => {
  it('steps along the flow and wraps from Done to Backlog', () => {
    expect(nextCycleStatus('backlog')).toBe('todo');
    expect(nextCycleStatus('todo')).toBe('in_progress');
    expect(nextCycleStatus('in_progress')).toBe('review');
    expect(nextCycleStatus('review')).toBe('done');
    expect(nextCycleStatus('done')).toBe('backlog');
  });
  it('brings Blocked, Cancelled and unknown values back to Todo', () => {
    expect(nextCycleStatus('blocked')).toBe('todo');
    expect(nextCycleStatus('cancelled')).toBe('todo');
    expect(nextCycleStatus('custom')).toBe('todo');
  });
});

describe('matchListedTitle', () => {
  const rows = [
    { id: 'a', title: '承認フローを設計する', display_id: 'P-03' },
    { id: 'b', title: '接続の起草フルサイクル', display_id: 'TC-006' },
    { id: 'c', title: '接続の起草フルサイクル', display_id: 'TC-106' },
    { id: 'd', title: '重複', display_id: 'X-1' },
    { id: 'e', title: '重複', display_id: 'X-2' },
  ];
  it('takes the one exact title', () => {
    expect(matchListedTitle('承認フローを設計する', rows)).toBe('a');
  });
  it('matches "NUMBER title" by number and title', () => {
    expect(matchListedTitle('TC-006 接続の起草フルサイクル', rows)).toBe('b');
    expect(titleCandidates('TC-006 接続の起草フルサイクル')).toEqual(['TC-006 接続の起草フルサイクル', '接続の起草フルサイクル']);
  });
  it('refuses a title that fits more than one Element, or none', () => {
    expect(matchListedTitle('重複', rows)).toBeNull();
    expect(matchListedTitle('接続の起草フルサイクル', rows)).toBeNull();
    expect(matchListedTitle('ない', rows)).toBeNull();
  });
});
