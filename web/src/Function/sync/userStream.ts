'use client';

import { useEffect } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getQueryClient } from '@/lib/queryClient';
import { retainChannel } from '@/hooks/sharedRealtime';
import { fetchPingedElements, fetchPingedObjects, type PingedElement } from '@/hooks/realtimePings';
import { resyncAfterAgentWork, resyncSoon } from '@/Function/sync/resync';
import { applyWorkspaceDelta, type DeltaContext } from '@/Function/sync/deltaStream';
import type { ExplorerData } from '@/Function/sync/explorerPatch';
import { patchWorkElements, type WorkElement, type WorkElementRow } from '@/AIP/ai/aiWorkModel';

// The one realtime channel the app holds: u:<user id>, private to this user
// (supabase/migrations/20270312090000_realtime_user_pings.sql). The database
// sends a ping per statement to each person who may read what changed —
// {k, op, ids} — and the rows are read here, through row-level security, and
// applied to the caches as deltas (applyWorkspaceDelta). No row's values ride
// on the channel, and Realtime never polls the database for changes.
//
//   el  Elements (the row, its assignees, its homes)   cm  their comments
//   ob  Objects                                         sc  Portfolio comments
//   nt  notifications                                   me  read everything again
//   ch  chats between people (the threads' ids)
//   run a Agent conversation's run moved (its reply, its state)

export interface Ping {
  k: 'el' | 'cm' | 'ob' | 'sc' | 'nt' | 'ch' | 'run' | 'me';
  op?: 'I' | 'U' | 'D';
  ids?: string[];
  /** More ids than one message carries: read everything again. */
  all?: boolean;
  /** With an Object deleted: the Elements that went with it. */
  els?: string[];
}

/** Pings gathered for a moment, one entry per kind and operation, ids merged. */
export function mergePings(pings: readonly Ping[]): Ping[] {
  const out = new Map<string, Ping>();
  for (const p of pings) {
    const key = `${p.k}:${p.op ?? ''}`;
    const held = out.get(key) ?? { k: p.k, op: p.op, ids: [] as string[], els: [] as string[] };
    held.all = held.all || p.all;
    for (const id of p.ids ?? []) if (!held.ids!.includes(id)) held.ids!.push(id);
    for (const id of p.els ?? []) if (!held.els!.includes(id)) held.els!.push(id);
    out.set(key, held);
  }
  return [...out.values()];
}

// ---------- applying ----------
let currentUserId: string | null = null;
const ctx = (): DeltaContext => ({ userId: currentUserId });

// A read answered after a newer ping (or a delete) for the same id is stale.
const generation = new Map<string, number>();
const bump = (ids: readonly string[]) => { for (const id of ids) generation.set(id, (generation.get(id) ?? 0) + 1); };
const snapshot = (ids: readonly string[]) => new Map(ids.map((id) => [id, generation.get(id) ?? 0]));
const stillCurrent = (seen: Map<string, number>, id: string) => (generation.get(id) ?? 0) === seen.get(id);

function cachedElement(qc: QueryClient, id: string): { objectIds?: string[] } | null {
  for (const [, data] of qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] })) {
    for (const list of data ? [data.rootElements, ...data.objects.map((o) => o.elements ?? [])] : []) {
      const el = list.find((e) => e.id === id);
      if (el) return el as { objectIds?: string[] };
    }
  }
  for (const [, data] of qc.getQueriesData<{ elements: { id: string }[] }>({ queryKey: ['my-elements'] })) {
    const el = data?.elements.find((e) => e.id === id);
    if (el) return el as { objectIds?: string[] };
  }
  return null;
}

/** This viewer's Workers, as My Elements knows them. */
function myWorkerIds(qc: QueryClient): Set<string> {
  const ids = new Set<string>();
  for (const [, data] of qc.getQueriesData<{ workers?: { id: string }[] }>({ queryKey: ['my-elements'] })) {
    for (const w of data?.workers ?? []) ids.add(w.id);
  }
  return ids;
}
function inMyElements(qc: QueryClient, id: string): boolean {
  return qc.getQueriesData<{ elements?: { id: string }[] }>({ queryKey: ['my-elements'] })
    .some(([, data]) => data?.elements?.some((e) => e.id === id));
}

function applyElement(qc: QueryClient, row: PingedElement): void {
  const { homeIds, ...rest } = row;
  const objectIds = homeIds.length ? homeIds : row.object_id ? [row.object_id] : [];
  const full = { ...rest, objectIds, isMultiHomed: objectIds.length > 1 } as unknown as Record<string, unknown>;
  const held = cachedElement(qc, row.id);
  if (!held) applyWorkspaceDelta(qc, ctx(), { table: 'elements', type: 'INSERT', new: full, old: {} });
  // An INSERT lands without assignees; the UPDATE that follows carries them.
  applyWorkspaceDelta(qc, ctx(), { table: 'elements', type: 'UPDATE', new: full, old: {} });
  // A new or lost home moves the Element between lists, and one seen only
  // through another home than its first cannot be placed by the INSERT: the
  // tree reads again.
  const placedElsewhere = !held && row.object_id && !objectIds.includes(row.object_id);
  if ((held && (held.objectIds ?? []).join() !== objectIds.join()) || placedElsewhere) {
    void qc.invalidateQueries({ queryKey: ['explorer'] });
  }
  // Assigned to me or taken off me: My Elements gains or loses the row
  // (it also holds the Elements I own).
  const mine = myWorkerIds(qc);
  const belongsToMe = row.owner_id === currentUserId || row.assignees.some((a) => mine.has(a.worker_id));
  if (mine.size && belongsToMe !== inMyElements(qc, row.id)) void qc.invalidateQueries({ queryKey: ['my-elements'] });
}

const remove = (qc: QueryClient, table: 'elements' | 'objects', id: string) =>
  applyWorkspaceDelta(qc, ctx(), { table, type: 'DELETE', new: {}, old: { id } });

/** The Chat sidebar's work tree, patched from rows a ping already
 *  read — it re-reads the tree only as a slow fallback. */
function patchSidebarWork(qc: QueryClient, changed: readonly WorkElementRow[], removedIds: readonly string[] = []): void {
  qc.setQueriesData<WorkElement[]>({ queryKey: ['ai-sidebar-work'] },
    (old) => (old ? patchWorkElements(old, changed, removedIds) : old));
}

async function applyElements(qc: QueryClient, ids: string[]): Promise<void> {
  const seen = snapshot(ids);
  const rows = await fetchPingedElements(ids);
  const found = new Set(rows.map((r) => r.id));
  for (const row of rows) if (stillCurrent(seen, row.id)) applyElement(qc, row);
  // Named but not readable: gone, or no longer this viewer's to see.
  const gone = ids.filter((id) => !found.has(id) && stillCurrent(seen, id));
  for (const id of gone) remove(qc, 'elements', id);
  patchSidebarWork(qc, rows.filter((r) => stillCurrent(seen, r.id)), gone);
}

async function applyObjects(qc: QueryClient, ids: string[]): Promise<void> {
  const seen = snapshot(ids);
  const rows = await fetchPingedObjects(ids);
  const found = new Set(rows.map((r) => r.id));
  for (const row of rows) {
    if (!stillCurrent(seen, row.id)) continue;
    const held = qc.getQueriesData<ExplorerData>({ queryKey: ['explorer'] }).some(([, d]) => d?.objects.some((o) => o.id === row.id));
    applyWorkspaceDelta(qc, ctx(), { table: 'objects', type: held ? 'UPDATE' : 'INSERT', new: row as unknown as Record<string, unknown>, old: {} });
  }
  for (const id of ids) if (!found.has(id) && stillCurrent(seen, id)) remove(qc, 'objects', id);
}

type NotificationListener = (ids: string[], op: Ping['op'] | 'all') => void;
const notificationListeners = new Set<NotificationListener>();
/** The Inbox hears its pings here: the ids of notifications that changed. */
export function onNotificationPing(listener: NotificationListener): () => void {
  notificationListeners.add(listener);
  return () => { notificationListeners.delete(listener); };
}

const runListeners = new Map<string, Set<() => void>>();
/** A followed the Agent run wakes here when its steps or state are written. */
const anyRunListeners = new Set<() => void>();
/** Any of this person's conversation runs moved. The requests list
 *  hears it here; it does not know the run ids in advance, and a
 *  delegated Element run sends no run ping at all. */
export function onAnyRunPing(listener: () => void): () => void {
  anyRunListeners.add(listener);
  return () => { anyRunListeners.delete(listener); };
}

export function onRunPing(runId: string, listener: () => void): () => void {
  const set = runListeners.get(runId) ?? new Set();
  set.add(listener);
  runListeners.set(runId, set);
  return () => { set.delete(listener); if (!set.size) runListeners.delete(runId); };
}

/** Whether the user's channel is joined: pings arrive, so polling can relax. */
export function userStreamJoined(): boolean {
  return lastStatus === 'SUBSCRIBED';
}

// "Read again" may reach a whole Space at once: spread over a few seconds.
const READ_AGAIN_SPREAD_MS = 4_000;

async function applyPing(qc: QueryClient, p: Ping): Promise<void> {
  if (p.all && p.k === 'nt') { for (const listener of notificationListeners) listener([], 'all'); return; }
  if (p.k === 'me' || p.all) { resyncAfterAgentWork(READ_AGAIN_SPREAD_MS); return; }
  const ids = p.ids ?? [];
  switch (p.k) {
    case 'el':
      bump(ids);
      if (p.op === 'D') { for (const id of ids) remove(qc, 'elements', id); patchSidebarWork(qc, [], ids); return; }
      await applyElements(qc, ids);
      return;
    case 'ob':
      bump(ids);
      if (p.op === 'D') {
        for (const id of p.els ?? []) remove(qc, 'elements', id);
        patchSidebarWork(qc, [], p.els ?? []);
        for (const id of ids) remove(qc, 'objects', id);
        return;
      }
      await applyObjects(qc, ids);
      return;
    case 'cm':
      for (const id of ids) void qc.invalidateQueries({ queryKey: ['element', id, 'comments'] });
      void qc.invalidateQueries({ queryKey: ['element-activity'] });
      return;
    case 'sc':
      for (const id of ids) void qc.invalidateQueries({ queryKey: ['strategy-comments', id] });
      return;
    case 'ch':
      void qc.invalidateQueries({ queryKey: ['chat', 'threads'] });
      for (const id of ids) void qc.invalidateQueries({ queryKey: ['chat', 'messages', id] });
      return;
    case 'nt':
      for (const listener of notificationListeners) listener(ids, p.op);
      return;
    case 'run':
      for (const id of ids) for (const listener of runListeners.get(id) ?? []) listener();
      if (ids.length) for (const listener of anyRunListeners) listener();
      return;
  }
}

// ---------- the channel ----------
const GATHER_MS = 200;
let gathered: Ping[] = [];
let gatherTimer: ReturnType<typeof setTimeout> | null = null;

function receive(p: Ping): void {
  // A reply streams: its run wakes at once, not after the gathering moment.
  if (p.k === 'run') { void applyPing(getQueryClient(), p); return; }
  gathered.push(p);
  if (gatherTimer) return;
  gatherTimer = setTimeout(() => {
    gatherTimer = null;
    const batch = mergePings(gathered);
    gathered = [];
    const qc = getQueryClient();
    for (const p of batch) void applyPing(qc, p).catch(() => resyncSoon());
  }, GATHER_MS);
}

let lastStatus: string | undefined;
function onStatus(status: string): void {
  const before = lastStatus;
  lastStatus = status;
  // Joined again after losing the connection: what came meanwhile is missed.
  if (status === 'SUBSCRIBED' && before !== undefined && before !== 'SUBSCRIBED') resyncSoon();
}

/** Holds u:<userId> while signed in; returns the release. */
function retainUserStream(userId: string): () => void {
  currentUserId = userId;
  lastStatus = undefined;
  return retainChannel(
    `u:${userId}`,
    (channel: RealtimeChannel) => channel.on('broadcast', { event: 'd' }, ({ payload }) => receive(payload as Ping)),
    { config: { private: true }, onStatus },
  );
}

// The page back in front after this long reads again what no ping covers.
const RESYNC_AFTER_HIDDEN_MS = 120_000;

/** Mount once, at the app root, while signed in. */
export function useUserStream(userId: string | null): void {
  useEffect(() => {
    if (!userId) return;
    const release = retainUserStream(userId);
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt !== null && Date.now() - hiddenAt >= RESYNC_AFTER_HIDDEN_MS) resyncSoon();
      hiddenAt = null;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      release();
      document.removeEventListener('visibilitychange', onVisibility);
      currentUserId = null;
    };
  }, [userId]);
}
