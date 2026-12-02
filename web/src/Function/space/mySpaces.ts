'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';

// The Spaces the signed-in person belongs to. An Object of any other Space
// that they can see is one they were invited to: it shows in every Space of
// theirs. An invitation to an Object also lets them read the Portfolios that
// hold it and its Space's settings (types, label colours), and nothing else of
// that Space.

export const SPACE_IDS_QUERY_KEY = ['my-space-ids'] as const;

const spaceIdsQuery = (userId: string) => ({
  queryKey: [...SPACE_IDS_QUERY_KEY, userId],
  queryFn: async (): Promise<string[]> => {
    const { data, error } = await supabase
      .from('activity_space_members')
      .select('activity_space_id')
      .eq('user_id', userId);
    if (error) throw error;
    return (data ?? []).map((r) => r.activity_space_id as string);
  },
  staleTime: 30_000,
});

export function fetchMySpaceIds(userId: string): Promise<string[]> {
  return getQueryClient().fetchQuery(spaceIdsQuery(userId));
}

/** The viewer's Spaces; null until they are known. */
export function useMySpaceIds(): ReadonlySet<string> | null {
  const userId = useCurrentUserId();
  const query = useQuery({ ...spaceIdsQuery(userId ?? ''), enabled: !!userId });
  return useMemo(() => (query.data ? new Set(query.data) : null), [query.data]);
}
