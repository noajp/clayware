'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isMissingTable, NOT_ALLOWED } from '@/hooks/useSustainments';
import { supabase, supabaseProjectUrl } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';

// What starts a published function's intakes, and what each has taken in
// (supabase/migrations/…_sustainment_intake_triggers.sql). The rows follow
// the definition: publishing writes them, a draft stops them, and the
// automations tick runs them as their owner. The screen only reads them
// and issues a webhook's token, through the same RPC the tool
// (issueSustainmentIntakeToken) calls; the token's hash is never readable.

export type TriggerKind = 'mail' | 'webhook' | 'schedule';
export type SeenOutcome = 'inserted' | 'skipped' | 'failed' | 'ignored';

export interface IntakeTriggerState {
  id: string;
  function_id: string;
  intake_key: string;
  kind: TriggerKind;
  owner_id: string | null;
  /** The owner's name, as their profile gives it. */
  owner_name: string | null;
  enabled: boolean;
  next_at: string | null;
  last_run_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
}

export interface IntakeSeen {
  trigger_id: string;
  /** `mail:<id>`, `webhook:<hash>`, or the fetched file's own ref. */
  ref: string;
  outcome: SeenOutcome;
  record_ids: string[];
  detail: string | null;
  created_at: string;
}

/** What a trigger handled most recently, newest first. */
const SEEN_LIMIT = 10;

const COLUMNS = 'id, function_id, intake_key, kind, owner_id, enabled, next_at, last_run_at, last_error, last_error_at';

/** One intake's trigger, and what that trigger handled lately (asked for
 *  by its own id, so a busy intake beside it never crowds it out). */
async function fetchTrigger(functionId: string, intakeKey: string, signal?: AbortSignal): Promise<{ trigger: IntakeTriggerState | null; seen: IntakeSeen[] }> {
  let q = supabase.from('sustainment_intake_triggers').select(COLUMNS).eq('function_id', functionId).eq('intake_key', intakeKey);
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q.maybeSingle();
  if (error) {
    if (isMissingTable(error)) return { trigger: null, seen: [] };
    throw error;
  }
  const row = data as Omit<IntakeTriggerState, 'owner_name'> | null;
  if (!row) return { trigger: null, seen: [] };
  const [seen, profile] = await Promise.all([
    supabase.from('sustainment_intake_seen').select('trigger_id, ref, outcome, record_ids, detail, created_at')
      .eq('trigger_id', row.id).order('created_at', { ascending: false }).limit(SEEN_LIMIT),
    row.owner_id ? supabase.from('profiles').select('display_name').eq('id', row.owner_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (seen.error && !isMissingTable(seen.error)) throw seen.error;
  return {
    trigger: { ...row, owner_name: (profile.data as { display_name: string | null } | null)?.display_name ?? null },
    seen: (seen.data ?? []) as IntakeSeen[],
  };
}

/** The address an intake's webhook is called at (the pair of
 *  _shared/sustainment/sustainmentTriggers.ts webhookUrl). */
export function webhookAddress(triggerId: string): string {
  return `${supabaseProjectUrl.replace(/\/+$/, '')}/functions/v1/automations?intake=${triggerId}`;
}

/** A published function's intake: its trigger and what it took in. */
export function useSustainmentIntakeTrigger(functionId: string | null, intakeKey: string, enabled = true) {
  const userId = useCurrentUserId();
  const on = Boolean(userId && functionId && intakeKey && enabled);
  const qc = useQueryClient();
  const key = ['sustainment-intake-trigger', userId, functionId, intakeKey] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchTrigger(functionId!, intakeKey, signal),
    enabled: on,
    staleTime: 15_000,
    // The tick runs every few minutes; what it took in shows without a reload.
    refetchInterval: on ? 60_000 : false,
  });

  const issue = useMutation({
    meta: { silent: true },
    mutationFn: async (): Promise<{ token: string; url: string }> => {
      if (!functionId) throw new Error('No function is open.');
      const { data, error } = await supabase.rpc('issue_sustainment_intake_token', { p_function_id: functionId, p_intake: intakeKey });
      if (error) {
        const e = error as { code?: string; message?: string };
        if (e.code === '42501') throw new Error('Only the person who made the function, or an owner of the Space, issues its webhook token.');
        if (/not started by a webhook/.test(e.message ?? '')) throw new Error('Publish the function with this intake started by a webhook first.');
        throw error;
      }
      const row = data as { trigger_id?: string; token?: string } | null;
      if (!row?.trigger_id || !row.token) throw new Error(NOT_ALLOWED);
      return { token: row.token, url: webhookAddress(row.trigger_id) };
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  return {
    trigger: on ? query.data?.trigger ?? null : null,
    seen: on ? query.data?.seen ?? [] : [],
    loading: on && query.isPending,
    error: on ? query.error : null,
    issueToken: issue.mutateAsync,
    issuing: issue.isPending,
  };
}
