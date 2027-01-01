import { useSyncExternalStore } from 'react';

// How the Agent runs when someone asks it for something on a page: which model
// and how hard it thinks. The choice is the person's own, kept in this
// browser; the server accepts only the models and efforts listed here.

// The Agent is the product's own; the model behind it is named by what it is
// like to use, not by its maker's name for it.
export const CLAY_MODELS = [
  { id: 'claude-opus-5-5', label: 'Most capable' },
  { id: 'claude-fable-5-2', label: 'Advanced' },
  { id: 'claude-sonnet-5-5', label: 'Standard' },
  { id: 'claude-haiku-5-5', label: 'Fast' },
] as const;
export const CLAY_EFFORTS = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
] as const;

type ClayModel = (typeof CLAY_MODELS)[number]['id'];
type ClayEffort = (typeof CLAY_EFFORTS)[number]['id'];
interface ClaySettings { model: ClayModel; effort: ClayEffort }

const DEFAULTS: ClaySettings = { model: 'claude-sonnet-5-5', effort: 'medium' };
const KEY = 'clayware:clay:settings';
const listeners = new Set<() => void>();
let cached: ClaySettings | null = null;

/** A stored value as settings, falling back field by field. */
function parseClaySettings(raw: unknown): ClaySettings {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    model: CLAY_MODELS.some((m) => m.id === v.model) ? (v.model as ClayModel) : DEFAULTS.model,
    effort: CLAY_EFFORTS.some((e) => e.id === v.effort) ? (v.effort as ClayEffort) : DEFAULTS.effort,
  };
}

export function getClaySettings(): ClaySettings {
  if (cached) return cached;
  let stored: unknown = null;
  try { stored = JSON.parse(window.localStorage.getItem(KEY) ?? 'null'); } catch { /* unreadable: the defaults */ }
  cached = parseClaySettings(stored);
  return cached;
}

export function setClaySettings(patch: Partial<ClaySettings>) {
  cached = parseClaySettings({ ...getClaySettings(), ...patch });
  try { window.localStorage.setItem(KEY, JSON.stringify(cached)); } catch { /* kept for this page only */ }
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useClaySettings = () => useSyncExternalStore(subscribe, getClaySettings, () => DEFAULTS);
