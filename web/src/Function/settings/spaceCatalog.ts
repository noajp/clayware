// The Space's one list of types, labels and thresholds (space_settings).
// Nothing here touches the network.

import { translate } from '@/Function/i18n/I18nProvider';
import type { RiskThresholds } from '@/types/database';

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
