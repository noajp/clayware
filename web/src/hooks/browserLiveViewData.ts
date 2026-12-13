'use client';

import { useCallback, useEffect, useState } from 'react';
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

const rpc = supabase.rpc as unknown as (
  fn: string, args: Record<string, unknown>,
) => PromiseLike<{ error: { message: string } | null }>;

export function useBrowserLiveView(runId: string) {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await (supabase as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: LiveSession | null }> };
        };
      };
    }).from('browser_live_sessions')
      .select('asset_id, frame_jpeg, url, title, width, height, captured_at, control_by, control_until')
      .eq('run_id', runId).maybeSingle();
    setSession(data);
  }, [runId]);

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    const first = setTimeout(() => { void load(); }, 0);
    const timer = setInterval(() => { void load(); }, 2000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);

  const act = useCallback(async (fn: string, args: Record<string, unknown>) => {
    const { error: e } = await rpc(fn, args);
    setError(e?.message ?? null);
    await load();
  }, [load]);

  return { session, uid, error, act };
}
