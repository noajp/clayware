import { describe, expect, it } from 'vitest';
import { inboxActor } from '@/ActivitySpace/action/inbox/inboxRow';

const ken = { id: 'w1', user_id: 'u1', name: '森 健', type: 'human' as const, avatar_url: '/ken.jpg' };
const researcher = { id: 'w2', user_id: null, name: '調査員', type: 'ai_agent' as const, avatar_url: null };
const workers = [ken, researcher];

describe('inboxActor', () => {
  it('finds a person by their account, with their picture', () => {
    expect(inboxActor({ actor_id: 'u1', actor_name: 'Ken' }, workers)).toBe(ken);
  });
  it('keeps the name of a person who is no longer in the Space, as a person', () => {
    expect(inboxActor({ actor_id: 'gone', actor_name: '林 彩' }, workers)).toEqual({ name: '林 彩' });
  });
  it('reads a name with no account as an Agent', () => {
    expect(inboxActor({ actor_id: null, actor_name: '調査員' }, workers)).toBe(researcher);
    expect(inboxActor({ actor_id: null, actor_name: 'Agent' }, null)).toEqual({ name: 'Agent', type: 'ai_agent' });
  });
  it('is nobody when nobody is named', () => {
    expect(inboxActor({ actor_id: null, actor_name: null }, workers)).toBeNull();
  });
});
