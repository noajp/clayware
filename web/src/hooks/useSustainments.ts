'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { Sustainment } from '@/types/database';
import type { Json } from '@/types/supabase';
import type { FunctionDefinition } from '@/Function/sustainment/definition';
import { callApi } from '@/hooks/useSustainmentRecords';

/** True for a read of a table the database does not have yet (its migration
 *  not run): PostgREST's PGRST205, or Postgres's 42P01. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === 'PGRST205' || error.code === '42P01'
    || /relation .* does not exist|could not find the table/i.test(error.message ?? '');
}

/** What a refused change says. The page translates it. */
export const NOT_ALLOWED = 'Only the person who made this, or an owner of the Space, can change it.';

/** What deleting a Sustainment with records says: the ledger keeps every
 *  record, so its foreign keys refuse the delete. The page translates it. */
export const HAS_RECORDS = 'This Sustainment has records, so it can’t be deleted. Records are kept for the history.';

/** Row-level security refuses a change by matching no row, without an
 *  error. A change that touched none is a refusal, and is reported as one
 *  rather than passing for a save. */
export function assertChanged(rows: readonly unknown[] | null | undefined): void {
  if (!rows || rows.length === 0) throw new Error(NOT_ALLOWED);
}

/** A function to create with a new Sustainment. */
export interface NewFunctionInput {
  name: string;
  icon: string | null;
  templateKey: string | null;
  differences?: string | null;
  definition: FunctionDefinition;
}

/** What creating a Sustainment takes: its name and icon, what it is for,
 *  and the functions it starts with (drafts). */
export interface NewSustainmentInput {
  name: string;
  icon: string | null;
  description?: string | null;
  functions?: readonly NewFunctionInput[];
}

/** The order_index that puts a new Sustainment after the last one. */
export function nextSustainmentOrder(rows: readonly Pick<Sustainment, 'order_index'>[]): number {
  let last = 0;
  for (const r of rows) if (r.order_index != null && r.order_index > last) last = r.order_index;
  return last + 1;
}

/** Built from a request, including while its first build is running or
 *  after that build failed. The request is the identity; revision zero
 *  and building false is a failed app, not a definition shell. */
export function isSustainmentApp(s: Pick<Sustainment, 'app_revision' | 'app_building' | 'app_request'>): boolean {
  return (s.app_revision ?? 0) > 0 || Boolean(s.app_building) || Boolean(s.app_request);
}

/** A Space's Sustainments, in their order. A Space whose database has no
 *  sustainments table yet has none, rather than an error. */
async function fetchSustainments(spaceId: string, signal?: AbortSignal): Promise<Sustainment[]> {
  // Never the app's code or data: those are read when the app opens.
  let query = supabase.from('sustainments').select('id, activity_space_id, name, icon, description, order_index, created_by, created_at, updated_at, app_revision, app_building, app_request')
    .eq('activity_space_id', spaceId)
    .order('order_index', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) {
    if (isMissingTable(error)) return [];
    // The page can land before the free-app migration: the shelf still lists.
    if (error.code === '42703' || error.code === 'PGRST204') {
      const before = await supabase.from('sustainments').select('*').eq('activity_space_id', spaceId)
        .order('order_index', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (before.error) throw before.error;
      return (before.data ?? []) as Sustainment[];
    }
    throw error;
  }
  return (data ?? []) as Sustainment[];
}

const EMPTY: Sustainment[] = [];
const sustainmentsKey = (userId: string | null, spaceId: string | null) => ['sustainments', userId, spaceId] as const;

/** The active Space's Sustainments, and a way to add one. */
export function useSustainments() {
  const userId = useCurrentUserId();
  const spaceId = useActiveSpaceId();
  const enabled = Boolean(userId && spaceId);
  const qc = useQueryClient();
  const key = sustainmentsKey(userId, spaceId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchSustainments(spaceId!, signal),
    enabled,
    staleTime: 30_000,
  });
  const data = enabled ? query.data ?? EMPTY : EMPTY;

  const create = useMutation({
    // The create dialog shows this failure inline.
    meta: { silent: true },
    mutationFn: async ({ name, icon, description, functions = [] }: NewSustainmentInput): Promise<Sustainment> => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('A name is required.');
      if (!userId || !spaceId) throw new Error('No Space is open.');
      // One call, one transaction: the RPC numbers order_index on the
      // server and lands the initial functions with the Sustainment, so
      // a stale cache can no longer misorder the shelf, and a failed
      // function insert no longer needs a compensating delete here.
      const { data: row, error } = await supabase.rpc('create_sustainment', {
        p_space_id: spaceId,
        p_name: trimmed,
        p_icon: icon,
        p_description: description?.trim() || null,
        p_functions: functions.map((f) => ({
          name: f.name.trim(),
          icon: f.icon,
          template_key: f.templateKey,
          differences: f.differences?.trim() || null,
          definition: f.definition as unknown as Json,
        })),
      });
      if (error) throw error;
      return row as unknown as Sustainment;
    },
    onSuccess: (row) => {
      qc.setQueryData<Sustainment[]>(key, (rows) => [...(rows ?? []), row]);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['sustainments'] });
      qc.invalidateQueries({ queryKey: ['sustainment-functions'] });
    },
  });

  // A new app from a request: the very route conversation takes
  // (createSustainment), so the screen and the Agent build the same way.
  const createApp = useMutation({
    meta: { silent: true },
    mutationFn: async (request: string): Promise<string> => {
      if (!userId || !spaceId) throw new Error('No Space is open.');
      const row = await callApi('POST', '/sustainments', { spaceId, request }) as { id?: string } | null;
      if (!row?.id) throw new Error('Could not create the Sustainment.');
      return row.id;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['sustainments'] }),
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<Pick<Sustainment, 'name' | 'icon' | 'description'>> }) => {
      const { data: rows, error } = await supabase.from('sustainments').update(patch).eq('id', id).select('id');
      if (error) throw error;
      assertChanged(rows);
    },
    onMutate: ({ id, patch }) => {
      qc.setQueryData<Sustainment[]>(key, (rows) => rows?.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['sustainments'] }),
  });

  const remove = useMutation({
    // The sidebar says why a delete was refused.
    meta: { silent: true },
    mutationFn: async (id: string) => {
      const { data: rows, error } = await supabase.from('sustainments').delete().eq('id', id).select('id');
      if (error) throw error.code === '23503' ? new Error(HAS_RECORDS) : error;
      assertChanged(rows);
    },
    onSuccess: (_done, id) => {
      qc.setQueryData<Sustainment[]>(key, (rows) => rows?.filter((r) => r.id !== id));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['sustainments'] });
      qc.invalidateQueries({ queryKey: ['sustainment-functions'] });
    },
  });

  return {
    data,
    loading: enabled && query.isPending,
    error: enabled ? query.error : null,
    createSustainment: create.mutateAsync,
    createSustainmentApp: createApp.mutateAsync,
    creating: create.isPending,
    updateSustainment: update.mutateAsync,
    deleteSustainment: remove.mutateAsync,
  };
}
