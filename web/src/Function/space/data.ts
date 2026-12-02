'use client';

import { selectIn } from '@/hooks/chunkedIn';
import { fetchMySpaceIds, SPACE_IDS_QUERY_KEY } from '@/hooks/domainData';
import { translate } from '@/Function/i18n/I18nProvider';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { ActivitySpace, ActivitySpaceInsert, ActivitySpaceUpdate } from '@/types/database';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';


// Cross-Domain Guests of a Space, for Administration > Member (el_QLT-026).
// domain_members' own RLS (`user_id = auth.uid() OR user_is_domain_member`)
// has no branch for "this Domain is workspace-privacy and I'm a Space
// member" — unlike `domains` itself, which does. A plain client-side query
// would silently return nothing for any Domain the viewer hasn't personally
// joined, regardless of that Domain's privacy. This RPC (SECURITY DEFINER,
// see its migration) reimplements the boundary correctly instead: workspace
// Domains are visible Space-wide, private Domains stay gated on the caller
// actually being a member of that specific Domain.
export interface SpaceGuestRow {
  user_id: string;
  domain_id: string;
  domain_name: string;
  domain_role: string;
}

export async function fetchSpaceGuests(spaceId: string): Promise<SpaceGuestRow[]> {
  const { data, error } = await supabase.rpc('get_space_guest_domain_members', { p_space_id: spaceId });
  if (error) throw error;
  return (data ?? []) as SpaceGuestRow[];
}

// ============================================
// ActivitySpace CRUD + useActivitySpaces hook
// The top-level org container (company / enterprise) above Domain.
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
  const domainIds = await fetchSpaceDomainIds(id);
  // RLS lets only owners delete, and a refused delete matches no rows rather
  // than erroring; ask for the deleted ids so both failures are visible.
  const { data, error } = await supabase.from('activity_spaces').delete().eq('id', id).select('id');
  if (error) throw new Error(translate('The Space could not be deleted. Try again.'));
  if (!data?.length) throw new Error(translate('Only an owner of this Space can delete it.'));
  // Deleting a Space leaves its Domains without one (on delete set null), and
  // nothing shows a Domain any more: remove the ones the viewer owns. After
  // the Space, so a refused Space delete takes nothing with it. One that still
  // has Objects is refused by the database (domains_delete_guard) and stays.
  await Promise.allSettled(domainIds.map(async (domainId) => supabase.from('domains').delete().eq('id', domainId)));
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

/** The Domains of a Space the viewer can see. */
async function fetchSpaceDomainIds(spaceId: string): Promise<string[]> {
  const { data, error } = await supabase.from('domains').select('id').eq('activity_space_id', spaceId);
  if (error) throw error;
  return (data ?? []).map((d) => d.id as string);
}

/** How many Objects the Space still holds, archived ones included (a Space
 *  with Objects is not deleted: they would be left without one). */
export async function countSpaceObjects(spaceId: string): Promise<number> {
  const domainIds = await fetchSpaceDomainIds(spaceId);
  if (domainIds.length === 0) return 0;
  const rows = await selectIn(domainIds, (chunk) => supabase.from('objects').select('id').in('domain_id', chunk));
  return rows.length;
}
