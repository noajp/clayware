'use client';

import { fetchMySpaceIds, SPACE_IDS_QUERY_KEY } from '@/Function/space/mySpaces';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { readAllPages } from '@/hooks/readAllPages';
import { translate } from '@/Function/i18n/I18nProvider';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { ActivitySpace, ActivitySpaceInsert, ActivitySpaceUpdate } from '@/types/database';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';


// The Guests of a Space, for Settings > Member and People: people who reach
// part of it without being a member. Read through two RPCs (SECURITY DEFINER,
// see their migrations), because the membership tables do not let a member of
// the Space read every Object's and Domain's rows: those invited to an Object,
// and those invited to a Domain before.
export interface SpaceGuest {
  user_id: string;
  /** Whether they only look on there. */
  viewer: boolean;
}

export async function fetchSpaceGuests(spaceId: string, signal: AbortSignal = new AbortController().signal): Promise<SpaceGuest[]> {
  const [ofObjects, ofDomains] = await Promise.all([
    readAllPages<{ user_id: string; object_id: string; object_role: string }>('Object guests', async (from, to) => {
      const read = await supabase.rpc('get_space_guest_object_members', { p_space_id: spaceId }, { count: 'exact' })
        .order('object_id').order('user_id').range(from, to).abortSignal(signal);
      // Until the database has it: none.
      return read.error && isNotThereYet(read.error) ? { data: [], count: 0, error: null } : read;
    }, (row) => `${row.object_id}:${row.user_id}`),
    readAllPages<{ user_id: string; domain_id: string; domain_role: string }>('Domain guests', (from, to) => supabase
      .rpc('get_space_guest_domain_members', { p_space_id: spaceId }, { count: 'exact' })
      .order('domain_id').order('user_id').range(from, to).abortSignal(signal), (row) => `${row.domain_id}:${row.user_id}`),
  ]);
  return [
    ...ofObjects.map((r) => ({ user_id: r.user_id, viewer: r.object_role === 'viewer' })),
    ...ofDomains.map((r) => ({ user_id: r.user_id, viewer: r.domain_role === 'viewer' })),
  ];
}

// ============================================
// ActivitySpace CRUD + useActivitySpaces hook
// The top-level org container (company / enterprise).
// ============================================

export async function createActivitySpace(
  input: ActivitySpaceInsert & { user_id: string },
): Promise<ActivitySpace> {
  const { user_id, ...fields } = input;
  // The database enrols the creator as the Space's owner in the same insert
  // (activity_spaces_enrol_creator); the browser writes no membership rows.
  const { data, error } = await supabase
    .from('activity_spaces')
    .insert({ ...fields, created_by: user_id })
    .select()
    .single();
  if (error) throw error;
  return data as ActivitySpace;
}

export async function updateActivitySpace(id: string, updates: ActivitySpaceUpdate): Promise<ActivitySpace> {
  const { data, error } = await supabase
    .from('activity_spaces')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as ActivitySpace;
}

export async function deleteActivitySpace(id: string): Promise<void> {
  // Deleting a Space leaves its Domains without one (on delete set null), and
  // nothing shows a Domain: read them before, remove the ones the viewer owns
  // after, so a refused Space delete takes nothing with it. One that still has
  // Objects is refused by the database (domains_delete_guard) and stays.
  const { data: domains } = await supabase.from('domains').select('id').eq('activity_space_id', id);
  // RLS lets only owners delete, and a refused delete matches no rows rather
  // than erroring; ask for the deleted ids so both failures are visible.
  const { data, error } = await supabase.from('activity_spaces').delete().eq('id', id).select('id');
  if (error) throw new Error(translate('The Space could not be deleted. Try again.'));
  if (!data?.length) throw new Error(translate('Only an owner of this Space can delete it.'));
  await Promise.allSettled((domains ?? []).map(async (domain) => supabase.from('domains').delete().eq('id', domain.id)));
}

const SPACES_QUERY_KEY = ['spaces'] as const;

async function fetchMemberSpaces(userId: string): Promise<ActivitySpace[]> {
  const ids = await fetchMySpaceIds(userId);
  if (ids.length === 0) return [];
  const { data: rows, error } = await supabase
    .from('activity_spaces')
    .select('*')
    .in('id', ids)
    .order('order_index');
  if (error) throw error;
  return (rows ?? []) as ActivitySpace[];
}

const EMPTY_SPACES: ActivitySpace[] = [];

/** Membership-scoped ActivitySpace list — the spaces the signed-in user belongs
 *  to. Signed-out hands back an empty list (the gate then shows the create-space
 *  onboarding). Shared query: every mount reads one cached row. */
export function useActivitySpaces() {
  const userId = useCurrentUserId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [...SPACES_QUERY_KEY, userId],
    queryFn: () => fetchMemberSpaces(userId!),
    enabled: !!userId,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
  const refetch = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: SPACE_IDS_QUERY_KEY });
    await qc.invalidateQueries({ queryKey: SPACES_QUERY_KEY });
  }, [qc]);
  return {
    data: query.data ?? EMPTY_SPACES,
    loading: !!userId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch,
  };
}

/** The viewer's seat in a Space ('owner' | 'member'), or null while unknown.
 *  An owner may change anything in the Space; `pending` lets a page wait instead of
 *  flashing its read-only form. */
export function useSpaceRole(spaceId: string | null): 'owner' | 'member' | null {
  return useSpaceRoleQuery(spaceId).data ?? null;
}

export function useSpaceRoleQuery(spaceId: string | null) {
  const userId = useCurrentUserId();
  return useQuery({
    queryKey: ['space-role', spaceId, userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('activity_space_members')
        .select('role')
        .eq('activity_space_id', spaceId!)
        .eq('user_id', userId!)
        .maybeSingle();
      if (error) throw error;
      return (data?.role as 'owner' | 'member' | undefined) ?? null;
    },
    enabled: !!spaceId && !!userId,
  });
}

/** How many Objects the Space still holds, archived ones included (a Space
 *  with Objects is not deleted: they would be left without one). */
export async function countSpaceObjects(spaceId: string): Promise<number> {
  const { count, error } = await supabase.from('objects').select('id', { count: 'exact', head: true }).eq('activity_space_id', spaceId);
  if (error) throw error;
  return count ?? 0;
}
