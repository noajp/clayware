'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { strongestRoles } from '@/Function/strategy/initiativeAccess';

// The viewer's own memberships, once, through the query cache. Every
// membership table lets a user read their own rows, so these are the reads
// that tell the UI what the policies will say before it asks.

/** The Objects the viewer is a member of and may change (not those they only
 *  look on). */
export function useMyObjectMemberships(userId: string | null) {
  const query = useMyObjectRoles(userId);
  const data = useMemo(
    (): ReadonlySet<string> | undefined => query.data && new Set([...query.data].flatMap(([id, role]) => (role === 'viewer' ? [] : [id]))),
    [query.data],
  );
  return { ...query, data };
}

/** The viewer's role on each Object they are on: directly, or through the
 *  Portfolios it is in (a Portfolio's members are on its Objects). Where both
 *  apply, the stronger role. */
export function useMyObjectRoles(userId: string | null) {
  return useQuery({
    queryKey: ['my-object-roles', userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, string>> => {
      const [direct, inherited] = await Promise.all([
        supabase.from('object_members').select('object_id, role').eq('user_id', userId!),
        supabase.rpc('my_inherited_object_roles'),
      ]);
      if (direct.error) throw direct.error;
      return strongestRoles([
        ...(direct.data ?? []).map((r) => [r.object_id, r.role] as const),
        // Until the migration is there, the Objects' own roles still answer.
        ...(inherited.error ? [] : inherited.data ?? []).map((r) => [r.object_id, r.role] as const),
      ]);
    },
  });
}

/** The viewer's role in each Portfolio they reach through its members: their
 *  own and every Portfolio nested below one they are a member of. */
export function useMyStrategyRoles(userId: string | null) {
  return useQuery({
    queryKey: ['my-strategy-roles', userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, string>> => {
      const { data, error } = await supabase.rpc('my_strategy_roles');
      if (error) return new Map();
      return new Map((data ?? []).map((r) => [r.strategy_id, r.role]));
    },
  });
}

/** The viewer's role in each of their Spaces. */
export function useMySpaceRoles(userId: string | null) {
  return useQuery({
    queryKey: ['my-space-roles', userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, string>> => {
      const { data, error } = await supabase.from('activity_space_members').select('activity_space_id, role').eq('user_id', userId!);
      if (error) throw error;
      return new Map((data ?? []).map((r) => [r.activity_space_id, r.role]));
    },
  });
}
