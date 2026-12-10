'use client';

import { useMemo, type ReactNode } from 'react';
import { NavStrategyIcon } from '@/Frame/sidebar/NavIcons';
import { SECTION_CELL, SECTION_NAME } from '@/Function/shared/ConceptSection';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { completionOf } from '@/Function/shared/completion';
import { useWorkers } from '@/hooks/teamData';
import type { Worker } from '@/types/database';

/** Workers by the person they are, to draw who owns or added a thing. */
export function useWorkersByUser(): Map<string, Worker> {
  const { data: workers } = useWorkers();
  return useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.user_id as string, w])), [workers]);
}

/** One Portfolio in a list on a Vision's or a Portfolio's page: its icon and
 *  name, who owns it and how far its Objects' Elements are done. Its columns
 *  are the Objects list's (SECTION_CELL): the owner under the lead, progress
 *  under progress. A trailing control (removing it) sits just past the row's
 *  end, so it never pushes the columns out of line. */
export function PortfolioRow({ portfolio, objects, owner, shows, onOpen, actions }: {
  portfolio: { id: string; name: string; icon: string | null; color: string | null; objectIds: string[] };
  /** Every Object visible, with its Elements, to figure progress from. */
  objects: readonly { id: string; elements?: readonly { status?: string | null }[] }[];
  owner?: Worker;
  shows: (column: string) => boolean;
  onOpen: () => void;
  actions?: ReactNode;
}) {
  const ids = new Set(portfolio.objectIds);
  const pct = completionOf(objects.filter((o) => ids.has(o.id)).flatMap((o) => o.elements ?? [])).pct;
  return (
    <div onClick={onOpen}
      className="group @container relative flex min-h-[2.375rem] cursor-pointer items-center gap-2 rounded-md px-2 py-1 transition-colors hover:bg-muted/40 has-[:focus-visible]:bg-muted/40">
      <span className="flex w-4 shrink-0 items-center justify-center text-muted-foreground">
        <ItemIcon icon={portfolio.icon} color={portfolio.color} size={16} fallback={<NavStrategyIcon size={16} />} />
      </span>
      <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(); }} className={`${SECTION_NAME} outline-none`}>{portfolio.name}</button>
      {shows('owner') && (
        <span className={`${SECTION_CELL.person} flex items-center gap-1.5 px-2 text-[13px] leading-5 text-foreground`}>
          {owner && <><WorkerAvatar worker={owner} size={16} /><span className="min-w-0 truncate">{owner.name}</span></>}
        </span>
      )}
      {shows('progress') && (
        <span className={`${SECTION_CELL.progress} flex items-center gap-1.5`}>
          <ProgressBelt value={pct} className="flex-1" />
          <span className="w-7 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{pct}%</span>
        </span>
      )}
      {actions && <div className="absolute left-full top-1/2 -translate-y-1/2 pl-0.5" onClick={(e) => e.stopPropagation()}>{actions}</div>}
    </div>
  );
}
