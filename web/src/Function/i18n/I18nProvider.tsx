'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { catalogVersion, getCatalog, loadCatalog, subscribeCatalogs } from './catalog';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  interpolate,
  resolveLocale,
  type Locale,
} from './locales';
import { renameNouns } from './spaceNouns';
import { getNounTable, subscribeNounTable } from './spaceNounsStore';

const LOCALE_CHANGE_EVENT = 'clayware:locale-change';

let cachedLocale: Locale | null = null;

function readLocale(): Locale {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  if (cachedLocale) return cachedLocale;
  let saved: string | null = null;
  try { saved = window.localStorage.getItem(LOCALE_STORAGE_KEY); } catch { /* storage may be disabled */ }
  cachedLocale = resolveLocale(saved, window.navigator.languages ?? [window.navigator.language]);
  return cachedLocale;
}

// The viewer's translations start loading as soon as the app's code runs, not
// when the provider first renders.
if (typeof window !== 'undefined') void loadCatalog(readLocale());

/** The message in the viewer's language, or as written (English) while the
 *  language's translations are not here yet. */
function lookup(locale: Locale, message: string): string {
  return getCatalog(locale)?.[message] ?? message;
}

/** The viewer's language outside React (data-layer notices); `t` inside it. */
export function translate(message: string, values?: Record<string, string | number>): string {
  const locale = readLocale();
  return interpolate(renameNouns(lookup(locale, message), getNounTable(), locale), values);
}

function subscribe(listener: () => void): () => void {
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== LOCALE_STORAGE_KEY) return;
    cachedLocale = null;
    listener();
  };
  const handleChange = () => listener();
  window.addEventListener('storage', handleStorage);
  window.addEventListener(LOCALE_CHANGE_EVENT, handleChange);
  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener(LOCALE_CHANGE_EVENT, handleChange);
  };
}

type Translate = (message: string, values?: Record<string, string | number>) => string;

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Translate;
  /** `t` with the built-in nouns kept — for the page where a Space names them. */
  tBuiltIn: Translate;
}

const defaultValue: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  setLocale: () => undefined,
  t: (message, values) => interpolate(message, values),
  tBuiltIn: (message, values) => interpolate(message, values),
};

// The English fallback also keeps independently rendered components (tests,
// previews, and future embedded surfaces) usable without app-level wiring.
const I18nContext = createContext<I18nContextValue>(defaultValue);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const locale = useSyncExternalStore(subscribe, readLocale, () => DEFAULT_LOCALE);

  // Re-render when a language's translations arrive.
  const catalogs = useSyncExternalStore(subscribeCatalogs, catalogVersion, () => 0);

  const setLocale = useCallback((nextLocale: Locale) => {
    void loadCatalog(nextLocale);
    cachedLocale = nextLocale;
    try { window.localStorage.setItem(LOCALE_STORAGE_KEY, nextLocale); } catch { /* ignore */ }
    document.documentElement.lang = nextLocale;
    window.dispatchEvent(new CustomEvent(LOCALE_CHANGE_EVENT));
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    void loadCatalog(locale);
  }, [locale]);

  // The Space's names for Portfolio, Object and Element go into the message
  // text before its values (spaceNouns.ts): a name someone typed stays as typed.
  const nouns = useSyncExternalStore(subscribeNounTable, getNounTable, () => null);
  // `catalogs` is read so that `t` changes identity when translations arrive.
  const tBuiltIn = useCallback<Translate>((message, values) => {
    void catalogs;
    return interpolate(lookup(locale, message), values);
  }, [locale, catalogs]);
  const t = useCallback<Translate>((message, values) => {
    void catalogs;
    return interpolate(renameNouns(lookup(locale, message), nouns, locale), values);
  }, [locale, nouns, catalogs]);

  const value = useMemo(() => ({ locale, setLocale, t, tBuiltIn }), [locale, setLocale, t, tBuiltIn]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
