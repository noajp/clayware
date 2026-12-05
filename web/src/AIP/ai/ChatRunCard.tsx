'use client';

import { useMemo, useState } from 'react';
import { ExternalLink } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { openInApp } from '@/Function/shared/appNavigation';
import { traceFromRunSteps } from '@/Function/shared/workTrace';
import { TraceCompletion, TraceHeadline, TraceStepList } from '@/Function/shared/workTraceView';
import { ApprovalDecisionCard } from '@/Function/shared/ApprovalDecisionCard';
import { useAgentRun, useRunOpenQuestionTickets } from '@/AIP/ai/agentData';
import { useIsSpaceOwner } from '@/AIP/connectors/data';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { QuestionTicketCard } from './QuestionTicketCard';

const MAX_VISIBLE_CARDS = 3;

export interface ChatRunCardItem {
  elementId: string;
  title?: string | null;
}

/**
 * Live progress card for one delegated Element run inside Copilot chat (CUX-08).
 * Uses `useAgentRun` (which stops polling once the run reaches a terminal status),
 * renders `TraceHeadline`, the last 3 steps, completion/verdict, inline approval
 * or question cards when waiting, and a link to open the Element.
 */
function ChatRunCard({ elementId, title }: ChatRunCardItem) {
  const { t } = useI18n();
  const agent = useAgentRun(elementId);
  const spaceId = useActiveSpaceId();
  const isOwner = useIsSpaceOwner(spaceId) === true;
  const run = agent.run;
  const openQuestionIds = useRunOpenQuestionTickets(run?.id ?? null, run?.status ?? null);

  const trace = useMemo(
    () => traceFromRunSteps(
      run ? { ...run, pendingSummary: agent.pending?.summary ?? null } : null,
      agent.steps,
    ),
    [run, agent.steps, agent.pending],
  );

  return (
    <div className="rounded-lg border border-border/60 bg-card px-3.5 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-medium text-foreground">
          {title || t('Element')}
        </span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => openInApp('element', { elementId })}
          className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
        >
          <span>{t('Open Element')}</span>
          <ExternalLink size={12} />
        </Button>
      </div>
      {run && (
        <div className="space-y-1.5">
          <TraceHeadline trace={trace} />
          {trace.steps.length > 0 && (
            <div className="px-0.5">
              <TraceStepList steps={trace.steps} foldAfter={3} fromEnd />
            </div>
          )}
          <TraceCompletion trace={trace} />
          {agent.pending && (
            <ApprovalDecisionCard
              action={agent.pending}
              surface="chat"
              canDecide={agent.isMine}
              deciding={agent.deciding}
              canRemember={isOwner}
              onDecide={async (approve, opts) => { await agent.decide(approve, opts.note, opts.remember); }}
            />
          )}
          {openQuestionIds.map((ticketId) => (
            <QuestionTicketCard key={ticketId} ticketId={ticketId} variant="inline" />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Renders delegated run cards in chat, collapsing beyond 3 cards (CUX-08).
 */
export function ChatRunCards({ items }: { items: readonly ChatRunCardItem[] }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const unique = useMemo(() => {
    const seen = new Set<string>();
    const out: ChatRunCardItem[] = [];
    for (const item of items) {
      if (!item.elementId || seen.has(item.elementId)) continue;
      seen.add(item.elementId);
      out.push(item);
    }
    return out;
  }, [items]);
  if (!unique.length) return null;
  const visible = showAll ? unique : unique.slice(0, MAX_VISIBLE_CARDS);
  return (
    <div className="space-y-2">
      {visible.map((item) => (
        <ChatRunCard key={item.elementId} elementId={item.elementId} title={item.title} />
      ))}
      {unique.length > MAX_VISIBLE_CARDS && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="text-[12px] text-muted-foreground hover:text-foreground"
        >
          {showAll ? t('Show fewer') : t('Show all {count}', { count: unique.length })}
        </button>
      )}
    </div>
  );
}
