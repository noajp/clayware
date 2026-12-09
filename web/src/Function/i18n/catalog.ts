import type { Locale } from './locales';

// The translations of one language, read only when someone reads that language.
//
// In a production build each language is its own file, public/i18n/<locale>.json
// (scripts/i18n-catalogs.mjs). The head of the page starts downloading the
// viewer's language before the app's JavaScript (app/layout.tsx) and leaves the
// download on window.__claywareCatalog; by the time the app renders it has
// usually arrived, so the first render is already translated. English needs no
// file: the messages are written in English.
//
// In development the catalog module is imported instead, so an edit to a
// message shows on the next reload without regenerating the files.

type Catalog = Record<string, string>;
type Translated = Exclude<Locale, 'en'>;

interface EarlyCatalog {
  locale: string;
  promise: Promise<Catalog | null>;
  data?: Catalog | null;
}

declare global {
  interface Window {
    __claywareCatalog?: EarlyCatalog;
  }
}

const catalogs: Partial<Record<Translated, Catalog>> = {};
const loading: Partial<Record<Translated, Promise<void>>> = {};
const listeners = new Set<() => void>();
let version = 0;

function adopt(locale: Translated, catalog: Catalog): void {
  if (catalogs[locale]) return;
  catalogs[locale] = catalog;
  version += 1;
  for (const listener of listeners) listener();
}

/** The language's translations once they are here, else null (English text shows). */
export function getCatalog(locale: Locale): Catalog | null {
  if (locale === 'en') return null;
  const held = catalogs[locale];
  if (held) return held;
  // Arrived before the app asked: take it now, so the first render is translated.
  const early = typeof window === 'undefined' ? undefined : window.__claywareCatalog;
  if (early?.locale === locale && early.data) {
    catalogs[locale] = early.data;
    return early.data;
  }
  return null;
}

async function fetchCatalog(locale: Translated): Promise<Catalog | null> {
  if (process.env.NODE_ENV !== 'production') {
    const { MESSAGES } = await import('./messages');
    return MESSAGES[locale];
  }
  const early = window.__claywareCatalog;
  if (early?.locale === locale) {
    const catalog = await early.promise.catch(() => null);
    if (catalog) return catalog;
  }
  const response = await fetch(`/i18n/${locale}.json`);
  return response.ok ? ((await response.json()) as Catalog) : null;
}

// After a failed fetch English shows, and the fetch is tried again after these
// waits (and whenever the browser comes back online), so a dropped request does
// not leave the whole session in English.
const RETRY_DELAYS_MS = [2_000, 10_000, 30_000];
const retries: Partial<Record<Translated, number>> = {};

function retryLater(locale: Translated): void {
  const attempt = retries[locale] ?? 0;
  if (attempt >= RETRY_DELAYS_MS.length) return;
  retries[locale] = attempt + 1;
  const again = () => {
    window.removeEventListener('online', again);
    window.clearTimeout(timer);
    void loadCatalog(locale);
  };
  const timer = window.setTimeout(again, RETRY_DELAYS_MS[attempt]);
  window.addEventListener('online', again);
}

/** Fetch the language's translations if they are not here yet. */
export function loadCatalog(locale: Locale): Promise<void> {
  if (locale === 'en' || getCatalog(locale) || typeof window === 'undefined') return Promise.resolve();
  const pending = loading[locale];
  if (pending) return pending;
  const next = fetchCatalog(locale)
    .then((catalog) => {
      if (!catalog) throw new Error(`no catalog for ${locale}`);
      adopt(locale, catalog);
    })
    .catch(() => { retryLater(locale); })
    .finally(() => { delete loading[locale]; });
  loading[locale] = next;
  return next;
}

/** For useSyncExternalStore: changes whenever a language's translations arrive. */
export function catalogVersion(): number {
  return version;
}

export function subscribeCatalogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
