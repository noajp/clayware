'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { selectIn } from '@/hooks/chunkedIn';
import { supabase } from '@/lib/supabase';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { inboxRequests, type ClayAsk, type ClayRequest, type ClayRunRow, type ClayStepRow } from '@/AIP/ai/clayRequestModel';

// What the person asked Clay lately, for the Inbox (clayRequestModel.ts):
// their own runs in this Space from the last two weeks, each run's steps,
// and the approvals and questions those runs still wait on. Re-read every
// 10s while one of them is working or waiting.

const WINDOW_DAYS = 14;
const MAX_RUNS = 25;
const RUN_COLUMNS = 'id, mode, status, prompt, summary, error, element_id, ai_session_id, created_at';

async function fetchClayRequests(userId: string, spaceId: string | null): Promise<ClayRequest[]> {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();
  let runQuery = supabase.from('agent_runs').select(RUN_COLUMNS)
    .eq('triggered_by', userId)
    .neq('mode', 'heartbeat')
    // A chat run whose conversation was deleted (its link set to null when
    // the conversation went) is gone with it: the Inbox does not bring it back.
    .or('mode.neq.copilot,ai_session_id.not.is.null')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(MAX_RUNS);
  if (spaceId) runQuery = runQuery.eq('activity_space_id', spaceId);
  const { data: runs, error } = await runQuery;
  if (error) throw error;
  const runRows = (runs ?? []) as ClayRunRow[];
  const runIds = runRows.map((r) => r.id);
  const [steps, actions, tickets] = await Promise.all([
    selectIn<ClayStepRow>(runIds, (chunk) => supabase.from('agent_run_steps')
      .select('run_id, idx, type, title, detail, created_at')
      .in('run_id', chunk)
      .in('type', ['message', 'reply', 'result', 'action', 'write', 'error', 'pull_request'])),
    selectIn<{ id: string; run_id: string; summary: string; created_at: string }>(runIds, (chunk) => supabase.from('agent_actions')
      .select('id, run_id, summary, created_at')
      .in('run_id', chunk)
      .eq('status', 'pending')),
    selectIn<{ id: string; run_id: string; question: string; created_at: string }>(runIds, (chunk) => supabase.from('question_tickets')
      .select('id, run_id, question, created_at')
      .in('run_id', chunk)
      .eq('status', 'open')),
  ]);
  const asks: ClayAsk[] = [
    ...actions.map((a) => ({ kind: 'approval' as const, id: a.id, run_id: a.run_id, text: a.summary, created_at: a.created_at })),
    ...tickets.map((q) => ({ kind: 'question' as const, id: q.id, run_id: q.run_id, text: q.question, created_at: q.created_at })),
  ];
  return inboxRequests(runRows, steps, asks);
}

const EMPTY: ClayRequest[] = [];

/** The person's requests to Clay for the Inbox, waiting ones first. */
export function useClayRequests(userId: string | null) {
  const spaceId = useActiveSpaceId();
  const queryClient = useQueryClient();
  const key = ['clay-requests', userId, spaceId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchClayRequests(userId as string, spaceId ?? null),
    enabled: Boolean(userId),
    staleTime: 10_000,
    refetchInterval: (q) => ((q.state.data as ClayRequest[] | undefined) ?? []).some((r) => r.state === 'working' || r.state === 'waiting') ? 10_000 : 60_000,
  });
  const refresh = useCallback(() => { void queryClient.invalidateQueries({ queryKey: ['clay-requests'] }); }, [queryClient]);
  return { requests: query.data ?? EMPTY, loading: query.isPending && Boolean(userId), refresh };
}
