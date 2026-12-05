'use client';

import { useEffect, useMemo, useState } from 'react';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { agentRunEvents, type StepEvent } from '@/Function/audit/auditModel';
import { fetchAgentRunTrace, type AgentRunTraceData } from '@/hooks/agentRunTraceData';

/**
 * Collapsible execution audit log disclosure (G8-permission-audit).
 *
 * Shared by AgentRunPanel (Element runs) and CopilotMessages (chat runs).
 * Lazily fetches agent_run_steps, agent_actions, and run_events timings/error
 * classes when expanded, and merges steps + approvals through `agentRunEvents`.
 */
export function RunAuditTimeline({
  runId,
  ownOnly = false,
}: {
  runId: string;
  /** True on chat surfaces so only the signed-in starter's own run is read. */
  ownOnly?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [trace, setTrace] = useState<AgentRunTraceData | null>(null);

  useEffect(() => {
    if (!open || !runId) return;
    let alive = true;
    void fetchAgentRunTrace(runId, { ownOnly })
      .then((data) => { if (alive) setTrace(data); })
      .catch(() => { if (alive) setTrace({ steps: [], actions: [], events: [] }); });
    return () => { alive = false; };
  }, [open, runId, ownOnly]);

  const loading = open && trace === null;

  const timeline: StepEvent[] = useMemo(() => {
    if (!trace) return [];
    return agentRunEvents(trace.steps, trace.actions);
  }, [trace]);

  const timingSummary = useMemo(() => {
    if (!trace) return [];
    return trace.events.filter(
      (e) => e.kind === 'tool_result' || e.kind === 'approval_stop' || e.kind === 'failure' || (e.kind === 'tool_call' && e.gate),
    );
  }, [trace]);

  if (!runId) return null;

  return (
    <div className="mt-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <DisclosureTriangle open={open} />
        <span>{t('Execution audit log')}</span>
      </button>
      {open && (
        <div className="mt-1.5 rounded-lg border border-border bg-muted/30 p-2.5 text-[11px]">
          {loading ? (
            <p className="text-muted-foreground">{t('Loading…')}</p>
          ) : timeline.length === 0 && timingSummary.length === 0 ? (
            <p className="text-muted-foreground">{t('No audit records for this run.')}</p>
          ) : (
            <div className="space-y-2">
              {timeline.length > 0 && (
                <ul className="space-y-1">
                  {timeline.map((ev, i) => (
                    <li key={`${ev.seq}-${ev.step_key}-${i}`} className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate text-foreground/90">
                        <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                          {ev.kind === 'approval' ? 'approval' : ev.step_key}
                        </span>
                        {ev.reason ? ev.reason.slice(0, 120) : '—'}
                      </span>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                        ev.result === 'failed' || ev.result === 'returned'
                          ? 'bg-[var(--status-danger)]/10 text-[var(--status-danger)]'
                          : ev.result === 'approved'
                            ? 'bg-[var(--accent-subtle)] text-[var(--accent-default)]'
                            : 'bg-muted text-muted-foreground'
                      }`}>
                        {ev.result}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {timingSummary.length > 0 && (
                <div className="border-t border-border/60 pt-1.5">
                  <ul className="space-y-0.5 text-[10px] text-muted-foreground">
                    {timingSummary.map((e, i) => (
                      <li key={`${e.at}-${e.kind}-${i}`} className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono text-foreground/80">{e.tool_name ?? e.kind}</span>
                        {e.gate && <span>gate: {e.gate}</span>}
                        {e.duration_ms !== null && <span>{e.duration_ms}ms</span>}
                        {e.error_class && (
                          <span className="text-[var(--status-danger)]">{e.error_class}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
