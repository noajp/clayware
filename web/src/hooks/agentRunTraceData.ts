import { supabase } from '@/lib/supabase';
import type { AgentActionRow, AgentRunStepRow } from '@/Function/audit/auditModel';

export interface RunEventTiming {
  kind: string;
  tool_name: string | null;
  outcome: string | null;
  error_class: string | null;
  duration_ms: number | null;
  gate: string | null;
  at: string;
}

export interface AgentRunTraceData {
  steps: AgentRunStepRow[];
  actions: AgentActionRow[];
  events: RunEventTiming[];
}

/**
 * Loads one run's audit trace (steps + approvals + mechanical run_events
 * timings/error classes) for RunAuditTimeline (G8).
 *
 * When `ownOnly` is true (chat surface), verifies that `agent_runs.triggered_by`
 * matches the signed-in user before returning rows, because `run_events` RLS is
 * Space-scoped while a chat conversation belongs to its starter.
 */
export async function fetchAgentRunTrace(
  runId: string,
  opts: { ownOnly?: boolean } = {},
): Promise<AgentRunTraceData> {
  if (!runId) return { steps: [], actions: [], events: [] };

  if (opts.ownOnly) {
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth?.user?.id ?? null;
    if (!uid) return { steps: [], actions: [], events: [] };
    const { data: runRow } = await supabase
      .from('agent_runs')
      .select('id, triggered_by')
      .eq('id', runId)
      .maybeSingle();
    if (!runRow || (runRow as { triggered_by?: string | null }).triggered_by !== uid) {
      return { steps: [], actions: [], events: [] };
    }
  }

  const [stepsRes, actionsRes, eventsRes] = await Promise.all([
    supabase
      .from('agent_run_steps')
      .select('idx, type, title, detail, created_at')
      .eq('run_id', runId)
      .order('idx', { ascending: true })
      .limit(200),
    supabase
      .from('agent_actions')
      .select('status, summary, created_at, decision_source, policy_mode')
      .eq('run_id', runId)
      .order('created_at', { ascending: true })
      .limit(100),
    // run_events is added by migration 20270208100000 and may not be present in generated types yet.
    (supabase as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            in: (col: string, vals: string[]) => {
              order: (col: string, opts: { ascending: boolean }) => {
                limit: (n: number) => Promise<{ data: unknown[] | null }>;
              };
            };
          };
        };
      };
    })
      .from('run_events')
      .select('kind, tool_name, outcome, error_class, duration_ms, payload, at')
      .eq('run_id', runId)
      .in('kind', ['tool_call', 'tool_result', 'approval_stop', 'failure'])
      .order('at', { ascending: true })
      .limit(200),
  ]);

  const steps = ((stepsRes.data ?? []) as AgentRunStepRow[]).filter((s) => s.type !== 'draft');
  const actions = (actionsRes.data ?? []) as AgentActionRow[];
  const events: RunEventTiming[] = ((eventsRes.data ?? []) as unknown as {
    kind: string;
    tool_name: string | null;
    outcome: string | null;
    error_class: string | null;
    duration_ms: number | null;
    payload?: { gate?: unknown } | null;
    at: string;
  }[]).map((e) => ({
    kind: e.kind,
    tool_name: e.tool_name,
    outcome: e.outcome,
    error_class: e.error_class,
    duration_ms: e.duration_ms,
    gate: typeof e.payload?.gate === 'string' ? e.payload.gate : null,
    at: e.at,
  }));

  return { steps, actions, events };
}
