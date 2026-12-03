'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { ChevronLeft, ChevronRight } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { getCachedWeekStartsOn, usePreference } from '@/Function/settings/preferencesStore';
import { addDays, toDateOnlyString } from '@/Function/shared/dateUtils';
import { StageMark } from '../FunctionRecords';
import type { AppView, FunctionApp } from './useFunctionApp';

// The records of one type on the days of a month, by one of their dates.

/** The most records a day shows before the rest are counted. */
const PER_DAY = 3;

/** Pure. A record's day: a date as it is written, an instant as the local day. */
function dayIn(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : toDateOnlyString(at);
}

export function RecordCalendar({ app, date, records, onOpen }: {
  app: FunctionApp;
  /** The field that places a record. */
  date: string;
  records: readonly AppView[];
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const weekStartsOn = usePreference(getCachedWeekStartsOn);
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [open, setOpen] = useState<string | null>(null);
  const first = addDays(month, -((month.getDay() - weekStartsOn + 7) % 7));
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const weeks = Math.ceil(((month.getDay() - weekStartsOn + 7) % 7 + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7);
  const byDay = new Map<string, AppView[]>();
  for (const r of records) {
    const d = dayIn(r.fields[date]);
    if (d) byDay.set(d, [...(byDay.get(d) ?? []), r]);
  }
  const undated = records.filter((r) => !dayIn(r.fields[date])).length;
  const today = toDateOnlyString(new Date());
  const locale = app.words.locale;
  const step = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  return (
    <div className="flex min-h-0 flex-1 flex-col px-[30px] pb-4 max-md:px-4">
      <div className="flex h-10 items-center gap-1">
        <h2 className="mr-2 text-[14px] font-semibold text-foreground">{new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(month)}</h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Previous month')} onClick={() => step(-1)}><ChevronLeft size={14} /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Next month')} onClick={() => step(1)}><ChevronRight size={14} /></Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); }}>{t('Today')}</Button>
        {undated > 0 && <span className="ml-auto text-[12px] text-muted-foreground">{t('{count} without a date', { count: String(undated) })}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="grid min-w-[720px] grid-cols-7 border-l border-t border-[var(--border-subtle)]">
          {days.slice(0, 7).map((d) => (
            <div key={d.getDay()} className="border-b border-r border-[var(--border-subtle)] px-2 py-1.5 text-[12px] text-muted-foreground">
              {new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(d)}
            </div>
          ))}
          {days.slice(0, weeks * 7).map((d) => {
            const key = toDateOnlyString(d);
            const here = byDay.get(key) ?? [];
            const out = d.getMonth() !== month.getMonth();
            const shown = open === key ? here : here.slice(0, PER_DAY);
            return (
              <div key={key} className={`min-h-[112px] border-b border-r border-[var(--border-subtle)] p-1.5 ${out ? 'bg-[var(--surface-muted)]/50' : ''}`}>
                <div className={`mb-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[12px] tabular-nums ${key === today ? 'bg-[var(--accent-default)] font-medium text-white' : out ? 'text-muted-foreground' : 'text-foreground'}`}>{d.getDate()}</div>
                <ul className="flex flex-col gap-0.5">
                  {shown.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => onOpen(r.id)} title={app.nameOf(r)}
                        className="flex h-6 w-full items-center gap-1.5 rounded-[5px] bg-[var(--accent-subtle)] px-1.5 text-left text-[12px] text-foreground outline-none hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)]">
                        {r.stage !== 'confirmed' && <StageMark stage={r.stage} size={12} />}
                        <span className="truncate">{app.nameOf(r)}</span>
                      </button>
                    </li>
                  ))}
                  {here.length > PER_DAY && (
                    <li>
                      <button type="button" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}
                        className="h-5 rounded-sm px-1.5 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
                        {open === key ? t('Show fewer') : t('{count} more', { count: String(here.length - PER_DAY) })}
                      </button>
                    </li>
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
