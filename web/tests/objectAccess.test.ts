import { describe, it, expect } from 'vitest';
import { canEditObject, isViewOnly } from '../src/ActivitySpace/execution/object/objectAccess';

describe('canEditObject', () => {
  it('only members edit', () => {
    expect(canEditObject(new Set(['o1']), 'o1')).toBe(true);
    expect(canEditObject(new Set(['o1']), 'o2')).toBe(false);
    expect(canEditObject(new Set(), 'o1')).toBe(false);
  });
  it('unknown memberships allow — RLS and rollback still guard, and a control must not flicker', () => {
    expect(canEditObject(undefined, 'o1')).toBe(true);
  });
});

describe('isViewOnly', () => {
  const free = { id: 'o1', activity_space_id: 's1', domain_id: null };
  const inDomain = { id: 'o2', activity_space_id: 's1', domain_id: 'd1' };
  const roles = (entries: [string, string][]) => new Map(entries);

  it('is someone invited to look on, from outside the Space', () => {
    expect(isViewOnly(free, { objectRoles: roles([['o1', 'viewer']]), spaceRoles: roles([]) })).toBe(true);
    expect(isViewOnly(inDomain, { objectRoles: roles([['o2', 'viewer']]), domainRoles: roles([]), spaceRoles: roles([['s1', 'member']]) })).toBe(true);
  });
  it('is not a member of it or of its Space', () => {
    for (const role of ['owner', 'admin', 'member']) expect(isViewOnly(free, { objectRoles: roles([['o1', role]]), spaceRoles: roles([]) })).toBe(false);
    expect(isViewOnly(free, { objectRoles: roles([['o1', 'viewer']]), spaceRoles: roles([['s1', 'member']]) })).toBe(false);
    expect(isViewOnly(free, { objectRoles: roles([]), spaceRoles: roles([['s1', 'member']]) })).toBe(false);
  });
  it('is a viewer of the Domain it is in, unless a member of the Object', () => {
    expect(isViewOnly(inDomain, { objectRoles: roles([]), domainRoles: roles([['d1', 'viewer']]), spaceRoles: roles([]) })).toBe(true);
    expect(isViewOnly(inDomain, { objectRoles: roles([['o2', 'member']]), domainRoles: roles([['d1', 'viewer']]) })).toBe(false);
    for (const role of ['owner', 'admin', 'member']) expect(isViewOnly(inDomain, { domainRoles: roles([['d1', role]]) })).toBe(false);
  });
  it('is not decided while the roles load', () => {
    expect(isViewOnly(free, {})).toBe(false);
    expect(isViewOnly(inDomain, {})).toBe(false);
  });
});
