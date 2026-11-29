'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isMissingTable } from '@/hooks/useSustainments';
import type { LedgerRow } from '@/Function/sustainment/ledger';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { Json } from '@/types/supabase';

// A published function's ledger (supabase/migrations/…_sustainment_records.sql):
// every record, in the order recorded, and the two things a person does to
// a claim from the screen — confirm it, or cancel it. Both go through
// append_sustainment_records, the one way records are written, so the
// database's checks (a claim is confirmed once per step of its type's
// approval, only by the people that step names, never after it was
// cancelled) hold here as for the tools; the record says a person did it.

// Every column, so a column the ledger gains (a confirmation's step) is read
// once the database has it, and the screen keeps working while it does not.
const SELECT = '*';
const EMPTY: LedgerRow[] = [];

async function fetchRecords(functionId: string, signal?: AbortSignal): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = [];
  // In the order recorded, page after page until one comes back empty: the
  // server may cap a page below what is asked, so a short page is not the end.
  for (let from = 0; ; ) {
    let query = supabase.from('sustainment_records').select(SELECT)
      .eq('function_id', functionId).order('seq', { ascending: true }).range(from, from + 999);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) {
      if (isMissingTable(error)) return [];
      throw error;
    }
    if (!data || data.length === 0) return rows;
    rows.push(...(data as unknown as LedgerRow[]));
    from += data.length;
  }
}

export function useSustainmentRecords(functionId: string | null, enabled = true) {
  const userId = useCurrentUserId();
  const on = Boolean(userId && functionId && enabled);
  const qc = useQueryClient();
  const key = ['sustainment-records', userId, functionId] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchRecords(functionId!, signal),
    enabled: on,
    staleTime: 15_000,
  });

  const act = useMutation({
    meta: { silent: true },
    mutationFn: async ({ action, id, note }: { action: 'confirm' | 'reverse'; id: string; note?: string }) => {
      if (!functionId) throw new Error('No function is open.');
      const record: Record<string, string> = { action, target_id: id, source: 'person' };
      if (note?.trim()) record.note = note.trim();
      const { error } = await supabase.rpc('append_sustainment_records', {
        p_function_id: functionId, p_records: [record] as unknown as Json, p_agent: 'Clayware',
      });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  return {
    rows: on ? query.data ?? EMPTY : EMPTY,
    loading: on && query.isLoading,
    error: query.error,
    confirm: (id: string) => act.mutateAsync({ action: 'confirm', id }),
    cancel: (id: string, note?: string) => act.mutateAsync({ action: 'reverse', id, note }),
    busy: act.isPending,
  };
}
