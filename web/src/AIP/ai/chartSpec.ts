import { dayIndexOf } from '@/Function/shared/dateUtils';

// Charts inside the AI's answer. The model writes a fenced block
//
//   ```chart
//   {"type":"bar","title":"…","data":[{"name":"4月","売上":120}, …]}
//   ```
//
// and the answer shows it as a chart. The block is data only: anything that
// does not parse into a spec stays visible as code, never runs.

export type ChartType = 'bar' | 'line' | 'area' | 'pie';

export interface ChartSpec {
  type: ChartType;
  title?: string;
  /** One row per category; `name` labels it, the other keys are numbers. */
  data: Array<{ name: string } & Record<string, string | number>>;
  /** The numeric keys drawn, in order. */
  series: string[];
  stacked?: boolean;
}

export interface ChoicesSpec {
  question?: string;
  options: { label: string; recommended?: boolean }[];
}

export type AnswerPart =
  | { kind: 'text'; text: string }
  | { kind: 'chart'; spec: ChartSpec }
  | { kind: 'elements'; items: ElementListItem[] }
  | { kind: 'choices'; spec: ChoicesSpec }
  | { kind: 'schedule'; spec: ScheduleSpec }
  | { kind: 'pending' };

/** One Element in an answer's list: what a row shows. The model writes
 *
 *   ```elements
 *   [{"id":"<uuid>","title":"…","status":"todo","assignees":["TAKA"]}]
 *   ```
 *
 *  and the answer shows rows — the Status mark, the title, the due day, who
 *  is on it. With the id, the row changes the Element in place. */
export interface ElementListItem {
  id?: string;
  title: string;
  status: string;
  assignees: string[];
  due?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['backlog', 'todo', 'in_progress', 'review', 'done', 'blocked', 'cancelled'];

/** The list from the block's JSON, or null when it is not one. */
function parseElementList(raw: string): ElementListItem[] | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  const rows = Array.isArray(v) ? v : (v && typeof v === 'object' && Array.isArray((v as { items?: unknown }).items) ? (v as { items: unknown[] }).items : null);
  if (!rows || rows.length === 0 || rows.length > MAX_ROWS) return null;
  const out: ElementListItem[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const r = row as Record<string, unknown>;
    const title = typeof r.title === 'string' ? r.title.trim() : '';
    if (!title) return null;
    const word = String(r.status ?? 'todo').toLowerCase().replace(/[\s-]+/g, '_');
    const status = word === 'in_review' ? 'review' : STATUSES.includes(word) ? word : 'todo';
    const who = Array.isArray(r.assignees) ? r.assignees : r.assignee != null ? [r.assignee] : [];
    out.push({
      ...(typeof r.id === 'string' && UUID.test(r.id) ? { id: r.id } : {}),
      title, status,
      assignees: who.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()),
      ...(typeof r.due === 'string' && r.due ? { due: r.due } : {}),
    });
  }
  return out;
}

const TYPES: ChartType[] = ['bar', 'line', 'area', 'pie'];
const MAX_ROWS = 200;

/** A spec from the block's JSON, or null when it is not one. */
export function parseChartSpec(raw: string): ChartSpec | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const type = TYPES.includes(o.type as ChartType) ? (o.type as ChartType) : null;
  if (!type || !Array.isArray(o.data) || o.data.length === 0 || o.data.length > MAX_ROWS) return null;
  const data: ChartSpec['data'] = [];
  for (const row of o.data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const r = row as Record<string, unknown>;
    const out: Record<string, string | number> = { name: String(r.name ?? r.label ?? '') };
    for (const [k, val] of Object.entries(r)) {
      if (k === 'name' || k === 'label') continue;
      if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    }
    data.push(out as ChartSpec['data'][number]);
  }
  const found = [...new Set(data.flatMap((r) => Object.keys(r).filter((k) => k !== 'name')))];
  const asked = Array.isArray(o.series) ? o.series.filter((s): s is string => typeof s === 'string' && found.includes(s)) : [];
  const series = asked.length ? asked : found;
  if (series.length === 0) return null;
  return {
    type,
    ...(typeof o.title === 'string' && o.title.trim() ? { title: o.title.trim().slice(0, 120) } : {}),
    data,
    series: type === 'pie' ? series.slice(0, 1) : series.slice(0, 6),
    ...(o.stacked === true ? { stacked: true } : {}),
  };
}

/** Pure. Parses a ```choices fenced block (UND-14): requires 2–5 distinct
 *  non-empty options and at most 1 `recommended: true`. Malformed JSON or
 *  out-of-range specs return null so the block renders as plain prose. */
export function parseChoicesSpec(raw: string): ChoicesSpec | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as { question?: unknown; options?: unknown };
  if (!Array.isArray(o.options) || o.options.length < 2 || o.options.length > 5) return null;
  const seen = new Set<string>();
  const options: { label: string; recommended?: boolean }[] = [];
  let recommendedCount = 0;
  for (const item of o.options) {
    const label = typeof item === 'string'
      ? item.trim()
      : (item && typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string'
        ? (item as { label: string }).label.trim()
        : '');
    if (!label) return null;
    const key = label.replace(/\s+/g, ' ').toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    const rec = item !== null && typeof item === 'object' && (item as { recommended?: unknown }).recommended === true;
    if (rec) recommendedCount += 1;
    options.push({ label, ...(rec ? { recommended: true } : {}) });
  }
  if (recommendedCount > 1) return null;
  const question = typeof o.question === 'string' && o.question.trim() ? o.question.trim().slice(0, 300) : undefined;
  return { ...(question ? { question } : {}), options };
}

/** Dates as bars on one line of time. The model writes
 *
 *   ```schedule
 *   {"rows":[{"name":"…","start":"2026-03-12","end":"2026-05-31","limit":"2026-05-21"}],"target":{"label":"…","date":"2026-09-08"}}
 *   ```
 *
 *  `limit` is the last day a row may end: the days past it are the delay. */
export interface ScheduleSpec {
  rows: { name: string; start: string; end: string; limit?: string }[];
  target?: { label?: string; date: string };
}

const MAX_SCHEDULE_ROWS = 12;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (v: unknown): string | null => (typeof v === 'string' && DAY.test(v) && dayIndexOf(v) !== null ? v : null);

/** Pure. A schedule from the block's JSON, or null when a row has no real span. */
export function parseScheduleSpec(raw: string): ScheduleSpec | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as { rows?: unknown; target?: unknown };
  if (!Array.isArray(o.rows) || !o.rows.length || o.rows.length > MAX_SCHEDULE_ROWS) return null;
  const rows: ScheduleSpec['rows'] = [];
  for (const row of o.rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const r = row as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name.trim() : '';
    const start = dayOf(r.start), end = dayOf(r.end), limit = dayOf(r.limit);
    if (!name || !start || !end || end < start) return null;
    rows.push({ name, start, end, ...(limit && limit < end ? { limit } : {}) });
  }
  const g = o.target && typeof o.target === 'object' ? o.target as Record<string, unknown> : null;
  const date = dayOf(g?.date);
  return {
    rows,
    ...(date ? { target: { date, ...(typeof g?.label === 'string' && g.label.trim() ? { label: g.label.trim().slice(0, 40) } : {}) } } : {}),
  };
}

export interface ScheduleLayout {
  /** Every place is a percentage of the line's width. */
  rows: { name: string; start: string; end: string; left: number; width: number; over: { left: number; width: number; days: number } | null }[];
  /** The first days of months, thinned so their names do not touch. */
  months: { day: number; at: number }[];
  target: { at: number } | null;
}

/** Pure. Where each bar, month and the target day stand on the line. */
export function scheduleLayout(spec: ScheduleSpec): ScheduleLayout {
  const at = (d: string) => dayIndexOf(d)!;
  const from = Math.min(...spec.rows.map((r) => at(r.start)), ...(spec.target ? [at(spec.target.date)] : []));
  // An end is the day the work is still on, so a bar reaches the day after it.
  const to = Math.max(...spec.rows.map((r) => at(r.end) + 1), ...(spec.target ? [at(spec.target.date) + 1] : []));
  const span = Math.max(1, to - from);
  const pct = (day: number) => ((day - from) / span) * 100;
  const months: ScheduleLayout['months'] = [];
  for (let day = from; day < to; day++) {
    if (new Date(day * 86_400_000).getUTCDate() === 1) months.push({ day, at: pct(day) });
  }
  const every = Math.max(1, Math.ceil(months.length / 6));
  return {
    rows: spec.rows.map((r) => {
      const left = pct(at(r.start));
      const limit = r.limit ? Math.max(at(r.start), at(r.limit) + 1) : null;
      const end = at(r.end) + 1;
      return {
        name: r.name, start: r.start, end: r.end, left, width: pct(limit ?? end) - left,
        over: limit !== null ? { left: pct(limit), width: pct(end) - pct(limit), days: at(r.end) - at(r.limit!) } : null,
      };
    }),
    months: months.filter((m, i) => i % every === 0 && m.at < 94),
    target: spec.target ? { at: pct(at(spec.target.date)) } : null,
  };
}

const FENCE = /```(chart|elements|choices|schedule)[^\n]*\n([\s\S]*?)```/g;

/** Splits an answer into prose, charts, element lists, and choice cards. A
 *  fenced block still being streamed (opened, not yet closed) is `pending`; a
 *  block that is not a valid spec stays in the prose as code. */
export function splitAnswer(content: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const m of content.matchAll(FENCE)) {
    const before = content.slice(last, m.index);
    const spec = m[1] === 'chart' ? parseChartSpec(m[2]) : null;
    const items = m[1] === 'elements' ? parseElementList(m[2]) : null;
    const choices = m[1] === 'choices' ? parseChoicesSpec(m[2]) : null;
    const schedule = m[1] === 'schedule' ? parseScheduleSpec(m[2]) : null;
    if (spec || items || choices || schedule) {
      if (before.trim()) parts.push({ kind: 'text', text: before });
      parts.push(
        spec ? { kind: 'chart', spec }
          : items ? { kind: 'elements', items }
            : schedule ? { kind: 'schedule', spec: schedule }
              : { kind: 'choices', spec: choices! },
      );
    } else {
      parts.push({ kind: 'text', text: before + m[0] });
    }
    last = m.index! + m[0].length;
  }
  const rest = content.slice(last);
  const opens = [rest.indexOf('```chart'), rest.indexOf('```elements'), rest.indexOf('```choices'), rest.indexOf('```schedule')].filter((i) => i >= 0);
  const open = opens.length ? Math.min(...opens) : -1;
  if (open >= 0) {
    if (rest.slice(0, open).trim()) parts.push({ kind: 'text', text: rest.slice(0, open) });
    parts.push({ kind: 'pending' });
  } else if (rest.trim()) {
    parts.push({ kind: 'text', text: rest });
  }
  // Adjacent prose pieces read as one.
  return parts.reduce<AnswerPart[]>((acc, p) => {
    const prev = acc[acc.length - 1];
    if (p.kind === 'text' && prev?.kind === 'text') prev.text += p.text;
    else acc.push(p);
    return acc;
  }, []);
}
