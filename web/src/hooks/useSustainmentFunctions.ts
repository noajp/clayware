'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { nextOrder, statusPatch, type FunctionDefinition, type FunctionStatus } from '@/Function/sustainment/definition';
import { assertChanged, isMissingTable, NOT_ALLOWED, type NewFunctionInput } from '@/hooks/useSustainments';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { SustainmentFunction } from '@/types/database';
import type { Json } from '@/types/supabase';

/** A Sustainment's functions, in their order. A database without the
 *  table yet has none, rather than an error. */
async function fetchFunctions(sustainmentId: string, signal?: AbortSignal): Promise<SustainmentFunction[]> {
  let query = supabase.from('sustainment_functions').select('*')
    .eq('sustainment_id', sustainmentId)
    .order('order_index', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
  return (data ?? []) as SustainmentFunction[];
}

const EMPTY: SustainmentFunction[] = [];

/** Someone (a person, the Agent, the CLI) changed the function after it was read. */
const CHANGED_MEANWHILE = 'This function changed after you opened it. It has been read again; make your change once more.';

export type FunctionPatch = Partial<{
  name: string;
  icon: string | null;
  differences: string | null;
  definition: FunctionDefinition;
  status: FunctionStatus;
}>;

/** One Sustainment's functions, and ways to add, change and remove them. */
export function useSustainmentFunctions(sustainmentId: string | null) {
  const userId = useCurrentUserId();
  const spaceId = useActiveSpaceId();
  const enabled = Boolean(userId && spaceId && sustainmentId);
  const qc = useQueryClient();
  const key = ['sustainment-functions', userId, sustainmentId] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchFunctions(sustainmentId!, signal),
    enabled,
    staleTime: 30_000,
  });
  const data = enabled ? query.data ?? EMPTY : EMPTY;

  const create = useMutation({
    meta: { silent: true },
    mutationFn: async (input: NewFunctionInput): Promise<SustainmentFunction> => {
      const name = input.name.trim();
      if (!name) throw new Error('A name is required.');
      if (!userId || !spaceId || !sustainmentId) throw new Error('No Sustainment is open.');
      const { data: row, error } = await supabase.from('sustainment_functions').insert({
        activity_space_id: spaceId,
        sustainment_id: sustainmentId,
        name,
        icon: input.icon,
        template_key: input.templateKey,
        differences: input.differences?.trim() || null,
        definition: input.definition as unknown as Json,
        order_index: nextOrder(data),
        created_by: userId,
      }).select('*').single();
      if (error) throw error;
      return row as SustainmentFunction;
    },
    onSuccess: (row) => qc.setQueryData<SustainmentFunction[]>(key, (rows) => [...(rows ?? []), row]),
    onSettled: () => qc.invalidateQueries({ queryKey: ['sustainment-functions'] }),
  });

  // The same write the tools make (sustainmentTools.ts writeIfUnchanged):
  // only over the row as it was read, and content only on a draft, so a
  // screen open since before the Agent or the CLI changed the function does not
  // write over that change, and a published function is never rewritten
  // in place.
  const update = useMutation({
    // One at a time: each write is checked against the row the one before
    // it left (its onSuccess puts the saved row, with its new updated_at,
    // in the cache), so two quick edits do not refuse each other.
    scope: { id: `sustainment-function-update:${sustainmentId ?? ''}` },
    mutationFn: async ({ id, patch }: { id: string; patch: FunctionPatch }): Promise<SustainmentFunction | null> => {
      const { status, definition, ...rest } = patch;
      const row = {
        ...rest,
        ...(definition ? { definition: definition as unknown as Json } : {}),
        ...(status ? statusPatch(status) : {}),
      };
      const read = (qc.getQueryData<SustainmentFunction[]>(key) ?? []).find((r) => r.id === id);
      const content = Object.keys(patch).some((k) => k !== 'status');
      let q = supabase.from('sustainment_functions').update(row).eq('id', id);
      if (read?.updated_at) q = q.eq('updated_at', read.updated_at);
      if (content) q = q.eq('status', 'draft');
      const { data: rows, error } = await q.select('*');
      // A write the row's policy refuses (a member publishing), as the tools say it.
      if (error) throw (error as { code?: string }).code === '42501' ? new Error(NOT_ALLOWED) : error;
      if (rows?.length) return rows[0] as SustainmentFunction;
      // Only updated_at tells: the cached row already carries this write's
      // optimistic status, and every change, status included, moves it.
      const { data: now } = await supabase.from('sustainment_functions').select('updated_at').eq('id', id).maybeSingle();
      if (read && now && now.updated_at !== read.updated_at) throw new Error(CHANGED_MEANWHILE);
      assertChanged(rows);
      throw new Error(NOT_ALLOWED);
    },
    onSuccess: (saved) => {
      if (saved) qc.setQueryData<SustainmentFunction[]>(key, (rows) => rows?.map((r) => (r.id === saved.id ? saved : r)));
    },
    onMutate: ({ id, patch }) => {
      const { status, ...rest } = patch;
      qc.setQueryData<SustainmentFunction[]>(key, (rows) => rows?.map((r) => (r.id === id
        ? { ...r, ...rest, ...(status ? statusPatch(status) : {}) } : r)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['sustainment-functions'] }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data: rows, error } = await supabase.from('sustainment_functions').delete().eq('id', id).select('id');
      if (error) throw error;
      assertChanged(rows);
    },
    onSuccess: (_, id) => qc.setQueryData<SustainmentFunction[]>(key, (rows) => rows?.filter((r) => r.id !== id)),
    onSettled: () => qc.invalidateQueries({ queryKey: ['sustainment-functions'] }),
  });

  return {
    data,
    loading: enabled && query.isPending,
    error: enabled ? query.error : null,
    createFunction: create.mutateAsync,
    updateFunction: update.mutateAsync,
    removeFunction: remove.mutateAsync,
  };
}
