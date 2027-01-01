// The first session read decides whether the app shell, the homepage,
// or an honest "could not load" shows. When Auth is down, getSession()
// can hang far past any reasonable first paint (2026-12-16: auth token
// 504s left the skeleton up forever), and a rejection with no catch did
// the same. Bound the wait: past it, the session is unknown — not
// signed out — so the caller can say so and offer a reload instead of
// bouncing a signed-in person to the homepage.

const AUTH_SESSION_TIMEOUT_MS = 8_000;

/** Whether Auth says the signed-in account (or its session) no longer exists.
 *  The browser keeps a session until its token expires, so a deleted account
 *  still looks signed in. Any other failure — offline, Auth down — says
 *  nothing about the account and must not sign anyone out. */
export function isAccountGone(error: unknown): boolean {
  const { code, name } = (error ?? {}) as { code?: string; name?: string };
  return code === 'user_not_found' || code === 'session_not_found' || name === 'AuthSessionMissingError';
}

export type SessionRead<T> = { ok: true; value: T } | { ok: false };

/** `read`'s value if it settles inside `ms`, else not-ok. A rejection is
 *  not-ok too, never an unhandled promise. */
export async function readSessionWithin<T>(read: PromiseLike<T>, ms = AUTH_SESSION_TIMEOUT_MS): Promise<SessionRead<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve(read).then((value): SessionRead<T> => ({ ok: true, value }), (): SessionRead<T> => ({ ok: false })),
      new Promise<SessionRead<T>>((resolve) => { timer = setTimeout(() => resolve({ ok: false }), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
