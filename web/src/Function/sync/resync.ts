'use client';

import { getQueryClient } from '@/lib/queryClient';

// Reading again what is not followed live (see deltaStream.ts): every query on
// screen refetches, the rest when next shown.
//
// resyncSoon is for the whole app coming back — the connection rejoined, the
// page back in front after a while. Everyone's connection drops together when
// the database or Realtime struggles, so a resync waits a random few seconds
// and at most one runs a minute: a recovery does not bring every tab back at
// once to read everything.
//
// resyncAfterAgentWork is for this person's screen after the Agent or an agent
// finished work they were watching: what it wrote (a Portfolio, its links, a
// file, a dependency) may sit in a table that is not followed live. It also
// answers a ping that says "read again" (what you may read changed, or more
// changed than one ping names); those can reach a whole Space at once, so
// they pass `spreadMs` to start at a random moment within it.

const MIN_GAP_MS = 60_000;
let lastResync = 0;
let pending: ReturnType<typeof setTimeout> | null = null;

function runResync(): void {
  pending = null;
  lastResync = Date.now();
  void getQueryClient().invalidateQueries();
}

export function resyncSoon(): void {
  if (pending) return;
  const wait = Math.max(0, lastResync + MIN_GAP_MS - Date.now()) + 500 + Math.random() * 4_500;
  pending = setTimeout(runResync, wait);
}

let afterAgent: ReturnType<typeof setTimeout> | null = null;
export function resyncAfterAgentWork(spreadMs = 0): void {
  if (afterAgent) clearTimeout(afterAgent);
  afterAgent = setTimeout(() => {
    afterAgent = null;
    lastResync = Date.now();
    void getQueryClient().invalidateQueries();
  }, 1_500 + Math.random() * spreadMs);
}
