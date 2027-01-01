'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';
import { dateOnlyFromDayIndex, formatDateOnly, formatMonthDay } from '@/Function/shared/dateUtils';
import { scheduleLayout, type ScheduleSpec } from './chartSpec';

// The dates an answer turns on, as bars on one line of time: each piece of
// work from its start to its end, the days past its limit in red, and the
// day everything aims at as a line. The same colours as the Timeline.

export function ChatSchedule({ spec }: { spec: ScheduleSpec }) {
  const { t, locale } = useI18n();
  const { rows, months, target } = scheduleLayout(spec);
  return (
    <figure className="min-w-0 rounded-lg border border-[var(--border-subtle)] px-3 pb-2.5 pt-2 text-[12px]">
      <div className="grid grid-cols-[minmax(0,6.5em)_minmax(0,1fr)] gap-x-3">
        <span />
        <div aria-hidden className="relative h-5 text-[11px] text-muted-foreground">
          {months.map((m) => (
            <span key={m.day} className="absolute top-0 tabular-nums" style={{ left: `${m.at}%` }}>
              {formatDateOnly(dateOnlyFromDayIndex(m.day), locale, { month: 'short' })}
            </span>
          ))}
        </div>
      </div>
      <div className="relative">
        {/* The months and the target day, behind every row. */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[calc(6.5em+0.75rem)] right-0">
          {months.map((m) => <span key={m.day} className="absolute inset-y-0 w-px bg-[var(--border-subtle)]" style={{ left: `${m.at}%` }} />)}
          {target && <span className="absolute inset-y-0 w-px bg-foreground/50" style={{ left: `${target.at}%` }} />}
        </div>
        {rows.map((r, i) => (
          <div key={`${r.name}-${i}`} className="relative grid grid-cols-[minmax(0,6.5em)_minmax(0,1fr)] items-center gap-x-3 py-1">
            <span className="truncate text-foreground" title={r.name}>{r.name}</span>
            <div className="relative h-5">
              <span aria-hidden className={`absolute inset-y-0.5 rounded-l-[4px] ${r.over ? 'bg-[var(--element-status-todo)]/45' : 'rounded-r-[4px] bg-[var(--accent-default)]'}`}
                style={{ left: `${r.left}%`, width: `${r.width}%` }} />
              {r.over && (
                <span aria-hidden className="absolute inset-y-0.5 rounded-r-[4px] bg-[var(--status-danger)]" style={{ left: `${r.over.left}%`, width: `${r.over.width}%` }} />
              )}
              <span className="sr-only">{formatMonthDay(r.start)} – {formatMonthDay(r.end)}</span>
              {r.over && (
                <span className="absolute inset-y-0 flex items-center whitespace-nowrap font-medium tabular-nums text-[var(--status-danger)]"
                  style={r.over.left + r.over.width > 72 ? { right: `${100 - r.left + 1.5}%` } : { left: `${r.over.left + r.over.width + 1.5}%` }}>
                  {r.over.days === 1 ? t('1 day late') : t('{n} days late', { n: r.over.days })}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      {target && (
        <figcaption className="pt-1 text-right text-[11px] tabular-nums text-muted-foreground">
          {spec.target!.label ? `${spec.target!.label} ` : ''}{formatMonthDay(spec.target!.date)}
        </figcaption>
      )}
    </figure>
  );
}
