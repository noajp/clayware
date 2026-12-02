'use client';

import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { planOf, type SpacePlan } from '@/Function/space/spacePlan';

// A Space's plan, and how many members it holds. The plan is read-only here:
// it moves only through the service.

export interface SpacePlanState {
  plan: SpacePlan | null;
  memberCount: number;
  loading: boolean;
}

const spacePlanKey = (spaceId: string | null) => ['space-plan', spaceId] as const;

export function useSpacePlan(spaceId: string | null): SpacePlanState {
  const query = useQuery({
    queryKey: spacePlanKey(spaceId),
    queryFn: async () => {
      const [space, members] = await Promise.all([
        supabase.from('activity_spaces').select('plan').eq('id', spaceId!).maybeSingle(),
        supabase.from('activity_space_members').select('user_id', { count: 'exact', head: true }).eq('activity_space_id', spaceId!),
      ]);
      if (space.error) throw space.error;
      return {
        plan: space.data ? planOf((space.data as { plan?: unknown }).plan) : null,
        memberCount: members.count ?? 0,
      };
    },
    enabled: !!spaceId,
    staleTime: 30_000,
  });
  return {
    plan: query.data?.plan ?? null,
    memberCount: query.data?.memberCount ?? 0,
    loading: !!spaceId && query.isPending,
  };
}
