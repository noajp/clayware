'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import {
  spaceAiUsageSettingsOf,
  sumMonthSpend,
  type LogRetentionDays,
  type LogVerbosity,
  type SpaceAiUsageSettings,
} from '@/Function/settings/aiUsageModel';

const aiUsageKey = (spaceId: string | null) => ['space-ai-usage', spaceId] as const;

type UntypedRpc = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: Error | null }>;
};

export function useSpaceAiUsage(spaceId: string | null) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: aiUsageKey(spaceId),
    queryFn: async () => {
      const monthStart = new Date();
      monthStart.setUTCDate(1);
      monthStart.setUTCHours(0, 0, 0, 0);
      const [spaceRes, runsRes] = await Promise.all([
        (supabase.from('activity_spaces') as unknown as {
          select: (cols: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: Error | null }>;
            };
          };
        })
          .select('ai_monthly_budget_usd, heartbeat_monthly_budget_usd, log_verbosity, log_retention_days, log_summary_notify')
          .eq('id', spaceId!)
          .maybeSingle(),
        supabase
          .from('agent_runs')
          .select('cost_usd')
          .eq('activity_space_id', spaceId!)
          .gte('created_at', monthStart.toISOString())
          .limit(5000),
      ]);
      if (spaceRes.error) throw spaceRes.error;
      if (runsRes.error) throw runsRes.error;
      return {
        settings: spaceAiUsageSettingsOf(spaceRes.data),
        monthSpent: sumMonthSpend((runsRes.data ?? []) as { cost_usd: number | string | null }[]),
      };
    },
    enabled: !!spaceId,
    staleTime: 10_000,
  });
  return {
    settings: (query.data?.settings ?? null) as SpaceAiUsageSettings | null,
    monthSpent: query.data?.monthSpent ?? 0,
    loading: !!spaceId && query.isPending,
    error: (query.error as Error | null) ?? null,
    refetch: () => qc.invalidateQueries({ queryKey: aiUsageKey(spaceId) }),
  };
}

/** Updates `activity_spaces.ai_monthly_budget_usd` via owner-only `set_space_ai_budget` RPC (EVO-12). */
export async function saveSpaceAiBudget(spaceId: string, monthlyBudgetUsd: number): Promise<void> {
  const { error } = await (supabase as unknown as UntypedRpc).rpc('set_space_ai_budget', {
    p_space_id: spaceId,
    p_monthly_budget_usd: monthlyBudgetUsd,
  });
  if (error) throw error;
}

/** Updates log verbosity, retention, and run-end summary notify via existing `set_space_log_settings` RPC (EVO-12). */
export async function saveSpaceLogSettings(
  spaceId: string,
  next: { verbosity: LogVerbosity; retentionDays: LogRetentionDays; summaryNotify: boolean },
): Promise<void> {
  const { error } = await (supabase as unknown as UntypedRpc).rpc('set_space_log_settings', {
    p_space_id: spaceId,
    p_verbosity: next.verbosity,
    p_retention_days: next.retentionDays,
    p_summary_notify: next.summaryNotify,
  });
  if (error) throw error;
}
