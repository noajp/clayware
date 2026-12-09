'use client';

import { EMPTY_EXPLORER_DATA, normalizeExplorerData, type ExplorerData } from '@/Function/sync/explorerPatch';
import { supabase } from '@/lib/supabase';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';


// ============================================
// Data structure for explorer (flat list of Objects)
// ============================================
// Objects hold Elements.
export type { ExplorerData } from '@/Function/sync/explorerPatch';
const EXPLORER_KEY = ['explorer', '__all__'] as const;

// Every Object the viewer reads, in every Space, with its Elements. Single
// round trip — the get_explorer_data RPC assembles the whole enriched tree
// (objects → elements → assignees+worker) in Postgres, as the viewer may read
// it; the output shape matches ExplorerData 1:1. A surface of one Space
// narrows it (hooks/useSpaceExplorer), so every Space switch is instant and
// one cache takes every delta. An assignee's `worker` carries only what the
// screens read of it (name, avatar, type, user_id, role, status, AI model and
// config, capacity); a Worker's other columns come from the Worker lists.
// Elements keep every column: the detail editor and Duplicate read the
// description from these rows.
// A refetch superseded by a newer one (a burst of deltas invalidates the key
// again before the tree arrives) aborts its request, so the browser stops
// downloading and parsing a tree nobody will read.
async function fetchExplorerData({ signal }: { signal: AbortSignal }): Promise<ExplorerData> {
  const { data, error } = await supabase.rpc('get_explorer_data').abortSignal(signal);
  if (error) throw error;
  return normalizeExplorerData(data as ExplorerData | null);
}

export function useObjects() {
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: EXPLORER_KEY,
    queryFn: fetchExplorerData,
    placeholderData: keepPreviousData,
  });

  // Realtime deltas arrive through Function/sync/deltaStream (mounted at the app root).

  // Match the old API — returns a Promise so inline-add submission can await
  // the next data snapshot.
  const refetch = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: EXPLORER_KEY });
  }, [qc]);

  return {
    data: query.data ?? EMPTY_EXPLORER_DATA,
    loading: query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch,
  };
}
