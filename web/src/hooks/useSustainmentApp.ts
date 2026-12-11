'use client';

import { useCallback, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { parseAppSource, parseAppState, statePatch, type AppSource, type AppState } from '@/Function/widget/generated/model';
import type { Json } from '@/types/supabase';

export interface SustainmentApp {
  source: AppSource | null;
  state: AppState;
  revision: number;
  building: boolean;
  buildError: string | null;
}

/**
 * A free-standing Sustainment app: the source a builder wrote from the
 * request, and the state everyone in the Space shares. Read on its own —
 * the shelf list never carries an app's code — and read again now and then,
 * so a change someone else saved reaches the open app.
 */
export function useSustainmentApp(sustainmentId: string | null) {
  const qc = useQueryClient();
  const key = ['sustainment-app', sustainmentId] as const;
  const queue = useRef<Promise<AppState | undefined>>(Promise.resolve(undefined));
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(sustainmentId),
    // While the builder writes, look often; once it is an app, now and then.
    refetchInterval: (q) => (q.state.data?.building ? 3_000 : 20_000),
    queryFn: async (): Promise<SustainmentApp | null> => {
      const { data, error } = await supabase.from('sustainments')
        .select('app_source, app_state, app_revision, app_building, app_error').eq('id', sustainmentId!).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        source: data.app_source ? parseAppSource(data.app_source) : null,
        state: parseAppState(data.app_state ?? {}),
        revision: data.app_revision,
        building: data.app_building ?? false,
        buildError: data.app_error ?? null,
      };
    },
  });

  /** Saves what the app changed since `base`, key by key, and resolves to
   *  the state everyone now has. */
  const saveState = useCallback((next: AppState, base: AppState): Promise<AppState> => {
    const { set, unset } = statePatch(base, parseAppState(next));
    const saved = queue.current.catch(() => undefined).then(async () => {
      if (!Object.keys(set).length && !unset.length) return parseAppState(next);
      const { data, error } = await supabase.rpc('merge_sustainment_app_state', {
        p_sustainment_id: sustainmentId!, p_set: set as unknown as Json, p_unset: unset,
      });
      if (error) throw error;
      const state = parseAppState(data ?? {});
      qc.setQueryData<SustainmentApp | null>(key, (app) => (app ? { ...app, state } : app));
      return state;
    });
    queue.current = saved;
    return saved;
    // key is rebuilt each render from the id alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sustainmentId, qc]);

  return { app: query.data ?? null, loading: query.isPending && Boolean(sustainmentId), error: query.error, saveState };
}
