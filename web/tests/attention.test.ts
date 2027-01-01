import { describe, expect, it } from 'vitest';
import { attentionItems } from '@/Function/shared/attention';
import type { ElementWithDetails } from '@/types/database';

// What an empty conversation offers first. A delay left out, or one that is
// not there, sends people to the wrong work.

const el = (id: string, over: object) => ({ id, title: id, status: 'todo', due_date: null, action: null, ...over }) as unknown as ElementWithDetails;
const obj = (id: string, start_date: string | null, due_date: string | null, elements: ElementWithDetails[] = []) => ({ id, name: id, start_date, due_date, elements });
const today = '2026-03-02';
const dep = (blocker: string, blocked: string) => ({ blocker_object_id: blocker, blocked_object_id: blocked, kind: 'fs' as const });

describe('attentionItems', () => {
  it('puts a span that runs into the next one first, by the days it runs over', () => {
    const items = attentionItems({
      objects: [obj('cert', '2026-03-12', '2026-05-31'), obj('mass', '2026-05-22', '2026-08-20'), obj('launch', '2026-09-01', '2026-09-08')],
      dependencies: [dep('cert', 'mass'), dep('mass', 'launch')], approvals: [], today,
    });
    expect(items).toEqual([{ kind: 'clash', id: 'cert', title: 'cert', waiting: 'mass', days: 10 }]);
  });

  it('keeps past work, finished work and far-off decisions out', () => {
    expect(attentionItems({
      objects: [obj('a', '2026-01-01', '2026-02-10'), obj('b', '2026-02-01', '2026-02-20', [
        el('done', { status: 'done', due_date: '2026-02-01' }),
        el('later', { action: 'decide', due_date: '2026-04-01' }),
        el('work', { action: 'research', due_date: '2026-03-03' }),
      ])],
      dependencies: [dep('a', 'b')], approvals: [], today,
    })).toEqual([]);
  });

  it('gives every kind its turn before more of the same', () => {
    const items = attentionItems({
      objects: [obj('o', null, null, [
        ...[1, 2, 3, 4].map((n) => el(`late${n}`, { due_date: `2026-02-0${n}` })),
        el('check', { status: 'review' }), el('choose', { action: 'decide', due_date: '2026-03-05' }),
      ])],
      dependencies: [], approvals: [{ id: 'n', title: 'mail' }], today,
    });
    expect(items.map((i) => i.id)).toEqual(['late1', 'late2', 'n', 'check', 'choose']);
  });
});
