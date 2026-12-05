import { describe, expect, it } from 'vitest';

const drive = await import(new URL('../../supabase/functions/_shared/driveEngine.ts', import.meta.url).pathname);
const { pickDriveCandidates, DRIVE_ATTEMPT_CAP } = drive;

const now = new Date('2026-12-04T00:00:00Z');
const run = (over: Record<string, unknown> = {}) => ({
  id: 'r1', element_id: 'e1', activity_space_id: 's1', triggered_by: 'u1',
  drive_attempts: 0, last_drive_at: null, ...over,
});
const succ = (over: Record<string, unknown> = {}) => ({
  elementId: 'e2', activity_space_id: 's1', status: 'in_progress',
  claim_expires_at: null, driveRuns: 0, ...over,
});

describe('pickDriveCandidates (P-36)', () => {
  it('resumes a paused run before starting a successor', () => {
    const out = pickDriveCandidates([run()], [succ()], now);
    expect(out.map((c: { kind: string }) => c.kind)).toEqual(['resume_run', 'start_element']);
  });

  it('does not start a successor whose Element a resume already covers', () => {
    const out = pickDriveCandidates([run({ element_id: 'e2' })], [succ()], now);
    expect(out.map((c: { kind: string }) => c.kind)).toEqual(['resume_run']);
  });

  it('caps a paused run at the attempt limit after the grace window', () => {
    const capped = run({ drive_attempts: DRIVE_ATTEMPT_CAP, last_drive_at: '2026-12-03T23:00:00Z' });
    expect(pickDriveCandidates([capped], [], now).map((c: { kind: string }) => c.kind)).toEqual(['cap_run']);
    const fresh = run({ drive_attempts: DRIVE_ATTEMPT_CAP, last_drive_at: '2026-12-03T23:55:00Z' });
    expect(pickDriveCandidates([fresh], [], now)).toEqual([]);
  });

  it('caps a successor started too many times instead of starting it again', () => {
    const out = pickDriveCandidates([], [succ({ driveRuns: DRIVE_ATTEMPT_CAP })], now);
    expect(out.map((c: { kind: string }) => c.kind)).toEqual(['cap_element']);
  });

  it('empty ledger, empty drive', () => {
    expect(pickDriveCandidates([], [], now)).toEqual([]);
  });
});

describe('rootIsStartCandidate (P-36)', () => {
  const { rootIsStartCandidate } = drive;
  const base = { rootStatus: 'todo', claimExpiresAt: null, alreadyListed: false, now };

  it('starts a fresh engaged root, in todo or in progress', () => {
    expect(rootIsStartCandidate(base)).toBe(true);
    expect(rootIsStartCandidate({ ...base, rootStatus: 'in_progress' })).toBe(true);
    expect(rootIsStartCandidate({ ...base, claimExpiresAt: '2026-12-03T23:00:00Z' })).toBe(true);
  });

  it('never starts a settled, leased or already-listed root', () => {
    expect(rootIsStartCandidate({ ...base, rootStatus: 'review' })).toBe(false);
    expect(rootIsStartCandidate({ ...base, rootStatus: 'blocked' })).toBe(false);
    expect(rootIsStartCandidate({ ...base, rootStatus: 'done' })).toBe(false);
    expect(rootIsStartCandidate({ ...base, rootStatus: null })).toBe(false);
    expect(rootIsStartCandidate({ ...base, claimExpiresAt: '2026-12-04T01:00:00Z' })).toBe(false);
    expect(rootIsStartCandidate({ ...base, alreadyListed: true })).toBe(false);
  });
});

describe('engagementElementSet (P-36)', () => {
  const { engagementElementSet } = drive;
  it('follows the handoff chain and sub-elements from the root', () => {
    const set = engagementElementSet('root',
      [{ from: 'root', to: 'a' }, { from: 'a', to: 'b' }, { from: 'x', to: 'y' }],
      [{ id: 'c', parent_id: 'root' }, { id: 'd', parent_id: 'c' }, { id: 'z', parent_id: 'x' }]);
    expect([...set].sort()).toEqual(['a', 'b', 'c', 'd', 'root']);
  });
  it('a lone root is its own set', () => {
    expect([...engagementElementSet('root', [], [])]).toEqual(['root']);
  });
});
