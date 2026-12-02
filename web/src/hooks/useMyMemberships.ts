'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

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

export function useMyObjectRoles(userId: string | null) {
  return useQuery({
    queryKey: ['my-object-roles', userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, string>> => {
      const { data, error } = await supabase.from('object_members').select('object_id, role').eq('user_id', userId!);
      if (error) throw error;
      return new Map((data ?? []).map((r) => [r.object_id as string, r.role as string]));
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

/** The viewer's own Workers, whom an Object may name as its lead. */
export function useMyWorkerIds(userId: string | null) {
  return useQuery({
    queryKey: ['my-worker-ids', userId],
    enabled: !!userId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<ReadonlySet<string>> => {
      const { data, error } = await supabase.from('workers').select('id').eq('user_id', userId!);
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.id));
    },
  });
}

/** For an Object still in a Domain: the viewer's role in it. */
export function useMyDomainRoles(userId: string | null) {
  return useQuery({
    queryKey: ['my-domain-roles', userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async (): Promise<ReadonlyMap<string, string>> => {
      const { data, error } = await supabase.from('domain_members').select('domain_id, role').eq('user_id', userId!);
      if (error) throw error;
      return new Map((data ?? []).map((r) => [r.domain_id as string, r.role as string]));
    },
  });
}
