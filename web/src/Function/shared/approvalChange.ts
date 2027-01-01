import { dayNumberIfDate } from './dateUtils';

// What a write to Clayware's own records changes, as a person reads it: the
// record by name, and each value before and after. The call itself carries an
// id and field names; the records it names are read beside it
// (hooks/approvalRecordData.ts) and put together here. Pure.

export interface ApprovalCall { id: string; name: string; input: Record<string, unknown> }

/** An Object or Element a pending call names, as it stands. */
export interface ApprovalRecord {
  kind: 'object' | 'element';
  id: string;
  displayId?: string | null;
  name: string;
  values: Record<string, unknown>;
}

export interface ApprovalRecords {
  records: ApprovalRecord[];
  /** Worker names by id. */
  workers: Record<string, string>;
}

export type ChangeValue =
  | { kind: 'day'; value: string | null }
  | { kind: 'status'; value: string | null }
  | { kind: 'text'; value: string | null };

export interface ChangeLine {
  /** A translation key. */
  label: string;
  /** Absent when there is no earlier value to show (something new, or one no longer known). */
  before?: ChangeValue;
  after: ChangeValue;
}

export interface CallChange {
  /** A translation key and what fills it. */
  title: { key: string; vars: Record<string, string | number>; status?: string };
  lines: ChangeLine[];
  /** A text to read whole: a comment's body, a description. */
  body: string | null;
}

type Kind = ApprovalRecord['kind'];

/** Which input field names the record, by tool; `many` for a batch. */
const TARGETS: Record<string, { kind: Kind; key: string; many?: boolean }> = {
  updateObject: { kind: 'object', key: 'id' },
  deleteObject: { kind: 'object', key: 'id' },
  updateElement: { kind: 'element', key: 'id' },
  deleteElement: { kind: 'element', key: 'id' },
  moveElement: { kind: 'element', key: 'id' },
  linkElementToObject: { kind: 'element', key: 'id' },
  unlinkElementFromObject: { kind: 'element', key: 'id' },
  updateSubelement: { kind: 'element', key: 'id' },
  deleteSubelement: { kind: 'element', key: 'id' },
  toggleSubelementComplete: { kind: 'element', key: 'id' },
  setElementLabels: { kind: 'element', key: 'id' },
  addElementAssignee: { kind: 'element', key: 'elementId' },
  removeElementAssignee: { kind: 'element', key: 'elementId' },
  addElementComment: { kind: 'element', key: 'elementId' },
  bulkUpdateElements: { kind: 'element', key: 'ids', many: true },
  bulkDeleteElements: { kind: 'element', key: 'ids', many: true },
};

const TITLES: Record<string, string> = {
  deleteObject: 'Delete “{name}”',
  deleteElement: 'Delete “{name}”',
  deleteSubelement: 'Delete “{name}”',
  bulkDeleteElements: 'Delete {n} Elements',
  bulkUpdateElements: 'Change {n} Elements',
  moveElement: 'Move “{name}” to another Object',
  linkElementToObject: 'Add “{name}” to another Object',
  unlinkElementFromObject: 'Take “{name}” out of an Object',
  addElementAssignee: 'Assign “{name}”',
  removeElementAssignee: 'Unassign “{name}”',
  addElementComment: 'Comment on “{name}”',
};

/** Field → its label, by kind of value. A field not here sends the card to the plain rows. */
const LABELS: Record<string, { label: string; as?: 'day' | 'status' | 'percent' | 'hours' }> = {
  name: { label: 'Name' }, title: { label: 'Name' },
  status: { label: 'Status', as: 'status' },
  start_date: { label: 'Start', as: 'day' }, due_date: { label: 'End', as: 'day' },
  progress: { label: 'Progress', as: 'percent' }, estimated_hours: { label: 'Estimated hours', as: 'hours' },
  type: { label: 'Type' }, labels: { label: 'Labels' }, prefix: { label: 'Prefix' },
  icon: { label: 'Icon' }, color: { label: 'Color' },
  leadWorkerId: { label: 'Lead' }, workerId: { label: 'Assignee' },
  objectId: { label: 'Object' }, targetObjectId: { label: 'Object' },
};

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const isRecordId = (v: string) => UUID.test(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : []);

/** Pure. The records and Workers the calls name, to be read. Empty for an outside service's call. */
export function approvalRefs(calls: readonly ApprovalCall[]): { objects: string[]; elements: string[]; workers: string[] } {
  const objects = new Set<string>(), elements = new Set<string>(), workers = new Set<string>();
  for (const c of calls) {
    const target = Object.hasOwn(TARGETS, c.name) ? TARGETS[c.name] : null;
    if (!target) continue;
    for (const id of strings(c.input[target.key])) (target.kind === 'object' ? objects : elements).add(id);
    for (const id of [...strings(c.input.objectId), ...strings(c.input.targetObjectId)]) objects.add(id);
    for (const id of [...strings(c.input.leadWorkerId), ...strings(c.input.workerId)]) workers.add(id);
  }
  return { objects: [...objects], elements: [...elements], workers: [...workers].filter(isRecordId) };
}

const findRecord = (data: ApprovalRecords, kind: Kind, id: string) =>
  data.records.find((r) => r.kind === kind && (r.id === id || (!!r.displayId && r.displayId === id))) ?? null;

function valueOf(field: string, raw: unknown, data: ApprovalRecords): ChangeValue {
  const as = LABELS[field]?.as;
  const empty = raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && !raw.length);
  if (as === 'day') return { kind: 'day', value: empty ? null : String(raw).slice(0, 10) };
  if (as === 'status') return { kind: 'status', value: empty ? null : String(raw) };
  if (empty) return { kind: 'text', value: null };
  if (field === 'leadWorkerId' || field === 'workerId') return { kind: 'text', value: data.workers[String(raw)] ?? String(raw) };
  if (field === 'objectId' || field === 'targetObjectId') return { kind: 'text', value: findRecord(data, 'object', String(raw))?.name ?? String(raw) };
  const text = Array.isArray(raw) ? raw.join(', ') : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  return { kind: 'text', value: as === 'percent' ? `${text}%` : text };
}

/** The record's own column for an input field, when it holds one to compare with. */
function currentOf(record: ApprovalRecord, field: string): { known: boolean; raw: unknown } {
  const column = field === 'leadWorkerId' ? 'lead_id' : field === 'targetObjectId' ? 'object_id' : field;
  if (!Object.hasOwn(record.values, column)) return { known: false, raw: null };
  return { known: true, raw: record.values[column] };
}

/** Pure. Both dates moved by the same number of days: the whole span shifted. */
function spanShift(record: ApprovalRecord, input: Record<string, unknown>): number | null {
  const day = (v: unknown) => (typeof v === 'string' ? dayNumberIfDate(v.slice(0, 10)) : null);
  const from = [day(record.values.start_date), day(record.values.due_date)];
  const to = [day(input.start_date), day(input.due_date)];
  if (from[0] === null || from[1] === null || to[0] === null || to[1] === null) return null;
  const by = to[0] - from[0];
  return by !== 0 && by === to[1] - from[1] ? by : null;
}

function shiftTitle(name: string, by: number): CallChange['title'] {
  const days = Math.abs(by);
  const weeks = days % 7 === 0;
  const n = weeks ? days / 7 : days;
  const unit = weeks ? (n === 1 ? 'a week' : '{n} weeks') : (n === 1 ? 'a day' : '{n} days');
  return { key: `Move “{name}” ${unit} ${by < 0 ? 'earlier' : 'later'}`, vars: { name, n } };
}

/**
 * Pure. One call as its title, the values it changes and the text it writes;
 * null when the call is not a write to these records, a record it names cannot
 * be read, or it carries a field with no label here. The card then shows the
 * call's plain fields, so nothing that will run goes unsaid.
 */
export function callChange(call: ApprovalCall, data: ApprovalRecords | null, pending: boolean): CallChange | null {
  const { name: tool, input } = call;
  const known = data ?? { records: [], workers: {} };
  if (tool === 'createObject' || tool === 'createElement') return created(call, known);
  const target = Object.hasOwn(TARGETS, tool) ? TARGETS[tool] : null;
  if (!target || !data) return null;
  const ids = strings(input[target.key]);
  const records = ids.map((id) => findRecord(data, target.kind, id));
  if (!ids.length || records.some((r) => !r)) return null;
  const record = records[0]!;

  const lines: ChangeLine[] = [];
  let body: string | null = null;
  for (const [field, raw] of Object.entries(input)) {
    if (field === target.key || raw === undefined) continue;
    if (field === 'description' || field === 'body') { body = typeof raw === 'string' && raw ? raw : null; if (body) continue; }
    if (field === 'isCompleted') {
      lines.push({ label: 'Status', after: { kind: 'status', value: raw ? 'done' : 'todo' } });
      continue;
    }
    if (field === 'description') { lines.push({ label: 'Description', after: { kind: 'text', value: null } }); continue; }
    const label = LABELS[field];
    if (!label) return null;
    const after = valueOf(field, raw, data);
    // The record is read as it stands now, so it is the earlier value only until the write runs.
    const now = target.many || !pending ? { known: false, raw: null } : currentOf(record, field);
    const before = now.known ? valueOf(field, now.raw, data) : undefined;
    if (before && before.value === after.value) continue;
    lines.push({ label: field === 'due_date' && target.kind === 'element' ? 'Due date' : label.label, ...(before ? { before } : {}), after });
  }
  if (target.many) {
    lines.unshift({ label: 'Elements', after: { kind: 'text', value: records.map((r) => r!.name).join(', ') } });
    return { title: { key: TITLES[tool], vars: { n: ids.length } }, lines, body };
  }
  if (TITLES[tool]) return { title: { key: TITLES[tool], vars: { name: record.name } }, lines, body };
  const shift = pending && lines.length === 2 && !body ? spanShift(record, input) : null;
  if (shift !== null) return { title: shiftTitle(record.name, shift), lines, body };
  if (lines.length === 1 && !body && lines[0].after.kind === 'status' && lines[0].after.value) {
    return { title: { key: 'Set “{name}” to {status}', vars: { name: record.name }, status: lines[0].after.value }, lines, body };
  }
  return { title: { key: 'Change “{name}”', vars: { name: record.name } }, lines, body };
}

function created(call: ApprovalCall, data: ApprovalRecords): CallChange | null {
  const own = call.input.name ?? call.input.title;
  if (typeof own !== 'string' || !own) return null;
  const lines: ChangeLine[] = [];
  let body: string | null = null;
  for (const [field, raw] of Object.entries(call.input)) {
    if (field === 'name' || field === 'title' || raw === undefined || raw === null) continue;
    if (field === 'description' && typeof raw === 'string') { body = raw || null; continue; }
    const label = LABELS[field];
    if (!label || field === 'objectId') return null;
    lines.push({ label: label.label, after: valueOf(field, raw, data) });
  }
  return { title: { key: 'Create “{name}”', vars: { name: own } }, lines, body };
}
