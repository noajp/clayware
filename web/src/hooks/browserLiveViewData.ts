'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { retainChannel } from './sharedRealtime';

/** What the runner's browser is on and who controls it. The row holds no
 *  picture: frames arrive on the owner's private Realtime channel. */
export interface LiveSession {
  asset_id: string;
  url: string | null;
  title: string | null;
  width: number;
  height: number;
  captured_at: string | null;
  control_by: string | null;
  control_until: string | null;
}

/** The latest frame, as the relay broadcast it. */
export interface LiveFrame {
  frame_jpeg: string;
  url: string | null;
  title: string | null;
  width: number;
  height: number;
}

// A method taken off the client loses its `this` and throws when a
// live session first appears; call it on the client every time.
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (
    name: string, values: Record<string, unknown>,
  ) => PromiseLike<{ error: { message: string } | null }>).call(supabase, fn, args);

/** How often the session row is read again: it changes when the page or the
 *  control does, not with every frame. */
const SESSION_EVERY_MS = 3000;
/** The watch lease is ten seconds; renewing it this often keeps it open. */
const WATCH_EVERY_MS = 5000;

// One channel per runner, however many views show it. The handler is
// module-level (retainChannel's rule), so frames are fanned out from here.
const frameListeners = new Map<string, Set<(frame: LiveFrame) => void>>();
const liveTopic = (assetId: string) => `browser-live:${assetId}`;

function receiveFrame(assetId: string, payload: unknown): void {
  const p = payload as Partial<LiveFrame> | null;
  if (!p || typeof p.frame_jpeg !== 'string') return;
  const frame: LiveFrame = {
    frame_jpeg: p.frame_jpeg,
    url: p.url ?? null,
    title: p.title ?? null,
    width: Number(p.width) || 1280,
    height: Number(p.height) || 900,
  };
  frameListeners.get(assetId)?.forEach((listener) => listener(frame));
}

function listenForFrames(assetId: string, listener: (frame: LiveFrame) => void): () => void {
  let set = frameListeners.get(assetId);
  if (!set) { set = new Set(); frameListeners.set(assetId, set); }
  set.add(listener);
  const release = retainChannel(
    liveTopic(assetId),
    (channel: RealtimeChannel) => channel.on('broadcast', { event: 'frame' }, ({ payload }) => receiveFrame(assetId, payload)),
    { config: { private: true } },
  );
  return () => {
    release();
    set.delete(listener);
    if (set.size === 0) frameListeners.delete(assetId);
  };
}

const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export function useBrowserLiveView(runId: string) {
  const [session, setSession] = useState<LiveSession | null>(null);
  // The frame remembers which runner sent it, so another runner's view starts blank.
  const [latest, setLatest] = useState<{ assetId: string; frame: LiveFrame } | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = useRef(false);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const { data } = await (supabase as unknown as {
        from: (table: string) => {
          select: (cols: string) => {
            eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: LiveSession | null }> };
          };
        };
      }).from('browser_live_sessions')
        .select('asset_id, url, title, width, height, captured_at, control_by, control_until')
        .eq('run_id', runId).maybeSingle();
      setSession(data);
    } finally { loading.current = false; }
  }, [runId]);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    const first = setTimeout(() => { void load(); }, 0);
    // A hidden tab reads nothing; it reads again as soon as it is shown.
    const timer = setInterval(() => { if (visible()) void load(); }, SESSION_EVERY_MS);
    const onShow = () => { if (visible()) void load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [load]);

  const assetId = session?.asset_id;
  useEffect(() => {
    if (!assetId) return;
    const stop = listenForFrames(assetId, (frame) => setLatest({ assetId, frame }));
    // The runner moves the picture only while this lease is held, so a hidden
    // tab lets it stop.
    // Supabase builders are lazy thenables: without .then() the lease
    // request never leaves the browser and video never starts.
    const watch = () => {
      if (!visible()) return;
      void rpc('watch_browser_live', { p_asset_id: assetId }).then(({ error: e }) => {
        if (e) setError(e.message);
      });
    };
    watch();
    const timer = setInterval(watch, WATCH_EVERY_MS);
    document.addEventListener('visibilitychange', watch);
    return () => { stop(); clearInterval(timer); document.removeEventListener('visibilitychange', watch); };
  }, [assetId]);

  const act = useCallback(async (fn: string, args: Record<string, unknown>) => {
    const { error: e } = await rpc(fn, args);
    setError(e?.message ?? null);
    await load();
  }, [load]);

  const frame = latest && latest.assetId === assetId ? latest.frame : null;
  return { session, frame, uid, error, act };
}
