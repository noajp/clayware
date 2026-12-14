'use client';

import { useMemo } from 'react';
import { RailRow } from '@/Function/shared/RailRow';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { RecordFieldRows } from '@/Function/property/RecordFieldRows';
import { Contrast, Gauge, History, User as UserIcon } from '@/ui/icons';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { completionOf } from '@/Function/shared/completion';
import { formatRelative } from '@/Function/shared/dateUtils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { usePortfolios, useWorkers, updatePortfolio } from '@/hooks/useSupabase';
import { useWorkStatuses } from '@/hooks/workStatuses';
import { statusOf } from '@/Function/shared/workStatus';
import { WorkStatusPicker } from '@/Function/shared/WorkStatusPicker';
import { useStatusName } from '@/Function/shared/StatusLook';
import type { WidgetHost } from '../types';

// =============================================================
// Properties — a Portfolio's facts, as the island beside its Overview: who
// stage it stands in, who owns it, how far its work has come, and when it
// last changed. What its AI
// work does and the harness it follows are set on the Automation page.
// =============================================================

export function PortfolioPropertiesWidget({ host }: { host: WidgetHost }) {
  const { t } = useI18n();
  const { data: portfolios, refetch } = usePortfolios();
  const { data: workers } = useWorkers();
  const portfolio = portfolios.find((s) => s.id === host.subject.id) ?? null;

  const progress = useMemo(() => completionOf(host.elements), [host.elements]);
  const { rows: statusRows } = useWorkStatuses(portfolio?.activity_space_id);
  const nameOf = useStatusName();

  if (!portfolio) return null;
  const childCount = portfolios.filter((s) => s.parentIds.includes(portfolio.id)).length;
  const owner = workers.find((w) => w.user_id && w.user_id === portfolio.created_by) ?? null;

  // The stage it stands in, and the Space's own status within it.
  const status = statusOf('work', statusRows, portfolio.work_stage, portfolio.work_status_id);
  const statusRow = <RailRow name={t('Status')} icon={<Contrast size={14} />} label={nameOf(status)} />;

  return (
    <div className="py-1">
      {host.readOnly ? statusRow : (
        <WorkStatusPicker scope="work" rows={statusRows} stage={portfolio.work_stage} statusId={portfolio.work_status_id} progress={progress.pct}
          onChange={(next) => {
            void updatePortfolio(portfolio.id, { work_stage: next.stage, work_status_id: next.statusId })
              .then(() => refetch())
              .catch((e) => console.error('Failed to save the Portfolio status', e));
          }}>
          <button type="button" className="w-full text-left">{statusRow}</button>
        </WorkStatusPicker>
      )}
      <RailRow name={t('Lead')} placeholder={!owner}
        icon={<UserIcon size={14} />}
        label={owner?.name ?? t('Unknown')} />
      <RailRow name={t('Progress')} icon={<Gauge size={14} />} label={
        <span className="flex w-full items-center gap-2">
          <ProgressBelt value={progress.pct} className="flex-1" />
          <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{progress.pct}%</span>
        </span>
      } />
      {/* What a Portfolio holds: its Objects and the Portfolios under it.
          Elements belong to the Objects, not to the Portfolio. */}
      <RailRow name={t('Objects')} icon={<ObjectIcon size={14} />}
        label={<span className="tabular-nums">{portfolio.objectIds.length}</span>} />
      <RailRow name={t('Portfolios')} icon={<NavPortfolioIcon size={14} />}
        label={<span className="tabular-nums">{childCount}</span>} />
      <RailRow name={t('Updated')} icon={<History size={14} />} label={formatRelative(portfolio.updated_at)} />
      {/* The Space's own fields for Portfolios. */}
      <RecordFieldRows kind="portfolio" recordId={portfolio.id} spaceId={portfolio.activity_space_id} readOnly={host.readOnly} />
    </div>
  );
}
