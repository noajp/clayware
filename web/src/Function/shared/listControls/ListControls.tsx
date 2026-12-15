'use client';

import { Switch } from '@/Function/settings/SettingsControls';
import { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Plus,
  X,
  Search, SlidersHorizontal, ArrowDownWideNarrow, ArrowUpNarrowWide,
  Calendar as CalendarIcon, CalendarRange, FolderLine, CalendarPlus, Contrast, GripVertical, Hash, History, Type as TitleIcon, List as ListIcon, Tag as TagIcon, User as UserIcon,
} from '@/ui/icons';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { ElementTypeIcon } from '@/Frame/icons';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuItem,
  MenuCheck,
} from '@/ui/dropdown-menu';

// Sections: a stack of four sheets — the list cut into layers.
function SectionsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2 21 6 12 10 3 6Z" />
      <path d="M3 10.2 12 14.2 21 10.2" />
      <path d="M3 14.2 12 18.2 21 14.2" />
      <path d="M3 18.2 12 22.2 21 18.2" />
    </svg>
  );
}

// 3-bar filter glyph — top longest, middle shorter, bottom shortest.
// Abstracts the classic funnel without pulling in lucide's heavier shape.
function FilterBarsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="2"   y1="3.75" x2="12"   y2="3.75" />
      <line x1="3.5" y1="7"    x2="10.5" y2="7"    />
      <line x1="5"   y1="10.25" x2="9"   y2="10.25" />
    </svg>
  );
}
import { Popover, PopoverTrigger } from '@/ui/popover';
import {
  MenuShell, MenuSectionLabel, MENU_ROW, MENU_SEPARATOR,
} from '@/Function/shared/menu';
import { DueDateFilter } from '@/Function/shared/date';
import { Button } from '@/ui/button';
import { MenuIcon, type MenuIconName } from '@/ui/icons/MenuIcon';
import { CONTROL, STATUS_ORDER } from '@/shared/designTokens';
import type { Worker } from '@/types/database';
import {
  DEFAULT_FILTER,
  hasActiveFilter,
  labelForStatus,
  type ListClosedWindow,
  type ListControlsState,
  type ListDisplay,
  type ListFilter,
  type ListGroupBy,
  type ListOrderBy,
} from './types';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useClosedWindow } from './useClosedWindow';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { fieldDisplayLabel } from '@/Function/property/fieldModel';
import type { CustomColumnWithValues } from '@/hooks/useSupabase';
import { useListColumns, type ColumnId } from '@/Function/shared/listTable/useListColumns';

// Two pill buttons at the top of a list view. The Filter button opens a
// menu of filter facets; the Display button opens grouping / ordering /
// completed-Elements window / display-property toggles. Active filters show
// a dot on the Filter button.

export interface DisplayPropertiesAPI<TPropKey extends string> {
  options: { id: TPropKey; label: string }[];
  active: Set<TPropKey>;
  onToggle: (id: TPropKey) => void;
}

interface ListControlsProps {
  state: ListControlsState;
  onChange: (next: ListControlsState) => void;
  /** Element `type` options (the Space's). */
  typeOptions?: string[];
  /** Free-form labels currently present in the visible Elements; powers
   *  the Labels multi-select. Computed by the caller from the dataset. */
  labelOptions?: string[];
  /** Workers shown in the Assignee filter. */
  workerOptions?: Worker[];
  /** Specific-Object filter options. Empty / undefined hides the section. */
  objectOptions?: { id: string; name: string }[];
  /** Disable / hide owner-only toggle (e.g. an Object's list doesn't
   *  surface personal Elements at all). */
  showOwnerFilter?: boolean;
  /** Display-properties toggles. Passed straight through to the panel. */
  displayProperties?: DisplayPropertiesAPI<string>;
  /** Reset both filter + display back to defaults. */
  onReset?: () => void;
  /** Label for the `groupBy='none'` pill. Defaults to "No grouping". */
  groupNoneLabel?: string;
  /** Connects Display Ordering to this view's data columns. Stays in lock-step with the column header's
   *  arrow via the shared useListColumns store. Same key the list passes
   *  to ListTable's `colStorageKey`. */
  sortColumnsStorageKey?: string;
  /** Custom (Property) columns the list view exposes — needed so the Ordering menu
   *  surfaces them alongside built-ins. */
  sortColumnsCustom?: CustomColumnWithValues[];
  /** Open the Add-Property modal from the Display panel's Properties "+"
   *  button. */
  onAddColumn?: () => void;
  /** Hide the "Objects" grouping option (e.g. inside a single Object's
   *  Elements tab, where grouping by Object is redundant — you're already
   *  scoped to one). */
  hideObjectGrouping?: boolean;
  /** Inside one Object, the container grouping is its sections: the
   *  "Objects" option is offered as "Sections" instead of being hidden. */
  sectionGrouping?: boolean;
  /** Offer the "Completed Elements" window — on Element lists (buildSections
   *  applies it to List, Board, Calendar and Gantt alike), not Object lists. */
  showClosedWindow?: boolean;
  /** What the list shows. Objects group by Portfolio, stage, Lead or type;
   *  Portfolios stand side by side or under the Portfolio holding them. Both
   *  filter by Lead, not Assignee. */
  entity?: ListEntity;
}

export type ListEntity = 'element' | 'object' | 'portfolio';

// Made when asked for, not as the module loads: the icons module is not
// ready yet at that moment on every import path.
const objectGroupOptions = (): { id: ListGroupBy; label: string; icon: React.ReactNode }[] => [
  { id: 'none',      label: 'No grouping', icon: <ListIcon size={14} /> },
  { id: 'portfolio', label: 'Portfolio',   icon: <FolderLine size={14} /> },
  { id: 'status',    label: 'Status',      icon: <Contrast size={14} /> },
  { id: 'assignee',  label: 'Lead',        icon: <UserIcon size={14} /> },
  { id: 'type',      label: 'Type',        icon: <ElementTypeIcon size={14} /> },
];

const ORDER_OPTIONS: { id: ListOrderBy; label: string; icon: React.ReactNode }[] = [
  { id: 'manual',   label: 'Manual',   icon: <GripVertical size={14} /> },
  { id: 'due',      label: 'Due date', icon: <CalendarIcon size={14} /> },
  { id: 'created',  label: 'Created',  icon: <CalendarPlus size={14} /> },
  { id: 'updated',  label: 'Updated',  icon: <History size={14} /> },
  { id: 'title',    label: 'Title',    icon: <TitleIcon size={14} /> },
];

// Sort axes are independent of which columns the user has chosen to display
// (Type / Due date / Assignee are the only real "columns"; Status,
// Title, and Created live inline on every row already). This fixed catalogue
// is the Ordering menu's candidate list; `cc:`-prefixed custom Properties are
// appended alongside it for whichever ones the user currently shows as
// columns (see OrderingControl below).
const SORTABLE_ELEMENT_FIELDS: { id: ColumnId; label: string; icon: React.ReactNode }[] = [
  { id: 'title',      label: 'Title',    icon: <TitleIcon size={14} /> },
  { id: 'type',       label: 'Type',     icon: <ElementTypeIcon size={14} /> },
  { id: 'status',     label: 'Status',   icon: <Contrast size={14} /> },
  { id: 'due_date',   label: 'Due date', icon: <CalendarIcon size={14} /> },
  { id: 'created_at', label: 'Created',  icon: <CalendarPlus size={14} /> },
  { id: 'updated_at', label: 'Updated',  icon: <History size={14} /> },
  { id: 'assignee',   label: 'Assignee', icon: <UserIcon size={14} /> },
];
const MANUAL_ICON = <GripVertical size={14} />;

// Linear's "Completed issues": how far back done / cancelled Elements stay.
const CLOSED_OPTIONS: { id: ListClosedWindow; label: string }[] = [
  { id: 'all',   label: 'All' },
  { id: 'day',   label: 'Past day' },
  { id: 'week',  label: 'Past week' },
  { id: 'month', label: 'Past month' },
  { id: 'none',  label: 'None' },
];

// Each grouping wears a quiet mark of what it groups by, all one colour.
const GROUP_OPTIONS_BASE: { id: ListGroupBy; label: string; icon: React.ReactNode }[] = [
  { id: 'none',       label: 'No grouping',    icon: <ListIcon size={14} /> },
  { id: 'object',     label: 'Objects',        icon: <ObjectIcon size={14} /> },
  { id: 'status',     label: 'Status',         icon: <Contrast size={14} /> },
  { id: 'assignee',   label: 'Assignee',       icon: <UserIcon size={14} /> },
  { id: 'type',       label: 'Type',           icon: <ElementTypeIcon size={14} /> },
  { id: 'label',      label: 'Label',          icon: <TagIcon size={14} /> },
  { id: 'date_week',  label: 'Due — by week',  icon: <CalendarIcon size={14} /> },
  { id: 'date_month', label: 'Due — by month', icon: <CalendarRange size={14} /> },
];

function buildGroupOptions(noneLabel?: string): typeof GROUP_OPTIONS_BASE {
  if (!noneLabel) return GROUP_OPTIONS_BASE;
  return GROUP_OPTIONS_BASE.map((o) => (o.id === 'none' ? { ...o, label: noneLabel } : o));
}

export function ListControls({
  state,
  onChange,
  typeOptions,
  labelOptions,
  workerOptions,
  objectOptions,
  showOwnerFilter,
  displayProperties,
  onReset,
  groupNoneLabel,
  sortColumnsStorageKey,
  sortColumnsCustom,
  onAddColumn,
  hideObjectGrouping,
  sectionGrouping,
  showClosedWindow,
  entity = 'element',
}: ListControlsProps) {
  const groupOptions = useMemo(() => {
    // A Portfolio list: side by side, or each under the Portfolio that holds it.
    if (entity === 'portfolio') return objectGroupOptions().filter((o) => o.id === 'none' || o.id === 'portfolio');
    if (entity === 'object') return objectGroupOptions().filter((o) => !hideObjectGrouping || o.id !== 'portfolio');
    const opts = buildGroupOptions(groupNoneLabel);
    if (sectionGrouping) return opts.map((o) => (o.id === 'object' ? { ...o, label: 'Sections', icon: <SectionsIcon size={14} /> } : o));
    return hideObjectGrouping ? opts.filter((o) => o.id !== 'object') : opts;
  }, [groupNoneLabel, hideObjectGrouping, sectionGrouping, entity]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const filterActive = hasActiveFilter(state.filter);
  const { t } = useI18n();

  const setFilter = (patch: Partial<ListFilter>) =>
    onChange({ ...state, filter: { ...state.filter, ...patch } });
  const setDisplay = (patch: Partial<ListDisplay>) =>
    onChange({ ...state, display: { ...state.display, ...patch } });

  return (
    <div className="flex items-center gap-1.5">
      {/* Filter */}
      <Popover open={filterOpen} onOpenChange={setFilterOpen}>
        {/* Linear-style labeled Filter trigger: icon + crisp label on sm+,
            tinted when a filter is active so active state is unmistakable. */}
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={filterActive}
            className={`relative ${filterActive ? 'bg-[var(--accent-subtle)] text-[var(--accent-default)] hover:bg-[var(--accent-subtle)]' : 'text-muted-foreground hover:text-foreground'}`}
            title={t('Filter')}
            aria-label={t('Filter')}
          >
            <FilterBarsIcon size={CONTROL.icon.sm} />
            <span className="hidden sm:inline">{t('Filter')}</span>
            {filterActive && (
              <span className="size-1.5 rounded-full bg-[var(--accent-default)]" />
            )}
          </Button>
        </PopoverTrigger>
        <MenuShell align="end" width="wide">
          <FilterPanel
            filter={state.filter}
            setFilter={setFilter}
            typeOptions={typeOptions}
            labelOptions={labelOptions}
            workerOptions={workerOptions}
            objectOptions={objectOptions}
            showOwnerFilter={showOwnerFilter}
            entity={entity}
          />
        </MenuShell>
      </Popover>

      {/* Display */}
      <Popover open={displayOpen} onOpenChange={setDisplayOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={displayOpen ? 'bg-[var(--surface-strong)] text-foreground' : 'text-muted-foreground hover:text-foreground'}
            title={t('Display options')}
            aria-label={t('Display options')}
          >
            <SlidersHorizontal size={14} />
            <span className="hidden sm:inline">{t('Display')}</span>
          </Button>
        </PopoverTrigger>
        <MenuShell align="end" width="wide">
          <DisplayPanel
            display={state.display}
            setDisplay={setDisplay}
            displayProperties={displayProperties}
            onReset={onReset}
            groupOptions={groupOptions}
            propertiesStorageKey={sortColumnsStorageKey}
            propertiesCustom={sortColumnsCustom}
            onAddColumn={onAddColumn}
            showClosedWindow={showClosedWindow}
            entity={entity}
          />
        </MenuShell>
      </Popover>
    </div>
  );
}

// -- Filter panel ---------------------------------------------------------

function FilterPanel({
  filter,
  setFilter,
  typeOptions,
  labelOptions,
  workerOptions,
  objectOptions,
  showOwnerFilter,
  entity,
}: {
  filter: ListFilter;
  setFilter: (patch: Partial<ListFilter>) => void;
  typeOptions?: string[];
  labelOptions?: string[];
  workerOptions?: Worker[];
  objectOptions?: { id: string; name: string }[];
  showOwnerFilter?: boolean;
  entity: ListEntity;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState(filter.query ?? '');
  useEffect(() => setQuery(filter.query ?? ''), [filter.query]);

  return (
    <div>
      <div className="px-2 pb-2">
        <div className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-muted/50">
          <Search size={12} className="text-muted-foreground" />
          <input
            type="text"
            value={query}
            placeholder={t('Search title…')}
            aria-label={t('Search title')}
            onChange={(e) => setQuery(e.target.value)}
            onBlur={() => setFilter({ query })}
            onKeyDown={(e) => { if (e.key === 'Enter') setFilter({ query }); }}
            className="flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); setFilter({ query: '' }); }}
              className="text-muted-foreground hover:text-foreground"
              title={t('Clear')}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <Submenu icon="status" label="Status" count={filter.status?.length ?? 0}>
        {STATUS_ORDER.map((s) => {
          const checked = (filter.status ?? []).includes(s);
          return (
            <MenuCheckRow
              key={s}
              icon={<ElementProgressMark status={s} size={16} />} label={t(labelForStatus(s))}
              checked={checked}
              onClick={() => {
                const next = new Set(filter.status ?? []);
                if (checked) next.delete(s); else next.add(s);
                setFilter({ status: next.size > 0 ? Array.from(next) : undefined });
              }}
            />
          );
        })}
      </Submenu>

      {typeOptions && typeOptions.length > 0 && (
        <Submenu icon="type" label="Type" count={filter.types?.length ?? 0}>
          {typeOptions.map((type) => {
            const checked = (filter.types ?? []).includes(type);
            return (
              <MenuCheckRow
                key={type}
                label={type}
                checked={checked}
                onClick={() => {
                  const next = new Set(filter.types ?? []);
                  if (checked) next.delete(type); else next.add(type);
                  setFilter({ types: next.size > 0 ? Array.from(next) : undefined });
                }}
              />
            );
          })}
        </Submenu>
      )}

      {labelOptions && labelOptions.length > 0 && (
        <Submenu icon="label" label="Labels" count={filter.labels?.length ?? 0}>
          {labelOptions.map((l) => {
            const checked = (filter.labels ?? []).includes(l);
            return (
              <MenuCheckRow
                key={l}
                label={l}
                checked={checked}
                onClick={() => {
                  const next = new Set(filter.labels ?? []);
                  if (checked) next.delete(l); else next.add(l);
                  setFilter({ labels: next.size > 0 ? Array.from(next) : undefined });
                }}
              />
            );
          })}
        </Submenu>
      )}

      {workerOptions && workerOptions.length > 0 && (
        <Submenu icon="assignee" label={entity === 'element' ? 'Assignee' : 'Lead'} count={filter.assigneeWorkerIds?.length ?? 0}>
          {workerOptions.map((w) => {
            const checked = (filter.assigneeWorkerIds ?? []).includes(w.id);
            return (
              <MenuCheckRow
                key={w.id}
                label={w.name ?? t('Unknown')}
                checked={checked}
                onClick={() => {
                  const next = new Set(filter.assigneeWorkerIds ?? []);
                  if (checked) next.delete(w.id); else next.add(w.id);
                  setFilter({ assigneeWorkerIds: next.size > 0 ? Array.from(next) : undefined });
                }}
              />
            );
          })}
        </Submenu>
      )}

      {objectOptions && objectOptions.length > 0 && (
        <Submenu icon="object" label="Object" count={filter.objectIds?.length ?? 0}>
          {objectOptions.map((o) => {
            const checked = (filter.objectIds ?? []).includes(o.id);
            return (
              <MenuCheckRow
                key={o.id}
                label={o.name}
                checked={checked}
                onClick={() => {
                  const next = new Set(filter.objectIds ?? []);
                  if (checked) next.delete(o.id); else next.add(o.id);
                  setFilter({ objectIds: next.size > 0 ? Array.from(next) : undefined });
                }}
              />
            );
          })}
        </Submenu>
      )}

      {/* A Portfolio has no due date of its own. */}
      {entity !== 'portfolio' && (<>
      <div className={MENU_SEPARATOR} />
      <Submenu icon="due" label="Due date" count={filter.dueFrom || filter.dueTo ? 1 : 0}>
      <DueDateFilter
        value={{ from: filter.dueFrom ?? null, to: filter.dueTo ?? null }}
        onChange={(next) => setFilter({ dueFrom: next.from, dueTo: next.to })}
      />
      </Submenu>
      </>)}

      {showOwnerFilter && (
        <button
          type="button"
          onClick={() => setFilter({ ownerOnly: !filter.ownerOnly })}
          aria-pressed={Boolean(filter.ownerOnly)}
          className={`${MENU_ROW} justify-between`}
        >
          <MenuIcon name="assignee" /><span className="flex-1">{t('Owned by me only')}</span>
          {filter.ownerOnly && <MenuCheck />}
        </button>
      )}

      {hasActiveFilter(filter) && (
        <>
          <div className={MENU_SEPARATOR} />
          <button
            type="button"
            onClick={() => {
              // Wipe the whole filter back to defaults; keep display.
              setFilter({ ...DEFAULT_FILTER });
              setQuery('');
            }}
            className={MENU_ROW}
          >
            <MenuIcon name="clear" />{t('Clear filters')}
          </button>
        </>
      )}
    </div>
  );
}

// -- Display panel --------------------------------------------------------

function DisplayPanel({
  display,
  setDisplay,
  displayProperties,
  onReset,
  groupOptions,
  propertiesStorageKey,
  propertiesCustom,
  onAddColumn,
  showClosedWindow,
  entity,
}: {
  display: ListDisplay;
  setDisplay: (patch: Partial<ListDisplay>) => void;
  displayProperties?: DisplayPropertiesAPI<string>;
  onReset?: () => void;
  groupOptions: { id: ListGroupBy; label: string; icon?: React.ReactNode }[];
  propertiesStorageKey?: string;
  propertiesCustom?: CustomColumnWithValues[];
  onAddColumn?: () => void;
  showClosedWindow?: boolean;
  entity: ListEntity;
}) {
  const { t } = useI18n();
  // A Portfolio has no due date to order by.
  const orderOptions = entity === 'portfolio' ? ORDER_OPTIONS.filter((o) => o.id !== 'due') : ORDER_OPTIONS;
  const orderingColumns = useListColumns(propertiesStorageKey, propertiesCustom ?? EMPTY_CUSTOM);
  // If the current grouping isn't an offered option (e.g. 'object' inside a
  // single-Object view where it's hidden), display it as 'No grouping' so the
  // select never shows a dangling value. The underlying list already renders
  // flat in that case.
  const groupByValue = groupOptions.some((o) => o.id === display.groupBy) ? display.groupBy : 'none';
  return (
    <div className="py-1">
      {/* Grouping and Ordering: a quiet label, a select box on the right —
          Linear's Display panel. Ordering carries its direction as the
          arrow button beside the select instead of a row of its own. */}
      <div className="space-y-0.5 px-1 pb-1.5">
        {groupOptions.length > 0 && (
          <LabeledSelect
            label="Grouping"
            value={groupByValue}
            options={groupOptions.map(option => ({ ...option, label: t(option.label) }))}
            onSelect={(id) => setDisplay({ groupBy: id })}
          />
        )}
        {propertiesStorageKey ? <OrderingControl storageKey={propertiesStorageKey} customColumns={propertiesCustom ?? EMPTY_CUSTOM} display={display} setDisplay={setDisplay} /> :
          <LabeledSelect label="Ordering" value={display.orderBy}
            leading={display.orderBy !== 'manual' ? <DirectionToggle direction={display.orderDir} onChange={(orderDir) => setDisplay({ orderDir })} /> : undefined}
            options={orderOptions.map(option => ({ ...option, label: fieldDisplayLabel(t, option) }))} onSelect={(id) => setDisplay({ orderBy: id })} />}
        {showClosedWindow && (
          <ClosedWindowSelect value={display.closed ?? 'all'} onSelect={(closed) => setDisplay({ closed })} />
        )}
        {/* A yes-or-no reads as a switch, not a list of two. */}
        {entity !== 'portfolio' && (
          <div className="flex min-h-7 items-center justify-between gap-3 px-1">
            <span className="truncate text-[12px] text-muted-foreground">{t('Compact rows')}</span>
            <Switch label={t('Compact rows')} value={display.density === 'compact'} onChange={(on) => setDisplay({ density: on ? 'compact' : 'comfortable' })} />
          </div>
        )}
      </div>

      {/* Which properties show — the same store the list header's "+"
          toggles, so the two never disagree. */}
      {propertiesStorageKey ? (
        <PropertiesSection
          storageKey={propertiesStorageKey}
          customColumns={propertiesCustom ?? EMPTY_CUSTOM}
          onAddColumn={onAddColumn}
        />
      ) : displayProperties && displayProperties.options.length > 0 ? (
        <>
          <div className={MENU_SEPARATOR} />
          <div className="px-2 pt-1.5 pb-1">
            <div className="pb-1.5 text-[12px] text-muted-foreground">{t('Display properties')}</div>
            <div className="flex flex-wrap gap-1">
              {displayProperties.options.map((opt) => (
                <PropertyPill key={opt.id} active={displayProperties.active.has(opt.id)} onClick={() => displayProperties.onToggle(opt.id)}>
                  {t(opt.label)}
                </PropertyPill>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {onReset && (
        <>
          <div className={MENU_SEPARATOR} />
          <button
            type="button"
            onClick={() => { orderingColumns.setSort(null); onReset(); }}
            className={MENU_ROW}
          >
            <MenuIcon name="reset" />{t('Reset to defaults')}
          </button>
        </>
      )}
    </div>
  );
}

// The "Completed Elements" row. When the close times could not be read the
// window cannot apply — every closed Element stays — so the row says so
// rather than look like it is working.
function ClosedWindowSelect({ value, onSelect }: { value: ListClosedWindow; onSelect: (closed: ListClosedWindow) => void }) {
  const { t } = useI18n();
  const { failed } = useClosedWindow(value);
  return (
    <>
      <LabeledSelect
        label="Completed Elements"
        value={value}
        options={CLOSED_OPTIONS.map(option => ({ ...option, label: t(option.label) }))}
        onSelect={onSelect}
      />
      {failed && (
        <p role="status" className="px-1 pb-1 text-[11px] text-muted-foreground">
          {t('Completion times could not be read, so all completed Elements are shown.')}
        </p>
      )}
    </>
  );
}

// A label + select row (Linear's Display panel): the label quiet on the
// left, the current choice in a box on the right. `leading` sits just
// before the box (Ordering's direction arrow).
/** A Display panel's row: its name, and a select box on the right. */
export function LabeledSelect<T extends string>({
  label, value, options, onSelect, leading,
}: {
  label: string;
  value: T;
  /** Each choice's name, and the mark it wears in the box and the menu. */
  options: { id: T; label: string; icon?: React.ReactNode }[];
  onSelect: (id: T) => void;
  leading?: React.ReactNode;
}) {
  const { t } = useI18n();
  const current = options.find((o) => o.id === value);
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 px-1">
      <span className="truncate text-[12px] text-muted-foreground">{t(label)}</span>
      <div className="flex shrink-0 items-center gap-1">
        {leading}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t(label)}
              className="inline-flex h-6 w-32 items-center justify-between gap-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-strong)] px-2 text-[12px] text-foreground transition-colors hover:border-[var(--border-strong)] data-[state=open]:border-[var(--border-strong)]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {current?.icon && <span className="flex shrink-0 text-muted-foreground">{current.icon}</span>}
                <span className="truncate">{current?.label ?? value}</span>
              </span>
              <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <MenuShell as="dropdown" align="end">
            {options.map((o) => (
              <DropdownMenuItem key={o.id} onSelect={() => onSelect(o.id)}>
                {o.icon && <span className="flex w-4 shrink-0 justify-center text-muted-foreground">{o.icon}</span>}
                <span className="flex-1 truncate">{o.label}</span>
                {o.id === value && <MenuCheck />}
              </DropdownMenuItem>
            ))}
          </MenuShell>
        </DropdownMenu>
      </div>
    </div>
  );
}

/** Ordering's direction, as one arrow button that flips it. */
export function DirectionToggle({ direction, onChange }: { direction: 'asc' | 'desc'; onChange: (d: 'asc' | 'desc') => void }) {
  const { t } = useI18n();
  const Icon = direction === 'asc' ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  return (
    <button
      type="button"
      onClick={() => onChange(direction === 'asc' ? 'desc' : 'asc')}
      title={t(direction === 'asc' ? 'Ascending' : 'Descending')}
      aria-label={t(direction === 'asc' ? 'Ascending' : 'Descending')}
      className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground"
    >
      <Icon size={14} />
    </button>
  );
}

/** A display property's on/off pill. On reads as a filled chip, off as its
 *  name alone. */
export function PropertyPill({ active, onClick, disabled, children, title }: {
  active: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode; title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      title={title}
      className={`inline-flex h-6 max-w-full items-center rounded-full border px-2.5 text-[12px] transition-colors disabled:opacity-50 ${
        active
          ? 'border-[var(--border-default)] bg-[var(--surface-strong)] text-foreground hover:border-[var(--border-strong)]'
          : 'border-transparent text-muted-foreground hover:text-foreground'
      }`}
    >
      <span className="truncate">{children}</span>
    </button>
  );
}

// Properties section — toggle which data columns are visible, plus a "+"
// that opens the Add-Property modal. Reads/writes the shared useListColumns
// store (keyed by storageKey), so it mirrors the list header's column menu.
function PropertiesSection({
  storageKey, customColumns, onAddColumn,
}: {
  storageKey: string;
  customColumns: CustomColumnWithValues[];
  onAddColumn?: () => void;
}) {
  const { t } = useI18n();
  const cols = useListColumns(storageKey, customColumns);
  return (
    <>
      <div className={MENU_SEPARATOR} />
      <div className="px-2 pt-1.5 pb-1">
        <div className="pb-1.5 text-[12px] text-muted-foreground">{t('Display properties')}</div>
        <div className="flex flex-wrap gap-1">
          {cols.allColumns.map((c) => (
            <PropertyPill key={c.id} active={cols.isVisible(c.id)} disabled={!c.toggleable} onClick={() => cols.toggleVisible(c.id)} title={fieldDisplayLabel(t, c)}>
              {fieldDisplayLabel(t, c)}
            </PropertyPill>
          ))}
          {onAddColumn && (
            <button type="button" onClick={onAddColumn}
              className="inline-flex h-6 items-center gap-1 rounded-full border border-dashed border-[var(--border-default)] px-2.5 text-[12px] text-muted-foreground transition-colors hover:border-[var(--border-strong)] hover:text-foreground">
              <Plus size={14} />{t('Add field')}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

// -- Tiny primitives ------------------------------------------------------

function Submenu({ label, count, children, icon }: {
  label: string; count: number; children: React.ReactNode; icon: MenuIconName;
}) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <button type="button" className={`${MENU_ROW} justify-between`}
        onKeyDown={(event) => { if (event.key === 'ArrowRight') { event.preventDefault(); setOpen(true); } }}>
        <span className="flex items-center gap-2.5"><MenuIcon name={icon} />{t(label)}</span>
        <span className="flex items-center gap-2">{count > 0 && <span className="text-[12px] leading-4 text-muted-foreground">{count}</span>}<ChevronRight size={12} className="text-muted-foreground" /></span>
      </button>
    </PopoverTrigger>
    <MenuShell side="right" align="start" onKeyDown={(event) => { if (event.key === 'ArrowLeft') { event.preventDefault(); setOpen(false); } }}>
      <MenuSectionLabel>{t(label)}</MenuSectionLabel>
      {children}
    </MenuShell>
  </Popover>;
}

function MenuCheckRow({ label, checked, onClick, icon }: {
  label: string; checked: boolean; onClick: () => void; icon?: React.ReactNode;
}) {
  return <button type="button" onClick={onClick} aria-pressed={checked} className={MENU_ROW}>
    {icon && <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>}
    <span className="flex-1 truncate">{label}</span>
    {checked && <MenuCheck />}
  </button>;
}

// Stable empty default for the optional Sort-menu custom columns array, so
// OrderingControl receives a stable empty list when no Properties are passed.
const EMPTY_CUSTOM: CustomColumnWithValues[] = [];

// Ordering uses the same column store as the table header. Legacy display
// ordering remains visible until the user changes it; a new choice clears
// that fallback so there is only one active ordering source.
const ORDER_COLUMN: Record<ListOrderBy, string | null> = {
  manual: null, due: 'due_date', created: 'created_at', updated: 'updated_at', title: 'title',
};
function OrderingControl({ storageKey, customColumns, display, setDisplay }: {
  storageKey: string;
  customColumns: CustomColumnWithValues[];
  display: ListDisplay;
  setDisplay: (patch: Partial<ListDisplay>) => void;
}) {
  const { t } = useI18n();
  const cols = useListColumns(storageKey, customColumns);
  const legacyId = ORDER_COLUMN[display.orderBy];
  const legacyDirection = display.orderDir;
  const active = cols.sort ?? (legacyId ? { id: legacyId, direction: legacyDirection } : null);
  const candidates = [
    ...SORTABLE_ELEMENT_FIELDS.map(field => ({ ...field, label: fieldDisplayLabel(t, field) })),
    ...cols.visibleColumns.filter(c => c.kind === 'custom').map(c => ({ id: c.id, label: c.label, icon: <Hash size={14} /> as React.ReactNode })),
  ];
  // Header sorting may name another visible built-in (e.g. Object progress).
  const activeColumn = cols.allColumns.find(c => c.id === active?.id);
  if (activeColumn && !candidates.some(c => c.id === activeColumn.id)) candidates.push({ id: activeColumn.id, label: fieldDisplayLabel(t, activeColumn), icon: <Hash size={14} /> });
  const choose = (id: string, direction: 'asc' | 'desc') => {
    cols.setSort(id === 'manual' ? null : { id, direction });
    setDisplay({ orderBy: 'manual', orderDir: direction });
  };
  return <LabeledSelect label="Ordering"
    leading={active ? <DirectionToggle direction={active.direction} onChange={(direction) => choose(active.id, direction)} /> : undefined}
    value={active?.id ?? 'manual'} options={[{ id: 'manual', label: t('Manual'), icon: MANUAL_ICON }, ...candidates]}
    onSelect={(id) => choose(id, active?.direction ?? 'asc')} />;
}
