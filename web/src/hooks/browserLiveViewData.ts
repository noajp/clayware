'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface LiveSession {
  asset_id: string;
  frame_jpeg: string | null;
  url: string | null;
  title: string | null;
  width: number;
  height: number;
  captured_at: string | null;
  control_by: string | null;
  control_until: string | null;
}

// A method taken off the client loses its `this` and throws when a
// live session first appears; call it on the client every time.
const rpc = (fn: string, args: Record<string, unknown>) =>
  (supabase.rpc as unknown as (
    name: string, values: Record<string, unknown>,
  ) => PromiseLike<{ error: { message: string } | null }>).call(supabase, fn, args);

export function useBrowserLiveView(runId: string) {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = useRef(false);
  const lastLoad = useRef(0);
  const hasSession = useRef(false);

  const load = useCallback(async () => {
    if (loading.current || (!hasSession.current && Date.now() - lastLoad.current < 2000)) return;
    lastLoad.current = Date.now();
    loading.current = true;
    try {
    const { data } = await (supabase as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: LiveSession | null }> };
        };
      };
    }).from('browser_live_sessions')
      .select('asset_id, frame_jpeg, url, title, width, height, captured_at, control_by, control_until')
      .eq('run_id', runId).maybeSingle();
    hasSession.current = !!data?.frame_jpeg;
    setSession(data);
    } finally { loading.current = false; }
  }, [runId]);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    const first = setTimeout(() => { void load(); }, 0);
    const timer = setInterval(() => { void load(); }, 125);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);

  const assetId = session?.asset_id;
  useEffect(() => {
    if (!assetId) return;
    // Supabase builders are lazy thenables: without .then() the lease
    // request never leaves the browser and video never starts.
    const watch = () => {
      void rpc('watch_browser_live', { p_asset_id: assetId }).then(({ error: e }) => {
        if (e) setError(e.message);
      });
    };
    watch();
    const timer = setInterval(watch, 5000);
    return () => clearInterval(timer);
  }, [assetId]);

  const act = useCallback(async (fn: string, args: Record<string, unknown>) => {
    const { error: e } = await rpc(fn, args);
    setError(e?.message ?? null);
    await load();
  }, [load]);

  return { session, uid, error, act };
}
