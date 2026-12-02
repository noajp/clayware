import { describe, expect, it } from 'vitest';
// The dev loop's Space, and which of its Elements the loop works on. Plain node
// modules outside the web graph, imported the same way dispatch.test.ts does.
const load = (name: string) => import(new URL(`../../.claude/ops/${name}`, import.meta.url).pathname);
const { devSpace } = await load('devSpace.mjs');
const { isLoopWork } = await load('elementScope.mjs');

const SPACE = 'space-1';
function board(control: Record<string, unknown> | null) {
  const asked: string[] = [];
  return {
    asked,
    get: async (path: string) => {
      asked.push(path.split('?')[0]);
      return path.startsWith('dev_control') ? (control ? [control] : []) : [{ activity_space_id: SPACE }];
    },
  };
}

describe('devSpace', () => {
  it('is the Space dev_control names, read without a Domain', async () => {
    const b = board({ paused: true, activity_space_id: SPACE, domain_id: 'd' });
    expect(await devSpace(b.get)).toEqual({ control: { paused: true, activity_space_id: SPACE, domain_id: 'd' }, space: SPACE });
    expect(b.asked).toEqual(['dev_control']);
  });
  it('is its Domain’s while the row says no Space', async () => {
    expect((await devSpace(board({ domain_id: 'd' }).get)).space).toBe(SPACE);
  });
  it('is none when the row says neither, or is not there', async () => {
    expect((await devSpace(board({ paused: false }).get)).space).toBeNull();
    expect(await devSpace(board(null).get)).toEqual({ control: null, space: null });
  });
});

describe('isLoopWork', () => {
  it('is what somebody holds, or an AI Worker does', () => {
    expect(isLoopWork({ claimed_by: 'el-1' })).toBe(true);
    expect(isLoopWork({ claimed_by: null, element_assignees: [{ role: 'assignee', workers: { type: 'ai_agent' } }] })).toBe(true);
  });
  it('is not a person’s own work, nor what an AI only reviews', () => {
    expect(isLoopWork({ claimed_by: null, element_assignees: [{ role: 'assignee', workers: { type: 'human' } }] })).toBe(false);
    expect(isLoopWork({ claimed_by: null, element_assignees: [{ role: 'reviewer', workers: { type: 'ai_agent' } }] })).toBe(false);
    expect(isLoopWork({})).toBe(false);
  });
});
