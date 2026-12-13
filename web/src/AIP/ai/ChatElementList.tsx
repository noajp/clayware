'use client';

import { useMemo, useState } from 'react';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { WorkerAvatarStack } from '@/Function/shared/WorkerAvatar';
import { AssigneeMenuContent } from '@/Function/shared/AssigneeMenu';
import { QuickDates } from '@/Function/shared/date/QuickDates';
import { nextCycleStatus } from '@/Function/shared/listedElements';
import { formatMonthDay, parseDateOnly, toDateOnlyString } from '@/Function/shared/dateUtils';
import { getCachedWeekStartsOn, usePreference } from '@/Function/settings/preferencesStore';
import { useWorkers, fetchAssignableWorkers, noticeAssignmentFailed } from '@/hooks/teamData';
import {
  addElementAssignee, noticeElementSaveFailed, removeElementAssignee, updateElement, useListedElements,
} from '@/hooks/elementData';
import type { ElementWithDetails, Worker } from '@/hooks/useSupabase';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { statusLabel } from '@/shared/designTokens';
import { DropdownMenu, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { Calendar } from '@/ui/calendar';
import { Calendar as CalendarIcon, UserPlus } from '@/ui/icons';
import type { ElementStatus } from '@/types/database';
import type { ElementListItem } from './chartSpec';

// Elements the AI lists in an answer, as plain rows with no frame: the
// Status mark the rest of the app uses, the title, who is on it as faces,
// and the due day as month and day — never a table of ids. The mark and the
// faces are the list's sizes (16px), so a row reads as one from the list. A row that resolves
// to an Element the viewer can read is changed in place: one click on the
// mark moves the Status a step along the flow, the day and the faces open
// their pickers. A row that does not resolve shows what the answer wrote.

const CONTROL = 'inline-flex shrink-0 items-center rounded-md transition-colors hover:bg-[var(--surface-strong)]';
/** The faces and the day stand in columns of their own width, right-aligned,
 *  so they line up down the list whether a row has them or not. */
const WHO_COL = 'flex w-12 shrink-0 justify-end';
const DAY_COL = 'flex w-11 shrink-0 justify-end';

export function ChatElementList({ items }: { items: ElementListItem[] }) {
  const { data: workers } = useWorkers();
  const byName = useMemo(() => new Map((workers ?? []).map((w) => [w.name.trim().toLowerCase(), w])), [workers]);
  const { rows, refresh } = useListedElements(items);
  return (
    <div className="flex flex-col">
      {items.map((item, i) => {
        const el = rows?.[i] ?? null;
        return el
          ? <EditableRow key={`${el.id}-${i}`} el={el} onChanged={refresh} />
          : <StaticRow key={`${item.title}-${i}`} item={item} people={item.assignees.map((n) => byName.get(n.toLowerCase()) ?? { name: n })} />;
      })}
    </div>
  );
}

function StaticRow({ item, people }: { item: ElementListItem; people: { name: string }[] }) {
  const { t } = useI18n();
  return (
    <div className="flex min-w-0 items-center gap-2 py-1">
      <span className="flex shrink-0" title={t(statusLabel(item.status))}>
        <ElementProgressMark status={item.status as ElementStatus} size={16} />
      </span>
      <span className="min-w-0 flex-1 truncate text-foreground" title={item.title}>{item.title}</span>
      <span className={WHO_COL}>{people.length > 0 && <WorkerAvatarStack workers={people} max={3} size={16} />}</span>
      <span className={`${DAY_COL} px-1 text-[0.92em] tabular-nums text-muted-foreground`}>{item.due ? formatMonthDay(item.due) ?? item.due : null}</span>
    </div>
  );
}

function EditableRow({ el, onChanged }: { el: ElementWithDetails; onChanged: () => void }) {
  const { t } = useI18n();
  // What was just written shows at once; the re-read replaces it.
  const [status, setStatus] = useState<string | null>(null);
  const [due, setDue] = useState<string | null | undefined>(undefined);
  const shownStatus = status ?? el.status ?? 'todo';
  const shownDue = due === undefined ? (el.due_date ? el.due_date.slice(0, 10) : null) : due;

  const save = async (updates: Parameters<typeof updateElement>[1]) => {
    try { await updateElement(el.id, updates); }
    catch (e) { setStatus(null); setDue(undefined); noticeElementSaveFailed(e); return; }
    onChanged();
  };
  const stepStatus = () => {
    const next = nextCycleStatus(shownStatus);
    setStatus(next);
    void save({ status: next });
  };
  const pickDue = (value: string | null) => {
    setDue(value);
    void save({ due_date: value });
  };

  return (
    <div className="group/row flex min-w-0 items-center gap-2 py-0.5">
      <button type="button" onClick={stepStatus} className={`${CONTROL} -ml-1 p-1`}
        title={`${t(statusLabel(shownStatus))} → ${t(statusLabel(nextCycleStatus(shownStatus)))}`}
        aria-label={`${t('Status')}: ${t(statusLabel(shownStatus))}`}>
        <ElementProgressMark status={shownStatus as ElementStatus} progress={status ? undefined : el.progress ?? undefined} size={16} />
      </button>
      <span className="min-w-0 flex-1 truncate text-foreground" title={el.title}>{el.title}</span>
      <span className={WHO_COL}><AssigneePicker el={el} onChanged={onChanged} /></span>
      <span className={DAY_COL}><DuePicker value={shownDue} onPick={pickDue} /></span>
    </div>
  );
}

function DuePicker({ value, onPick }: { value: string | null; onPick: (value: string | null) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const weekStartsOn = usePreference(getCachedWeekStartsOn);
  const selected = parseDateOnly(value);
  const pick = (next: string | null) => { onPick(next); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('Due date')}
          className={`${CONTROL} h-6 px-1 text-[0.92em] tabular-nums text-muted-foreground hover:text-foreground ${value ? '' : 'opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100'} ${open ? 'opacity-100' : ''}`}>
          {value ? formatMonthDay(value) : <CalendarIcon size={13} />}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto rounded-xl p-0" align="end">
        <QuickDates weekStartsOn={weekStartsOn} current={value} onPick={pick} />
        <Calendar
          mode="single"
          captionLayout="dropdown"
          startMonth={new Date(2020, 0)}
          endMonth={new Date(2035, 11)}
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => pick(d ? toDateOnlyString(d) : null)}
          fixedWeeks
          showOutsideDays
          autoFocus
          weekStartsOn={weekStartsOn}
        />
        {value && (
          <div className="border-t border-border/60 p-1.5">
            <button type="button" onClick={() => pick(null)}
              className="h-7 w-full rounded-md px-2 text-left text-[12px] text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
              {t('Clear')}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function AssigneePicker({ el, onChanged }: { el: ElementWithDetails; onChanged: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const people = (el.assignees ?? []).map((a) => a.worker ?? null).filter((w): w is NonNullable<typeof w> => !!w);

  const handleOpen = (next: boolean) => {
    setOpen(next);
    if (next && workers.length === 0) {
      fetchAssignableWorkers({ elementId: el.id }).then(setWorkers).catch((e) => console.error('Failed to load workers', e));
    }
  };
  const add = async (workerId: string) => {
    try {
      await addElementAssignee({ element_id: el.id, worker_id: workerId, role: 'assignee', worker: workers.find((w) => w.id === workerId) });
      setOpen(false);
      onChanged();
    } catch (e) { noticeAssignmentFailed(e); }
  };
  const remove = async (assigneeId: string) => {
    try {
      await removeElementAssignee(assigneeId);
      onChanged();
    } catch (e) { noticeAssignmentFailed(e); }
  };

  return (
    <DropdownMenu open={open} onOpenChange={handleOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t('Assignees')}
          className={`${CONTROL} h-6 px-0.5 text-muted-foreground hover:text-foreground ${people.length ? '' : 'opacity-0 focus-visible:opacity-100 group-hover/row:opacity-100'} ${open ? 'opacity-100' : ''}`}>
          {people.length ? <WorkerAvatarStack workers={people} max={3} size={16} /> : <UserPlus size={13} />}
        </button>
      </DropdownMenuTrigger>
      <AssigneeMenuContent
        align="end"
        className="min-w-[180px]"
        assignees={el.assignees}
        workers={workers}
        element={el}
        onAdd={add}
        onRemove={remove}
      />
    </DropdownMenu>
  );
}
