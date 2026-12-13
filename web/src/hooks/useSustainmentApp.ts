'use client';

import { useCallback, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { callApi } from '@/hooks/useSustainmentRecords';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import { parseAppSource, parseAppState, statePatch, type AppSource, type AppState } from '@/Function/widget/generated/model';
import type { Json } from '@/types/supabase';

export interface AppScreen { id: string; label: string; icon?: string; group?: string }

export interface SustainmentApp {
  screens: AppScreen[];
  source: AppSource | null;
  state: AppState;
  revision: number;
  building: boolean;
  buildError: string | null;
  buildStuck: boolean;
  kind: string;
}

/** Declared screens as the sidebar may draw them; anything else in
 *  an old or hand-edited source is simply no navigation. */
function appScreens(source: unknown): AppScreen[] {
  const raw = (source as { screens?: unknown } | null)?.screens;
  if (!Array.isArray(raw)) return [];
  const screens = raw.filter((s): s is AppScreen => Boolean(s) && typeof s === 'object'
    && typeof (s as AppScreen).id === 'string' && typeof (s as AppScreen).label === 'string');
  return screens.length > 1 ? screens.slice(0, 12) : [];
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
      // Generated types lag the static migration, so app_kind rides a cast.
      const { data, error } = await supabase.from('sustainments')
        .select('app_source, app_state, app_revision, app_building, app_error, app_kind, updated_at' as '*').eq('id', sustainmentId!).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      // The worker lives 150 seconds. A build older than four minutes
      // died without a word; the page says so rather than building
      // forever (the server records the same verdict on its next read).
      const buildStuck = Boolean(data.app_building)
        && Date.now() - Date.parse(data.updated_at) > 240_000;
      return {
        source: data.app_source ? parseAppSource(data.app_source) : null,
        screens: appScreens(data.app_source),
        state: parseAppState(data.app_state ?? {}),
        revision: data.app_revision,
        building: Boolean(data.app_building) && !buildStuck,
        buildError: data.app_error ?? null,
        buildStuck,
        kind: (data as { app_kind?: string }).app_kind ?? 'app',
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

  const reported = useRef(new Set<string>());
  /** An uncaught error from the running app, kept once per revision and
   *  message from this page; the server counts sightings across people. */
  const reportRuntimeError = useCallback((message: string) => {
    const revision = query.data?.revision;
    if (!sustainmentId || !revision || !message.trim()) return;
    const key = `${revision}:${message}`;
    if (reported.current.has(key)) return;
    reported.current.add(key);
    void supabase.rpc('record_sustainment_app_runtime_error', {
      p_sustainment_id: sustainmentId, p_revision: revision, p_message: message,
    });
  }, [sustainmentId, query.data?.revision]);

  /** Build a failed or stopped app again, from its own request. */
  const rebuild = useCallback(async () => {
    await callApi('POST', `/sustainments/${sustainmentId}/app`, {});
    await query.refetch();
  }, [sustainmentId, query]);
  return { app: query.data ?? null, rebuild, reportRuntimeError, loading: query.isPending && Boolean(sustainmentId), error: query.error, saveState };
}

/** The server's record of who changed the app or its data. The screen
 *  cannot write it; triggers do, the way an Element's History is kept. */
export function useSustainmentAppHistory(sustainmentId: string, revision: number | undefined, state: unknown) {
  return useQuery({
    queryKey: ['sustainment-app-history', sustainmentId, revision, JSON.stringify(state ?? {})],
    queryFn: async () => {
      const { data } = await supabase.from('sustainment_app_history')
        .select('id, kind, actor_name, detail, created_at').eq('sustainment_id', sustainmentId)
        .order('created_at', { ascending: false }).limit(50);
      return (data ?? []).map((h) => ({
        id: h.id, kind: h.kind === 'code' ? 'created' : 'data', detail: h.detail,
        author: h.actor_name ?? '', createdAt: new Date(h.created_at),
      }));
    },
  });
}

/** Who is looking: the same person the server records in History, handed
 *  to the app so "my requests" and an approver's button are real. */
export function useSustainmentViewer(spaceId: string) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ['sustainment-viewer', spaceId, userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const [{ data: profile }, { data: member }] = await Promise.all([
        supabase.from('profiles').select('display_name').eq('id', userId!).maybeSingle(),
        supabase.from('activity_space_members').select('role').eq('activity_space_id', spaceId).eq('user_id', userId!).maybeSingle(),
      ]);
      return { id: userId!, name: profile?.display_name ?? '', role: member?.role ?? 'member' };
    },
  });
}
