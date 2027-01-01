'use client';

import { useCallback, useEffect, useState } from 'react';
import type { AiSessionSummary } from '@/hooks/useAiConversations';

// Which Agents' conversations moved since one last looked, kept in this
// browser. A conversation met for the first time counts as seen, so a new
// browser does not light them all.

const KEY = 'clayware:chat:seen';
type Seen = Record<string, string>;

function read(): Seen {
  if (typeof window === 'undefined') return {};
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Seen : {};
  } catch { return {}; }
}

/** Pure. What is seen once these conversations are listed and one is open;
 *  the same object when nothing changed. */
export function seenAfter(seen: Seen, chats: readonly Pick<AiSessionSummary, 'id' | 'updated_at'>[], openId: string | null): Seen {
  const news = chats.filter((c) => (seen[c.id] === undefined || c.id === openId) && seen[c.id] !== c.updated_at);
  return news.length ? { ...seen, ...Object.fromEntries(news.map((c) => [c.id, c.updated_at])) } : seen;
}

export function useSeenAiChats(chats: readonly AiSessionSummary[], openId: string | null) {
  const [seen, setSeen] = useState<Seen>(read);
  const next = seenAfter(seen, chats, openId);
  // Settled while rendering: the list never paints an open chat as unread.
  if (next !== seen) setSeen(next);
  useEffect(() => {
    try { window.localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* kept for this visit */ }
  }, [seen]);
  return useCallback((chat: AiSessionSummary) => (next[chat.id] ?? '') >= chat.updated_at, [next]);
}
