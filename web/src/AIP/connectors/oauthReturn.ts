'use client';

import { useSyncExternalStore } from 'react';

// Coming back from an integration sign-in — Google, GitHub or Microsoft
// (ADR 0035). integration-oauth redirects to
//   /?integration_oauth=finish&handle=<one-time handle>&integration=<id>
//   /?integration_oauth=admin_consent&integration=<id>
//   /?integration_oauth=error&integration=<id>
// The page reads that once, removes it from the address, opens the screen the
// sign-in started from (Settings › AI, or Reviews when it began
// there) and, for `finish`, confirms the sign-in with POST /finish under the
// signed-in person's JWT — nothing is stored until then, and only for the
// person who started it. `admin_consent` means the organization's
// administrator must approve Clayware first; the screen offers the approval
// link (POST /admin-consent). The outcome is left here for that screen to show.

export type OAuthReturn =
  | { kind: 'finish'; handle: string; integrationId: string | null }
  | { kind: 'admin_consent'; integrationId: string | null }
  | { kind: 'error'; integrationId: string | null };

export interface OAuthOutcome {
  status: 'pending' | 'ok' | 'admin_consent' | 'error';
  integrationId: string | null;
  /** The server's reason when finishing failed (an English source string for t()). */
  message: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE = /^[A-Za-z0-9_-]{43,128}$/;

/** Pure. The sign-in result in a query string, or null when there is none. */
export function readOAuthReturn(search: string): OAuthReturn | null {
  const params = new URLSearchParams(search);
  const result = params.get('integration_oauth');
  const id = params.get('integration');
  const integrationId = id && UUID.test(id) ? id : null;
  if (result === 'error') return { kind: 'error', integrationId };
  if (result === 'admin_consent') return { kind: 'admin_consent', integrationId };
  if (result !== 'finish') return null;
  const handle = params.get('handle') ?? '';
  return HANDLE.test(handle) ? { kind: 'finish', handle, integrationId } : { kind: 'error', integrationId };
}

/** Pure. The URL without the sign-in parameters (path, other params and hash kept). */
export function stripOAuthReturn(href: string): string {
  const u = new URL(href);
  for (const key of ['integration_oauth', 'integration', 'handle']) u.searchParams.delete(key);
  return `${u.pathname}${u.search}${u.hash}`;
}

/** sessionStorage: the Settings page a sign-in was started from, when it is not Connectors (a harness install returns to Harnesses). */
const OAUTH_RETURN_SETTINGS_PAGE_KEY = 'clayware.integrationOAuth.returnPage';
const OAUTH_RETURN_DESTINATION_KEY = 'clayware.integrationOAuth.returnDestination';
const RETURN_PAGES = new Set(['harnesses', 'connectors']);

export type OAuthReturnDestination =
  | { kind: 'settings'; page?: 'harnesses' | 'connectors' }
  | { kind: 'ai' };

export function saveOAuthReturnSettingsPage(page: string): void {
  try { sessionStorage.setItem(OAUTH_RETURN_SETTINGS_PAGE_KEY, page); } catch { /* storage unavailable */ }
}

/** The Settings page to come back to, read once; null means Connectors. */
export function takeOAuthReturnSettingsPage(): string | null {
  try {
    const page = sessionStorage.getItem(OAUTH_RETURN_SETTINGS_PAGE_KEY);
    sessionStorage.removeItem(OAUTH_RETURN_SETTINGS_PAGE_KEY);
    return page && RETURN_PAGES.has(page) ? page : null;
  } catch {
    return null;
  }
}

/** Records where an OAuth sign-in started (e.g. Copilot chat) so the app returns directly there (CM-03). */
export function saveOAuthReturnDestination(dest: OAuthReturnDestination): void {
  try { sessionStorage.setItem(OAUTH_RETURN_DESTINATION_KEY, JSON.stringify(dest)); } catch { /* storage unavailable */ }
}

/** Reads and clears the saved OAuth return destination, if any (CM-03). */
export function takeOAuthReturnDestination(): OAuthReturnDestination | null {
  try {
    const raw = sessionStorage.getItem(OAUTH_RETURN_DESTINATION_KEY);
    sessionStorage.removeItem(OAUTH_RETURN_DESTINATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { kind?: unknown; page?: unknown };
    if (parsed?.kind === 'ai') return { kind: 'ai' };
    if (parsed?.kind === 'settings') {
      const page = typeof parsed.page === 'string' && RETURN_PAGES.has(parsed.page)
        ? (parsed.page as 'harnesses' | 'connectors')
        : undefined;
      return { kind: 'settings', ...(page ? { page } : {}) };
    }
    return null;
  } catch {
    return null;
  }
}

let current: OAuthOutcome | null = null;
const listeners = new Set<() => void>();
const finishing = new Set<string>();

export function setOAuthOutcome(next: OAuthOutcome | null) {
  current = next;
  listeners.forEach((l) => l());
}

/**
 * Records the return and, for `finish`, confirms it once with `finish`
 * (a handle is used at most once even if this is called again).
 */
export async function completeOAuthReturn(ret: OAuthReturn, finish: (handle: string) => Promise<string | null>): Promise<void> {
  if (ret.kind === 'error' || ret.kind === 'admin_consent') {
    setOAuthOutcome({ status: ret.kind, integrationId: ret.integrationId, message: null });
    return;
  }
  if (finishing.has(ret.handle)) return;
  finishing.add(ret.handle);
  setOAuthOutcome({ status: 'pending', integrationId: ret.integrationId, message: null });
  try {
    const id = await finish(ret.handle);
    setOAuthOutcome({ status: 'ok', integrationId: id ?? ret.integrationId, message: null });
  } catch (e) {
    setOAuthOutcome({ status: 'error', integrationId: ret.integrationId, message: e instanceof Error ? e.message : null });
  }
}

export function useOAuthOutcome(): OAuthOutcome | null {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => current,
    () => null,
  );
}
