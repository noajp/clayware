'use client';

import { useState } from 'react';
import { Play } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { fetchElementStartStates, startElementRun } from '@/AIP/ai/agentData';
import { ConnectRequestCard } from '@/AIP/connectors/ConnectRequestCard';
import { openDraftForName } from '@/AIP/connectors/draftModel';
import type { ConnectorNeed } from '@/AIP/harness/installFlow';
import type { AgentRunStatus, IntegrationDraft, IntegrationDraftStatus } from '@/types/database';

/** Runs that mean an Element is already spoken for: it cannot be started. */
const START_BLOCKING_RUN_STATUSES: readonly AgentRunStatus[] = [
  'queued', 'running', 'awaiting_input', 'awaiting_approval', 'paused', 'awaiting_review',
];

/**
 * Pure. Filters proposed Element ids down to those that can start right now:
 * excludes already-started ids, connector-blocked ids, done/cancelled/missing
 * Elements, and Elements that already have an open run (CUX-08).
 */
export function filterStartableElementIds(args: {
  elementIds: readonly string[];
  elementStatus: ReadonlyMap<string, string | null>;
  runStatuses: Readonly<Record<string, AgentRunStatus | undefined>>;
  startedIds?: ReadonlySet<string>;
  blockedIds?: ReadonlySet<string>;
}): { startable: string[]; skipped: string[] } {
  const startable: string[] = [];
  const skipped: string[] = [];
  for (const id of args.elementIds) {
    if (args.startedIds?.has(id) || args.blockedIds?.has(id)) continue;
    const status = args.elementStatus.get(id);
    const runStatus = args.runStatuses[id];
    if (
      status === undefined ||
      status === 'done' ||
      status === 'cancelled' ||
      (runStatus && START_BLOCKING_RUN_STATUSES.includes(runStatus))
    ) {
      skipped.push(id);
      continue;
    }
    startable.push(id);
  }
  return { startable, skipped };
}

function DraftStateNote({ name, status }: { name: string; status: IntegrationDraftStatus }) {
  const { t } = useI18n();
  const line = status === 'drafting' ? t('The AI is drafting the {name} connection.', { name })
    : status === 'testing' ? t('The AI is testing the drafted {name} connection.', { name })
    : status === 'awaiting_review' ? t('The drafted {name} connection is waiting for review.', { name })
    : status === 'awaiting_input' ? t('The {name} draft is waiting for an answer.', { name })
    : null;
  if (!line) return null;
  return <p className="mt-0.5 text-[12px] text-muted-foreground">{line}</p>;
}

/**
 * Shared run-start proposal card (CUX-08): used by both Portfolio conversation
 * (`PortfolioConversation.tsx`) and Copilot chat (`CopilotMessages.tsx`).
 * Revalidates status & open runs at press time; when `elementStatus` /
 * `runStatuses` are omitted (chat surface), fetches live states on press.
 */
export function StartRunsCard({
  proposal,
  elementStatus,
  runStatuses,
  spaceId,
  missingByElement,
  drafts = [],
  triggeredFrom = 'board',
  onStarted,
}: {
  proposal: { elementIds: string[]; titles: string[] };
  elementStatus?: Map<string, string | null>;
  runStatuses?: Record<string, AgentRunStatus>;
  spaceId: string | null;
  missingByElement?: Map<string, ConnectorNeed[]>;
  drafts?: readonly IntegrationDraft[];
  triggeredFrom?: 'board' | 'chat';
  /** Called with the Element ids that started successfully (so chat can show ChatRunCards). */
  onStarted?: (ids: string[]) => void;
}) {
  const { t } = useI18n();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startedIds, setStartedIds] = useState<ReadonlySet<string>>(new Set());

  const blocked = proposal.elementIds.filter((id) => !startedIds.has(id) && (missingByElement?.get(id)?.length ?? 0) > 0);
  const blockedSet = new Set(blocked);
  const blockedNeeds = [...new Map(blocked.flatMap((id) => missingByElement?.get(id) ?? []).map((n) => [n.name, n] as const)).values()];
  const blockedDrafts = blockedNeeds.flatMap((n) => {
    const draft = openDraftForName(drafts, n.name);
    return draft ? [{ name: n.name, status: draft.status }] : [];
  });
  const blockedTitles = proposal.elementIds
    .map((id, i) => (blockedSet.has(id) ? proposal.titles[i] : null))
    .filter((x): x is string => !!x);
  const startable = proposal.elementIds.filter((id) => !startedIds.has(id) && !blockedSet.has(id));

  const press = async () => {
    setStarting(true);
    let started = 0;
    let failed = 0;
    const nowStarted = new Set(startedIds);
    const newlyStarted: string[] = [];
    const live = elementStatus && runStatuses
      ? { elementStatus, runStatuses }
      : await fetchElementStartStates(startable).catch(() => ({
        elementStatus: new Map<string, string | null>(),
        runStatuses: {} as Record<string, AgentRunStatus>,
      }));
    const { startable: allowed, skipped } = filterStartableElementIds({
      elementIds: proposal.elementIds,
      elementStatus: live.elementStatus,
      runStatuses: live.runStatuses,
      startedIds: nowStarted,
      blockedIds: blockedSet,
    });
    failed += skipped.length;
    for (const id of allowed) {
      if (await startElementRun(id, triggeredFrom) === 'failed') failed += 1;
      else {
        started += 1;
        nowStarted.add(id);
        newlyStarted.push(id);
      }
    }
    setStartedIds(nowStarted);
    if (newlyStarted.length) onStarted?.(newlyStarted);
    setOutcome([
      started ? t('Started {n} AI runs.', { n: started }) : '',
      failed ? t('{n} could not start', { n: failed }) : '',
      blocked.length ? t('{n} waiting on a connection', { n: blocked.length }) : '',
    ].filter(Boolean).join(' '));
    setStarting(false);
  };

  return (
    <div className="space-y-2">
      <div className="ai-surface flex flex-wrap items-center gap-3 px-3.5 py-2.5">
        <Play size={16} className="shrink-0 text-[var(--accent-default)]" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-foreground">{t('Start {n} ready actions with AI', { n: proposal.elementIds.length })}</p>
          {proposal.titles.filter(Boolean).length > 0 && (
            <p className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground">{proposal.titles.filter(Boolean).join(', ')}</p>
          )}
          {blocked.length > 0 && (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {t('Waiting on a connection: {names}', { names: blockedNeeds.map((n) => n.name).join(', ') })}
            </p>
          )}
          {blockedDrafts.map((d) => (
            <DraftStateNote key={d.name} name={d.name} status={d.status} />
          ))}
          {outcome && <p className="mt-0.5 text-[12px] text-muted-foreground">{outcome}</p>}
        </div>
        {startable.length > 0 && (
          <Button size="sm" variant="primary" disabled={starting} onClick={() => void press()}>{t('Start')}</Button>
        )}
      </div>
      {blocked.length > 0 && (
        <ConnectRequestCard spaceId={spaceId} needs={blockedNeeds}
          waitingFor={blockedTitles.length ? blockedTitles.join(', ') : null} />
      )}
    </div>
  );
}
