import { describe, it, expect } from 'vitest';
import {
  archiveStateChanged,
  canManageObject,
  countActiveObjects,
  isArchivedObject,
  onlyActiveObjects,
} from '../src/Function/shared/objectArchive';

describe('isArchivedObject', () => {
  it('is archived only when archived_at is set', () => {
    expect(isArchivedObject({ archived_at: '2026-10-03T00:00:00Z' })).toBe(true);
    expect(isArchivedObject({ archived_at: null })).toBe(false);
    expect(isArchivedObject({})).toBe(false);
    expect(isArchivedObject(null)).toBe(false);
  });
});

describe('onlyActiveObjects', () => {
  it('filters on archived_at is null and keeps the builder', () => {
    const calls: [string, null][] = [];
    const builder = { is(column: string, value: null) { calls.push([column, value]); return builder; } };
    expect(onlyActiveObjects(builder)).toBe(builder);
    expect(calls).toEqual([['archived_at', null]]);
  });
});

describe('canManageObject', () => {
  const mine = {
    userId: 'me',
    domainRoles: new Map([['d-own', 'owner'], ['d-admin', 'admin'], ['d-member', 'member']]),
    objectRoles: new Map([['o-own', 'owner'], ['o-member', 'member'], ['o-viewer', 'viewer']]),
    spaceRoles: new Map([['s-own', 'owner'], ['s-member', 'member']]),
    workerIds: new Set(['my-worker']),
  };
  const free = (id: string, over: Record<string, unknown> = {}) => ({ id, domain_id: null, activity_space_id: 's-member', ...over });

  it('decides by the Domain while the Object is in one', () => {
    expect(canManageObject(mine, { id: 'o-member', domain_id: 'd-own' })).toBe(true);
    expect(canManageObject(mine, { id: 'o-member', domain_id: 'd-admin' })).toBe(true);
    // Owning the Object does not manage it while it sits in a Domain.
    expect(canManageObject(mine, { id: 'o-own', domain_id: 'd-member' })).toBe(false);
    expect(canManageObject(mine, { id: 'o-own', domain_id: 'd-other', activity_space_id: 's-own' })).toBe(false);
  });

  it('is its owners and admins, and the owners of its Space', () => {
    expect(canManageObject(mine, free('o-own'))).toBe(true);
    expect(canManageObject(mine, free('o-member'))).toBe(false);
    expect(canManageObject(mine, free('x', { activity_space_id: 's-own' }))).toBe(true);
  });

  it('is its lead and who made it, while they work in it', () => {
    expect(canManageObject(mine, free('x', { lead_id: 'my-worker' }))).toBe(true);
    expect(canManageObject(mine, free('x', { user_id: 'me' }))).toBe(true);
    expect(canManageObject(mine, free('x', { lead_id: 'other', user_id: 'other' }))).toBe(false);
    expect(canManageObject(mine, free('x', { lead_id: 'my-worker', activity_space_id: 's-left' }))).toBe(false);
    expect(canManageObject(mine, free('o-member', { lead_id: 'my-worker', activity_space_id: 's-left' }))).toBe(true);
    expect(canManageObject(mine, free('o-viewer', { user_id: 'me', activity_space_id: 's-left' }))).toBe(false);
  });

  it('treats what is still loading as allowed', () => {
    expect(canManageObject({ ...mine, domainRoles: undefined }, { id: 'x', domain_id: 'd-member' })).toBe(true);
    expect(canManageObject({ ...mine, objectRoles: undefined }, free('x'))).toBe(true);
  });
});

describe('countActiveObjects', () => {
  it('counts only linked Objects the active list holds, once each', () => {
    const active = new Set(['o1', 'o2']);
    expect(countActiveObjects(['o1', 'o2', 'o3'], active)).toBe(2);
    expect(countActiveObjects(['o1', 'o1'], active)).toBe(1);
    expect(countActiveObjects([], active)).toBe(0);
    expect(countActiveObjects(['o3'], new Set())).toBe(0);
  });
});

describe('archiveStateChanged', () => {
  const active = { objects: [{ id: 'o1', archived_at: null }] };
  const archived = { objects: [{ id: 'o1', archived_at: '2026-10-03T00:00:00Z' }] };
  it('is true when a cached copy disagrees', () => {
    expect(archiveStateChanged([active], 'o1', '2026-10-03T00:00:00Z')).toBe(true);
    // A restore seen through the Archived list or the Object opened by id.
    expect(archiveStateChanged([archived], 'o1', null)).toBe(true);
    expect(archiveStateChanged([{ objects: [] }, archived], 'o1', null)).toBe(true);
  });
  it('is true for an archived row no cache holds — its Elements may be in My Elements or Now', () => {
    expect(archiveStateChanged([active], 'o2', '2026-10-03T00:00:00Z')).toBe(true);
    expect(archiveStateChanged([], 'o1', '2026-10-03T00:00:00Z')).toBe(true);
  });
  it('is false when the copies agree, or for an active row no cache holds', () => {
    expect(archiveStateChanged([active], 'o1', null)).toBe(false);
    expect(archiveStateChanged([archived], 'o1', '2026-10-04T00:00:00Z')).toBe(false);
    expect(archiveStateChanged([active], 'o2', null)).toBe(false);
    expect(archiveStateChanged([], 'o1', null)).toBe(false);
  });
});
