// The Space's one list of types, labels, templates and thresholds, read from
// and written to the Domain rows that store them. Reading is a union in a
// fixed order; writing goes to every row the viewer may change and reports
// what was refused. Nothing here touches the network.

import { translate } from '@/Function/i18n/I18nProvider';
import type { Domain, DomainRiskThresholds, ElementTemplate } from '@/types/database';

type Ordered = Pick<Domain, 'id' | 'order_index' | 'created_at'>;

/** The order rows are read in, and so which one wins where two disagree:
 *  the lower order_index, then the older, then the id. */
export function byDomainOrder(a: Ordered, b: Ordered): number {
  return (a.order_index ?? 0) - (b.order_index ?? 0)
    || (Date.parse(a.created_at ?? '') || 0) - (Date.parse(b.created_at ?? '') || 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export interface SpaceType {
  name: string;
  icon: string | null;
}

type TypeStore = Pick<Domain, 'element_types' | 'element_type_icons' | 'object_types' | 'object_type_icons'>;

export const typesOf = (d: TypeStore, kind: 'element' | 'object'): string[] =>
  (kind === 'object' ? d.object_types : d.element_types) ?? [];

const typeIconsOf = (d: TypeStore, kind: 'element' | 'object'): Record<string, string> =>
  (kind === 'object' ? d.object_type_icons : d.element_type_icons) ?? {};

/** The names a row holds an icon under for this type, whatever their case. */
export function typeIconNames(d: TypeStore, kind: 'element' | 'object', name: string): string[] {
  return Object.keys(typeIconsOf(d, kind)).filter((k) => k.toLowerCase() === name.toLowerCase());
}

/** Every type of the Space once, in the order first met. Names are matched
 *  without case; the first spelling and the first icon are kept. */
export function mergeTypes(domains: readonly TypeStore[], kind: 'element' | 'object'): SpaceType[] {
  const out = new Map<string, SpaceType>();
  for (const d of domains) {
    for (const name of typesOf(d, kind)) {
      const key = name.toLowerCase();
      if (!out.has(key)) out.set(key, { name, icon: null });
    }
  }
  for (const d of domains) {
    for (const [name, icon] of Object.entries(typeIconsOf(d, kind))) {
      const type = out.get(name.toLowerCase());
      if (type && !type.icon && typeof icon === 'string' && icon) type.icon = icon;
    }
  }
  return [...out.values()];
}

/** Each threshold from the first row that sets it. */
export function mergeThresholds(domains: readonly Pick<Domain, 'risk_thresholds'>[]): DomainRiskThresholds {
  const out: DomainRiskThresholds = {};
  for (const d of domains) {
    for (const [key, value] of Object.entries(d.risk_thresholds ?? {}) as [keyof DomainRiskThresholds, number | null | undefined][]) {
      if (value !== undefined && value !== null && out[key] === undefined) out[key] = value;
    }
  }
  return out;
}

export interface SpaceTemplate {
  /** The first row, which the others equal. */
  template: ElementTemplate;
  rows: ElementTemplate[];
}

/** Templates alike in every field are one template of the Space. Two that
 *  share a name and differ stay two, so neither is hidden or overwritten. */
export function mergeTemplates(rows: readonly ElementTemplate[], domainIds: readonly string[]): SpaceTemplate[] {
  const rank = new Map(domainIds.map((id, i) => [id, i]));
  const sorted = rows
    .filter((r) => rank.has(r.domain_id))
    .sort((a, b) => rank.get(a.domain_id)! - rank.get(b.domain_id)!
      || a.order_index - b.order_index
      || a.name.localeCompare(b.name)
      || (a.id < b.id ? -1 : 1));
  const out = new Map<string, SpaceTemplate>();
  for (const r of sorted) {
    const key = JSON.stringify([
      r.name.trim().toLowerCase(), r.type, r.status, r.priority, r.description, r.estimated_hours,
      [...r.labels].sort(), [...r.assignee_worker_ids].sort(),
    ]);
    const group = out.get(key);
    if (group) group.rows.push(r); else out.set(key, { template: r, rows: [r] });
  }
  return [...out.values()];
}

export interface WriteResult<T> {
  saved: T[];
  failed: T[];
  /** The first refusal, for the message. */
  error: unknown;
}

/** Run one write per item to the end: a refused one does not stop the rest,
 *  and the result says which ones landed. */
export async function writeEach<T>(items: readonly T[], write: (item: T) => Promise<unknown>): Promise<WriteResult<T>> {
  const settled = await Promise.allSettled(items.map((item) => Promise.resolve().then(() => write(item))));
  const result: WriteResult<T> = { saved: [], failed: [], error: undefined };
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') { result.saved.push(items[i]); return; }
    result.failed.push(items[i]);
    if (result.failed.length === 1) result.error = s.reason;
  });
  return result;
}

const REFUSED_CODES = new Set(['42501', 'P0002', 'PGRST116']);

/** A failed settings write in the viewer's words. A refusal by the database
 *  reads as one, not as the row it was about. */
export function settingsErrorMessage(e: unknown): string {
  const error = e as { code?: unknown; message?: unknown } | null | undefined;
  const message = typeof error?.message === 'string' ? error.message : '';
  if (REFUSED_CODES.has(String(error?.code ?? '')) || /\bDomains?\b/.test(message)) {
    return translate('You don’t have permission to change this.');
  }
  return message || translate('Something went wrong while saving.');
}

/** What to say after a write that did not land everywhere, or null when it did. */
export function writeProblem(result: WriteResult<unknown>): string | null {
  if (result.failed.length === 0) return null;
  const error = settingsErrorMessage(result.error);
  if (result.saved.length === 0) return error;
  return translate('Saved in {saved} of {total} parts of this Space. The rest were left as they were: {error}', {
    saved: result.saved.length, total: result.saved.length + result.failed.length, error,
  });
}
