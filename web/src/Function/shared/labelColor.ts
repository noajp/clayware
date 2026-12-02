import { useSyncExternalStore } from 'react';
import { getActiveSpaceId } from '@/Function/space/activeSpaceStore';

// Named palette shown in the "Pick a color for label" picker. Keys are stored
// in space_settings.label_colors (name -> key); hex is what we actually render.
export const LABEL_PALETTE: { key: string; label: string; hex: string }[] = [
  { key: 'grey',     label: 'Grey',      hex: '#8b8d98' },
  { key: 'darkgrey', label: 'Dark Grey', hex: '#5f626b' },
  { key: 'purple',   label: 'Purple',    hex: '#8b5cf6' },
  { key: 'teal',     label: 'Teal',      hex: '#14b8a6' },
  { key: 'green',    label: 'Green',     hex: '#10b981' },
  { key: 'yellow',   label: 'Yellow',    hex: '#ffd700' },
  { key: 'orange',   label: 'Orange',    hex: '#f97316' },
  { key: 'pink',     label: 'Pink',      hex: '#ec4899' },
  { key: 'red',      label: 'Red',       hex: '#ef4444' },
];
const PALETTE_HEX: Record<string, string> = Object.fromEntries(LABEL_PALETTE.map((p) => [p.key, p.hex]));

/** A palette key's color; an unknown key reads as grey. */
export function paletteHex(key: string): string {
  return PALETTE_HEX[key] ?? PALETTE_HEX.grey;
}

// Stable auto-colour from the name, used until a colour is picked.
const FALLBACK = ['#ef4444', '#f97316', '#f59e0b', '#84cc16', '#10b981', '#14b8a6', '#3b82f6', '#6366f1', '#8b5cf6', '#ec4899'];
function deterministic(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (Math.imul(h, 31) + name.charCodeAt(i)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}

// One catalogue per Space (label name -> palette key) + a tiny external store
// so every chip re-renders when the catalogue hydrates or a colour is picked.
const catalog = new Map<string, Record<string, string>>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach((l) => l()); };

/** Seed/replace a Space's colour catalogue (called when its settings load). */
export function hydrateLabelColors(spaceId: string, map: Record<string, string> | null | undefined) {
  const prev = catalog.get(spaceId);
  const next = map ?? {};
  // Avoid a needless emit (and render loop) when nothing changed.
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
  catalog.set(spaceId, next);
  emit();
}

/** Optimistically set one label's colour locally (pair with the DB write). */
export function setLabelColorLocal(spaceId: string, name: string, colorKey: string) {
  catalog.set(spaceId, { ...(catalog.get(spaceId) ?? {}), [name]: colorKey });
  emit();
}

export function labelColorKey(name: string, spaceId?: string | null): string | undefined {
  const s = spaceId ?? getActiveSpaceId();
  return s ? catalog.get(s)?.[name] : undefined;
}

/**
 * Every name the Space's catalogue holds a colour for — including labels
 * Settings created ahead of use, which no Element mentions yet.
 */
export function spaceLabelNames(spaceId?: string | null): string[] {
  const s = spaceId ?? getActiveSpaceId();
  return s ? Object.keys(catalog.get(s) ?? {}) : [];
}

/** Hex colour for a label — the picked palette colour, else an auto colour. */
export function labelColor(name: string, spaceId?: string | null): string {
  const key = labelColorKey(name, spaceId);
  return (key && PALETTE_HEX[key]) || deterministic(name);
}

/** Subscribe a component so it re-renders on catalogue changes. */
export function useLabelColors(): number {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => version,
    () => version,
  );
}
