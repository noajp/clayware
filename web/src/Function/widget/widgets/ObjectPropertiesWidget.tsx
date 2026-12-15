'use client';
import { Button } from '@/ui/button';

import { useCallback, useMemo } from 'react';
import { Calendar, Contrast, Gauge, Plus, User as UserIcon } from '@/ui/icons';
import { linkObjectToPortfolio, unlinkObjectFromPortfolio } from '@/hooks/portfolioData';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';
import {
  updateObject,
  usePortfolios,
  useWorkerById,
  useAssignableWorkers,
} from '@/hooks/useSupabase';
import type { PortfolioWithObjects, Worker } from '@/types/database';
import { ElementTypeIcon } from '@/Frame/icons';
import { RecordFieldRows } from '@/Function/property/RecordFieldRows';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { RailRow } from '@/Function/shared/RailRow';
import { ElementIcon } from '@/Function/shared/conceptIcons';
import { useWorkStatuses } from '@/hooks/workStatuses';
import { statusOf } from '@/Function/shared/workStatus';
import { WorkStatusPicker } from '@/Function/shared/WorkStatusPicker';
import { useStatusName } from '@/Function/shared/StatusLook';
import { ProgressBelt } from '@/Function/shared/ProgressBelt';
import { outlook, withStates } from '@/Function/shared/pace';
import { ReachHint, WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { workerTriggerLabel } from '@/Function/shared/workerReach';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  MenuCheck,
} from '@/ui/dropdown-menu';
import { Popover, PopoverTrigger, PopoverContent } from '@/ui/popover';
import { Calendar as DateCalendar } from '@/ui/calendar';
import { getCachedWeekStartsOn, usePreference } from '@/Function/settings/preferencesStore';
import type { WidgetHost } from '../types';
import { completionOf, isOpenStatus } from '@/Function/shared/completion';
import { useSpaceTypes } from '@/hooks/useSpaceTypes';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { parseDateOnly, toDateOnlyString, isOverdue } from '@/Function/shared/dateUtils';
import { useModelKeyCheck } from '@/Function/team/useModelKeyCheck';
import { ModelKeyRow } from '@/Function/team/ModelKeyRow';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// =============================================================
// Properties — the Object's typed metadata, as a rail island.
//
// This was the Overview's hand-placed RailCard. Nothing about how it looks
// changed when it became a widget: the frame it used to draw for itself is
// the frame every widget now wears. What it gained is the ability to be
// moved, removed, and re-added — and the ability to appear on a surface that
// did not hard-code it.
//
// It fetches its own Workers / Portfolios. The host
// hands it the Object and the Object's Elements; everything else is this
// widget's business, which is what stops the host contract from growing a
// field per widget.
// =============================================================

export function ObjectPropertiesWidget({ host }: { host: WidgetHost }) {
  const { t } = useI18n();
  const object = host.object;
  const elements = host.elements;

  const stats = useMemo(() => {
    const { done, total, pct } = completionOf(elements);
    const inProgress = elements.filter((e) => e.status === 'in_progress').length;
    const overdue = elements.filter((e) => isOpenStatus(e.status) && isOverdue(e.due_date)).length;
    return { total, done, inProgress, overdue, progress: pct };
  }, [elements]);

  const { data: allPortfolios } = usePortfolios();
  // Those who work in the Object, whom it can name as its lead.
  const { data: allWorkers } = useAssignableWorkers({ spaceId: object?.activity_space_id, objectId: object?.id }, !!object);

  // Plain derivations — small arrays over data the hooks already cache, and
  // the React Compiler memoises them. A hand-written useMemo here only gave
  // the compiler a dependency list to disagree with.
  const owningPortfolios = object
    ? allPortfolios.filter((s) => s.objectIds.includes(object.id))
    : [];

  // The Type picker offers the Space's Object types.
  const { objectTypes } = useSpaceTypes(object?.activity_space_id);
  // The statuses the Object's Space defines; the Object stands in one of them.
  const { rows: statusRows } = useWorkStatuses(object?.activity_space_id);
  const nameOf = useStatusName();
  const status = statusOf('work', statusRows, object?.work_stage, object?.work_status_id);

  // Resolved by id: a lead from outside the picker's list still shows by name.
  const leadWorker: Worker | null = useWorkerById(object?.lead_id ?? null, allWorkers);

  const objectId = object?.id;
  const onRefresh = host.onRefresh;

  // Inline field saver for the interactive rows (Type / Start date / Due date
  // / Lead). Each picker fires the same shape so the call sites stay one-line.
  const handleFieldSave = useCallback(async (updates: {
    type?: string | null;
    start_date?: string | null;
    due_date?: string | null;
    lead_id?: string | null;
    work_stage?: string;
    work_status_id?: string | null;
  }) => {
    if (!objectId) return;
    try {
      await updateObject(objectId, updates);
      onRefresh?.();
    } catch (err) {
      console.error('Failed to save Object field', updates, err);
    }
  }, [objectId, onRefresh]);

  if (!object) return null;

  return (
    <>
      {/* Portfolio — which Portfolio(s) this Object is grouped under (it can
          belong to more than one): each opens, or lets the Object go; "+"
          picks them. A gap, not a line, separates it from the Object's own
          fields below. */}
      <PortfolioMembershipRow objectId={object.id} spaceId={object.activity_space_id ?? null} holding={owningPortfolios}
        candidates={allPortfolios} onOpen={(id) => { host.onNavigate?.({ portfolioId: id }); host.onViewChange?.('portfolio'); }}
        onChanged={() => onRefresh?.()} />
      <div aria-hidden className="h-2" />

      {/* The stage it stands in, and the Space's own status within it. */}
      <WorkStatusPicker scope="work" rows={statusRows} stage={object.work_stage} statusId={object.work_status_id} progress={stats.progress}
        onChange={(next) => handleFieldSave({ work_stage: next.stage, work_status_id: next.statusId })}>
        <button type="button" className="w-full text-left">
          <RailRow name={t('Status')} icon={<Contrast size={14} />} label={nameOf(status)} />
        </button>
      </WorkStatusPicker>

      <TypePickerRow
        currentType={object.type}
        options={objectTypes}
        onChange={(type) => handleFieldSave({ type })}
      />

      {/* Start and Due are separate single pickers, not a range: each end can
          be set or cleared independently, and teams often know one and not
          the other. */}
      <SingleDatePickerRow
        name={t('Start date')}
        unsetLabel={t('Set start date')}
        value={object.start_date}
        onChange={(start_date) => handleFieldSave({ start_date })}
      />
      <SingleDatePickerRow
        name={t('Due date')}
        unsetLabel={t('Set due date')}
        value={object.due_date}
        onChange={(due_date) => handleFieldSave({ due_date })}
      />

      <LeadPickerRow
        lead={leadWorker}
        workers={allWorkers}
        onChange={(lead_id) => handleFieldSave({ lead_id })}
      />

      <RailRow
        icon={<Gauge size={14} />}
        name={t('Progress')}
        label={
          <span className="flex items-center gap-2 w-full">
            <ProgressBelt value={stats.progress} outlook={withStates(outlook(stats.progress, object.start_date, object.due_date, toDateOnlyString(new Date())), elements, toDateOnlyString(new Date()))} className="flex-1" />
            <span className="text-[12px] tabular-nums text-muted-foreground shrink-0">
              {stats.progress}%
            </span>
          </span>
        }
      />

      <RailRow
        icon={<ElementIcon size={14} />}
        name={t('Elements')}
        label={
          <span className="tabular-nums">
            {t('{done}/{total} done', { done: stats.done, total: stats.total })}
            {stats.inProgress > 0 && (
              <span className="ml-1.5 text-muted-foreground">· {t('{n} in progress', { n: stats.inProgress })}</span>
            )}
            {stats.overdue > 0 && (
              <span className="ml-1.5 text-[var(--status-danger)]">· {t('{n} overdue', { n: stats.overdue })}</span>
            )}
          </span>
        }
      />
      {/* The Space's own fields for Objects. */}
      <RecordFieldRows kind="object" recordId={object.id} spaceId={object.activity_space_id} readOnly={host.readOnly} />
    </>
  );
}

// ============================================
// Interactive Properties rows for an Object
// ============================================
// Each wraps a RailRow in a picker (DropdownMenu / Popover) so the user can
// edit the underlying Object field inline. Object-specific by design —
// ElementDetailView has its own equivalents over Element fields.

function TypePickerRow({
  currentType,
  options,
  onChange,
}: {
  currentType: string | null;
  options: string[];
  onChange: (type: string | null) => void;
}) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="w-full text-left">
          <RailRow
            icon={<ElementTypeIcon size={14} />}
            name={t('Type')}
            label={currentType ?? t('Set type')}
            placeholder={!currentType}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.length === 0 && (
          <div className="px-2 py-1.5 text-[12px] text-muted-foreground italic">
            {t('No types defined yet.')}
          </div>
        )}
        {options.map((option) => (
          <DropdownMenuItem key={option} onClick={() => onChange(option)}>
            <ElementTypeIcon size={12} />
            <span className="flex-1 truncate">{option}</span>
            {currentType === option && <MenuCheck />}
          </DropdownMenuItem>
        ))}
        {currentType && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(null)}>
              <MenuIcon name="clear" />
              {t('Clear')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SingleDatePickerRow({
  name,
  unsetLabel,
  value,
  onChange,
}: {
  name: string;
  unsetLabel: string;
  value: string | null;
  onChange: (next: string | null) => void;
}) {
  const { t, locale } = useI18n();
  const display = value
    ? (parseDateOnly(value) ?? new Date(value)).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
    : unsetLabel;
  const weekStartsOn = usePreference(getCachedWeekStartsOn);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="w-full text-left">
          <RailRow
            icon={<Calendar size={14} />}
            name={name}
            label={display}
            placeholder={!value}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <DateCalendar
          mode="single"
          numberOfMonths={1}
          captionLayout="dropdown"
          startMonth={new Date(2020, 0)}
          endMonth={new Date(2035, 11)}
          defaultMonth={parseDateOnly(value) ?? new Date()}
          selected={parseDateOnly(value)}
          onSelect={(d?: Date) => onChange(d ? toDateOnlyString(d) : null)}
          weekStartsOn={weekStartsOn}
        />
        <div className="flex items-center justify-between border-t border-border px-3 py-2">
          <Button
            type="button"
            size="xs"
            onClick={() => onChange(null)}
          >
            {t('Clear')}
          </Button>
          <Button
            type="button"
            size="xs"
            onClick={() => onChange(toDateOnlyString(new Date()))}
          >
            {t('Today')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function LeadPickerRow({
  lead,
  workers,
  onChange,
}: {
  lead: Worker | null;
  workers: Worker[];
  onChange: (leadId: string | null) => void;
}) {
  const { t } = useI18n();
  const keyMissing = useModelKeyCheck();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={workerTriggerLabel('Lead', lead)}
          className="w-full text-left"
        >
          <RailRow
            icon={<UserIcon size={14} />}
            name="Lead"
            label={lead?.name ?? t('Assign lead')}
            placeholder={!lead}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {workers.length === 0 && (
          <div className="px-2 py-1.5 text-[12px] text-muted-foreground italic">{t('No Workers')}</div>
        )}
        {workers.map((w) => lead?.id !== w.id && keyMissing(w) ? <ModelKeyRow key={w.id} worker={w} /> : (
          <DropdownMenuItem key={w.id} onClick={() => onChange(w.id)}>
            <WorkerAvatar worker={w} size={16} />
            <span className="flex-1 truncate">{w.name}</span>
            <ReachHint worker={w} />
            {lead?.id === w.id && <MenuCheck />}
          </DropdownMenuItem>
        ))}
        {lead && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(null)}>
              <MenuIcon name="clear" />
              {t('Clear')}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Portfolios holding the Object, each a chip that opens it or takes
 *  the Object out of it, and "+" to tick the Portfolios of its Space it
 *  belongs to. */
function PortfolioMembershipRow({ objectId, spaceId, holding, candidates, onOpen, onChanged }: {
  objectId: string;
  spaceId: string | null;
  holding: readonly PortfolioWithObjects[];
  candidates: readonly PortfolioWithObjects[];
  onOpen: (portfolioId: string) => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const held = new Set(holding.map((p) => p.id));
  // The Space's Portfolios, by name: the ones it can be put in.
  const offered = candidates.filter((p) => !spaceId || p.activity_space_id === spaceId || held.has(p.id))
    .slice().sort((a, b) => a.name.localeCompare(b.name));
  const change = async (portfolioId: string, want: boolean) => {
    try {
      await (want ? linkObjectToPortfolio : unlinkObjectFromPortfolio)(portfolioId, objectId);
      onChanged();
    } catch (e) {
      void appDialog.alert(formatError(e));
    }
  };
  const chip = 'inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border-default)] px-2 py-0.5 text-[12.5px] text-foreground transition-colors hover:bg-[var(--surface-strong)] data-[state=open]:bg-[var(--surface-strong)]';
  return (
    <RailRow icon={<NavPortfolioIcon size={14} />} name={t('Portfolio')} label={
      <span className="flex flex-wrap items-center gap-1 whitespace-normal py-0.5">
        {holding.map((p) => (
          <DropdownMenu key={p.id}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={chip} title={p.name}>
                <ItemIcon icon={p.icon} color={p.color} size={13} fallback={<NavPortfolioIcon size={13} />} />
                <span className="truncate">{p.name}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => onOpen(p.id)}><MenuIcon name="right" />{t('Open Portfolio')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void change(p.id, false)}><MenuIcon name="moveOut" />{t('Remove from Portfolio')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={t('Change Portfolios')} title={t('Change Portfolios')}
              className={holding.length ? 'inline-flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground data-[state=open]:bg-[var(--surface-strong)]'
                : 'text-[13px] text-muted-foreground transition-colors hover:text-foreground'}>
              {holding.length ? <Plus size={13} /> : t('Add to Portfolio')}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
            {offered.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={(e) => { e.preventDefault(); void change(p.id, !held.has(p.id)); }}>
                <ItemIcon icon={p.icon} color={p.color} size={14} fallback={<NavPortfolioIcon size={14} />} />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                {held.has(p.id) && <MenuCheck />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    } />
  );
}
