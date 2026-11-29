'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { ConnectionAsk } from '@/types/database';

// A Space's connection asks (P-04): the record of a connection a piece
// of work is waiting on, written by the server when a connection
// proposal is judged — from any entry, including outside the app.
// Members read the asks under RLS; the Settings strip folds them
// against the live connections (connectorsAttention.ts), so an ask
// whose connection has landed stops standing with no writer touching
// it. The one transition a person makes here is the owner's
// dismissal, through the RPC that re-checks ownership inside.

const ASK_COLUMNS = 'id, activity_space_id, name, name_key, preset_key, integration_id, need_kind, waiting_for, entry, requested_by, status, decided_by, decided_at, expires_at, created_at, updated_at';

const asksKey = (spaceId: string | null) => ['connection-asks', spaceId] as const;

async function fetchConnectionAsks(spaceId: string): Promise<ConnectionAsk[]> {
  const { data, error } = await supabase
    .from('connection_asks')
    .select(ASK_COLUMNS)
    .eq('activity_space_id', spaceId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as ConnectionAsk[];
}

const EMPTY: ConnectionAsk[] = [];

export function useConnectionAsks(spaceId: string | null) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: asksKey(spaceId),
    queryFn: () => fetchConnectionAsks(spaceId!),
    enabled: !!spaceId,
    staleTime: 10_000,
    // While an ask stands, its connection may land from another
    // surface (a sign-in finishing, a draft activating): poll gently
    // so the strip clears it instead of offering a settled ask.
    refetchInterval: (q) => ((q.state.data as ConnectionAsk[] | undefined)?.length ? 15_000 : false),
  });
  return {
    data: query.data ?? EMPTY,
    loading: !!spaceId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch: () => qc.invalidateQueries({ queryKey: asksKey(spaceId) }),
  };
}

/** The owner's "no longer needed" on an ask. The RPC re-checks
 *  ownership and pending-ness inside; a refusal surfaces the RPC's
 *  own message through formatError at the surface. */
export async function dismissConnectionAsk(askId: string): Promise<void> {
  const { error } = await supabase.rpc('dismiss_connection_ask', { p_ask_id: askId });
  if (error) throw error;
}
