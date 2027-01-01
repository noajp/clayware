import { describe, expect, it } from 'vitest';
import { approvalRefs, callChange, type ApprovalCall, type ApprovalRecords } from '@/Function/shared/approvalChange';

// What an approval card says about a write to Clayware's own records. A wrong
// or missing line here is a person approving something they were not told.

const OBJ = 'f0000000-0000-4000-8000-000000000006';
const ELE = 'e0000000-0000-4000-8000-000000000001';
const WHO = 'a0000000-0000-4000-8000-000000000001';
const data: ApprovalRecords = {
  records: [
    { kind: 'object', id: OBJ, name: 'Safety certification', values: { name: 'Safety certification', start_date: '2026-03-12', due_date: '2026-05-31', lead_id: null } },
    { kind: 'element', id: ELE, displayId: 'ELE-001', name: 'Send samples', values: { title: 'Send samples', status: 'todo', due_date: '2026-04-01', progress: 20 } },
  ],
  workers: { [WHO]: 'Ken' },
};
const call = (name: string, input: Record<string, unknown>): ApprovalCall => ({ id: 'c', name, input });

describe('approval changes', () => {
  it('names a whole span moved by the same days as a move, with each date before and after', () => {
    const c = callChange(call('updateObject', { id: OBJ, start_date: '2026-02-26', due_date: '2026-05-17' }), data, true)!;
    expect(c.title).toEqual({ key: 'Move “{name}” {n} weeks earlier', vars: { name: 'Safety certification', n: 2 } });
    expect(c.lines).toEqual([
      { label: 'Start', before: { kind: 'day', value: '2026-03-12' }, after: { kind: 'day', value: '2026-02-26' } },
      { label: 'End', before: { kind: 'day', value: '2026-05-31' }, after: { kind: 'day', value: '2026-05-17' } },
    ]);
    const day = callChange(call('updateObject', { id: OBJ, start_date: '2026-03-13', due_date: '2026-06-01' }), data, true)!;
    expect(day.title.key).toBe('Move “{name}” a day later');
  });

  it('does not call it a move when the length changes', () => {
    const c = callChange(call('updateObject', { id: OBJ, start_date: '2026-02-26', due_date: '2026-05-31' }), data, true)!;
    expect(c.title.key).toBe('Change “{name}”');
    // The end stays as it is, so only the start is a change.
    expect(c.lines.map((l) => l.label)).toEqual(['Start']);
  });

  it('reads an Element by its number and says a Status change as one', () => {
    const c = callChange(call('updateElement', { id: 'ELE-001', status: 'done' }), data, true)!;
    expect(c.title).toEqual({ key: 'Set “{name}” to {status}', vars: { name: 'Send samples' }, status: 'done' });
    expect(callChange(call('addElementAssignee', { elementId: ELE, workerId: WHO }), data, true)!.lines)
      .toEqual([{ label: 'Assignee', after: { kind: 'text', value: 'Ken' } }]);
  });

  it('gives no earlier value once the write has run, because the record now holds the new one', () => {
    const c = callChange(call('updateObject', { id: OBJ, due_date: '2026-05-17' }), data, false)!;
    expect(c.lines).toEqual([{ label: 'End', after: { kind: 'day', value: '2026-05-17' } }]);
  });

  it('leaves the call to its plain fields when anything would go unsaid', () => {
    expect(callChange(call('updateObject', { id: 'f0000000-0000-4000-8000-00000000dead', name: 'x' }), data, true)).toBeNull();
    expect(callChange(call('updateElement', { id: ELE, handoff: { to: 'x' } }), data, true)).toBeNull();
    expect(callChange(call('bulkDeleteElements', { ids: [ELE, 'ELE-999'] }), data, true)).toBeNull();
    expect(callChange(call('github__create_pull_request', { title: 'x' }), data, true)).toBeNull();
  });

  it('asks only for the records the calls name', () => {
    expect(approvalRefs([call('moveElement', { id: ELE, targetObjectId: OBJ }), call('gmail__send', { id: 'zzz' })]))
      .toEqual({ objects: [OBJ], elements: [ELE], workers: [] });
  });
});
