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

const FENCE = /```(chart|elements|choices)[^\n]*\n([\s\S]*?)```/g;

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
    if (spec || items || choices) {
      if (before.trim()) parts.push({ kind: 'text', text: before });
      parts.push(
        spec ? { kind: 'chart', spec }
          : items ? { kind: 'elements', items }
            : { kind: 'choices', spec: choices! },
      );
    } else {
      parts.push({ kind: 'text', text: before + m[0] });
    }
    last = m.index! + m[0].length;
  }
  const rest = content.slice(last);
  const opens = [rest.indexOf('```chart'), rest.indexOf('```elements'), rest.indexOf('```choices')].filter((i) => i >= 0);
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
