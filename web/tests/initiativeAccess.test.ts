import { describe, it, expect } from 'vitest';
import { canEditInitiative, managesInitiative, strongestRoles } from '@/Function/strategy/initiativeAccess';

describe('canEditInitiative', () => {
  it('only the creator edits', () => {
    expect(canEditInitiative('u1', 'u1')).toBe(true);
    expect(canEditInitiative('u2', 'u1')).toBe(false);
  });
  it('an owner of the Portfolio’s Space edits it too', () => {
    expect(canEditInitiative('u2', 'u1', true)).toBe(true);
    expect(canEditInitiative(null, 'u1', true)).toBe(false);
  });
  it('nobody edits a Portfolio with no recorded creator, and a signed-out viewer edits nothing', () => {
    expect(canEditInitiative('u1', null)).toBe(false);
    expect(canEditInitiative(null, 'u1')).toBe(false);
    expect(canEditInitiative(undefined, undefined)).toBe(false);
  });
});

describe('a Portfolio’s members', () => {
  it('members and up edit it; a viewer does not', () => {
    expect(canEditInitiative('u2', 'u1', false, { role: 'member' })).toBe(true);
    expect(canEditInitiative('u2', 'u1', false, { role: 'admin' })).toBe(true);
    expect(canEditInitiative('u2', 'u1', false, { role: 'viewer' })).toBe(false);
    expect(canEditInitiative(null, 'u1', false, { role: 'owner' })).toBe(false);
  });
  it('its owners and admins, its Vision’s, and its Space’s owners manage it', () => {
    expect(managesInitiative('u2', false, { role: 'admin' })).toBe(true);
    expect(managesInitiative('u2', false, { role: 'owner' })).toBe(true);
    expect(managesInitiative('u2', false, { role: 'member' })).toBe(false);
    expect(managesInitiative('u2', false, { visionRole: 'admin' })).toBe(true);
    expect(managesInitiative('u2', false, { visionRole: 'member' })).toBe(false);
    expect(managesInitiative('u2', true)).toBe(true);
    expect(managesInitiative('u2')).toBe(false);
  });
  it('a Vision admin edits its Portfolios', () => {
    expect(canEditInitiative('u2', 'u1', false, { visionRole: 'owner' })).toBe(true);
  });
});

describe('strongestRoles', () => {
  it('keeps the strongest role given for each id', () => {
    const roles = strongestRoles([['o1', 'viewer'], ['o1', 'admin'], ['o1', 'member'], ['o2', 'member']]);
    expect(roles.get('o1')).toBe('admin');
    expect(roles.get('o2')).toBe('member');
    expect(roles.size).toBe(2);
  });
});
