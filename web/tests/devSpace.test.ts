import { describe, expect, it } from 'vitest';
// The dev loop's Space, and which of its Elements the loop works on. Plain node
// modules outside the web graph, imported the same way dispatch.test.ts does.
const load = (name: string) => import(new URL(`../../.claude/ops/${name}`, import.meta.url).pathname);
const { devSpace, readAll } = await load('devSpace.mjs');
const { isLoopElement, isLoopWork } = await load('elementScope.mjs');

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

describe('isLoopElement', () => {
  const ai = [{ role: 'assignee', workers: { type: 'ai_agent' } }];
  const person = [{ role: 'assignee', workers: { type: 'human' } }];
  const here = { id: 'o', activity_space_id: SPACE };
  it('is the loop’s work in the dev Space alone', () => {
    expect(isLoopElement({ object: here, element_assignees: ai }, SPACE)).toBe(true);
    expect(isLoopElement({ object: { id: 'o', activity_space_id: 'space-2' }, claimed_by: 'x', element_assignees: ai }, SPACE)).toBe(false);
    expect(isLoopElement({ object: here, element_assignees: ai }, null)).toBe(false);
    expect(isLoopElement({ element_assignees: ai }, SPACE)).toBe(false);
    expect(isLoopElement(undefined, SPACE)).toBe(false);
  });
  it('is not a person’s own work in it', () => {
    expect(isLoopElement({ object: here, element_assignees: person, labels: ['decision'], is_approval: false }, SPACE)).toBe(false);
    expect(isLoopElement({ object: here, element_assignees: person, labels: [], is_approval: true }, SPACE)).toBe(false);
  });
  it('is what the loop asked a person to decide', () => {
    expect(isLoopElement({ object: here, element_assignees: [{ role: 'reviewer', workers: { type: 'human' } }], labels: ['decision'], is_approval: true }, SPACE)).toBe(true);
  });
});

describe('readAll', () => {
  it('reads on until a page is short', async () => {
    const asked: string[] = [];
    const rows = Array.from({ length: 1500 }, (_, i) => ({ id: i }));
    const got = await readAll(async (path: string) => {
      asked.push(path);
      const offset = Number(/offset=(\d+)/.exec(path)![1]);
      return rows.slice(offset, offset + 1000);
    }, 'elements?select=id');
    expect(got).toHaveLength(1500);
    expect(asked).toEqual(['elements?select=id&order=id.asc&limit=1000&offset=0', 'elements?select=id&order=id.asc&limit=1000&offset=1000']);
  });
});
