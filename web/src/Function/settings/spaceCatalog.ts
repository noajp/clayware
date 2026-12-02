// The Space's one list of types, labels and thresholds (space_settings), and
// how the Domain rows that held them before are read as one while a database
// has no such row yet. Nothing here touches the network.

import { translate } from '@/Function/i18n/I18nProvider';
import type { ElementTemplate, RiskThresholds } from '@/types/database';

export interface SpaceSettings {
  element_types: string[];
  object_types: string[];
  element_type_icons: Record<string, string>;
  object_type_icons: Record<string, string>;
  label_colors: Record<string, string>;
  risk_thresholds: RiskThresholds;
}

export const EMPTY_SPACE_SETTINGS: SpaceSettings = {
  element_types: [], object_types: [], element_type_icons: {}, object_type_icons: {}, label_colors: {}, risk_thresholds: {},
};

interface Ordered { id: string; order_index: number | null; created_at: string | null }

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

export type TypeKind = 'element' | 'object';
type TypeStore = Pick<SpaceSettings, 'element_types' | 'element_type_icons' | 'object_types' | 'object_type_icons'>;

const typesOf = (d: TypeStore, kind: TypeKind): string[] =>
  (kind === 'object' ? d.object_types : d.element_types) ?? [];

export const typeIconsOf = (d: TypeStore, kind: TypeKind): Record<string, string> =>
  (kind === 'object' ? d.object_type_icons : d.element_type_icons) ?? {};

/** The names an icon is held under for this type, whatever their case. */
export function typeIconNames(d: TypeStore, kind: TypeKind, name: string): string[] {
  return Object.keys(typeIconsOf(d, kind)).filter((k) => k.toLowerCase() === name.toLowerCase());
}

/** Every type once, in the order first met. Names are matched without case;
 *  the first spelling and the first icon are kept. */
export function mergeTypes(stores: readonly TypeStore[], kind: TypeKind): SpaceType[] {
  const out = new Map<string, SpaceType>();
  for (const d of stores) {
    for (const name of typesOf(d, kind)) {
      const key = name.toLowerCase();
      if (!out.has(key)) out.set(key, { name, icon: null });
    }
  }
  for (const d of stores) {
    for (const [name, icon] of Object.entries(typeIconsOf(d, kind))) {
      const type = out.get(name.toLowerCase());
      if (type && !type.icon && typeof icon === 'string' && icon) type.icon = icon;
    }
  }
  return [...out.values()];
}

/** The Space's types with their icons. */
export const spaceTypes = (settings: TypeStore, kind: TypeKind): SpaceType[] => mergeTypes([settings], kind);

/** Several Domains' settings as the Space's one: each type, icon, colour and
 *  threshold from the first row that has it. The migration that made
 *  space_settings copies them by the same rules. */
export function settingsOfDomains(domains: readonly (SpaceSettings & Ordered)[]): SpaceSettings {
  const rows = [...domains].sort(byDomainOrder);
  const out: SpaceSettings = { ...EMPTY_SPACE_SETTINGS, label_colors: {}, risk_thresholds: {} };
  for (const kind of ['element', 'object'] as const) {
    const types = mergeTypes(rows, kind);
    const names = types.map((type) => type.name);
    const icons = Object.fromEntries(types.flatMap((type) => (type.icon ? [[type.name, type.icon]] : [])));
    if (kind === 'object') Object.assign(out, { object_types: names, object_type_icons: icons });
    else Object.assign(out, { element_types: names, element_type_icons: icons });
  }
  for (const d of rows) {
    out.label_colors = { ...(d.label_colors ?? {}), ...out.label_colors };
    for (const [key, value] of Object.entries(d.risk_thresholds ?? {}) as [keyof RiskThresholds, number | null | undefined][]) {
      if (value !== undefined && value !== null && out.risk_thresholds[key] === undefined) out.risk_thresholds[key] = value;
    }
  }
  return out;
}

/** One template of several alike in every field: the first by the order of
 *  the Domains that hold them. Two that share a name and differ stay two. */
export function mergeTemplates(rows: readonly ElementTemplate[], domainIds: readonly string[]): ElementTemplate[] {
  const rank = new Map(domainIds.map((id, i) => [id, i]));
  const placeOf = (r: ElementTemplate) => rank.get(r.domain_id ?? '');
  const sorted = rows
    .filter((r) => placeOf(r) !== undefined)
    .sort((a, b) => placeOf(a)! - placeOf(b)!
      || a.order_index - b.order_index
      || a.name.localeCompare(b.name)
      || (a.id < b.id ? -1 : 1));
  const out = new Map<string, ElementTemplate>();
  for (const r of sorted) {
    const key = JSON.stringify([
      r.name.trim().toLowerCase(), r.type, r.status, r.priority, r.description, r.estimated_hours,
      [...r.labels].sort(), [...r.assignee_worker_ids].sort(),
    ]);
    if (!out.has(key)) out.set(key, r);
  }
  return [...out.values()];
}

/** The database has no such table, column or function yet: the web is
 *  released minutes before the migrations it goes with. */
const NOT_THERE_YET = new Set(['42P01', '42703', 'PGRST202', 'PGRST204', 'PGRST205']);

export const isNotThereYet = (error: unknown): boolean =>
  NOT_THERE_YET.has(String((error as { code?: unknown } | null | undefined)?.code ?? ''));

const REFUSED_CODES = new Set(['42501', 'P0002', 'PGRST116']);

/** A failed settings write in the viewer's words. A refusal by the database
 *  reads as one, not as the row it was about. */
export function settingsErrorMessage(e: unknown): string {
  const error = e as { code?: unknown; message?: unknown } | null | undefined;
  if (REFUSED_CODES.has(String(error?.code ?? ''))) return translate('You don’t have permission to change this.');
  const message = typeof error?.message === 'string' && !isNotThereYet(e) ? error.message : '';
  return message || translate('Something went wrong while saving.');
}
