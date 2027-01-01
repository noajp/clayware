'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { AlertCircle, Check, ChevronDown, ClayMark, Search } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { cn } from '@/lib/utils';

// The Agent at work, as a chain of steps: each step's icon, what it did, what it
// was about in mono, and how much came back at the right. The icons stand in
// one column with the title's, with no line between them. The step under way
// is in full strength; finished ones fall back to muted. The working line under them carries the time.
// Once the answer begins the chain folds to its one-line title, so the answer
// is the thing to read; it opens again on a click, and a step with detail
// opens to show it. The anatomy follows Sakani UI's Chain of Thought (MIT),
// drawn with the app's own tokens.

export type ThinkingStep = {
  key: string;
  /** What the step did, e.g. "Searched the web". */
  primary: ReactNode;
  /** What it was about: a query, a title, a file. */
  secondary?: ReactNode;
  /** How much came back, e.g. "12 rows". */
  count?: ReactNode;
  icon?: ReactNode;
  status: 'running' | 'success' | 'error';
  /** Shown under the step when it is opened (arguments, result). */
  detail?: ReactNode;
};

export function ThinkingTrace({ working, steps = [], seconds: kept, progress, defaultOpen = false, failures, title, footer, className }: {
  working: boolean;
  steps?: ThinkingStep[];
  /** How long it took, where the host knows; otherwise measured here. */
  seconds?: number;
  /** Optional live progress note from thinking.display:'updates' (CUX-07). */
  progress?: string | null;
  /** Open from the start, whether or not it is at work. */
  defaultOpen?: boolean;
  /** The failures the title names, where the host knows better than the
   *  steps' marks (a failed call retried until it worked no longer stands). */
  failures?: number;
  /** What the finished work came to, in the title's place ("Checked 10 Objects");
   *  otherwise the title counts the tools used. */
  title?: string | null;
  /** Shown under the steps when they are open, e.g. a link to the full record. */
  footer?: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  const id = useId();
  // Null until someone opens or folds it by hand: until then it follows the work.
  const [manual, setManual] = useState<boolean | null>(defaultOpen || null);
  const [openStep, setOpenStep] = useState<string | null>(null);
  // Steps that were there from the start are not new: only arrivals animate.
  const [known] = useState(() => new Set(steps.map((s) => s.key)));
  const measured = useWorkedSeconds(working);
  const seconds = kept ?? measured;

  if (!working && steps.length === 0) return null;
  const expanded = steps.length > 0 && (manual ?? working);
  const failed = failures ?? steps.filter((s) => s.status === 'error').length;
  // The Agent's mark divides over the calls running side by side.
  const cells = working ? steps.filter((s) => s.status === 'running').length : 1;
  const workingLine = <WorkingLine working={working} seconds={seconds} progress={progress} cells={cells} />;
  if (steps.length === 0) return <div className={cn('text-[13px] leading-5', className)}>{workingLine}</div>;

  return (
    <div className={cn('min-w-0 text-[13px] leading-5', className)}>
      <button type="button" aria-expanded={expanded} aria-controls={`${id}-trace`} onClick={() => setManual(!expanded)}
        className="group/cot -mx-1.5 flex min-h-6 max-w-full items-center gap-2 rounded-md px-1.5 text-left font-medium text-foreground transition-colors hover:bg-[var(--surface-strong)]">
        <ClayMark size={16} working={working} cells={cells} className="text-foreground" />
        <span className={cn('min-w-0 truncate', !working && title && 'font-normal text-muted-foreground')}>{!working && title ? title : steps.length === 1 ? t('Used 1 tool') : t('Used {n} tools', { n: steps.length })}</span>
        {!expanded && !(!working && title) && seconds != null && <span className="shrink-0 font-normal tabular-nums text-muted-foreground">{t('{n}s', { n: seconds })}</span>}
        {failed > 0 && <span className="shrink-0 font-normal text-[var(--status-danger)]">{t('{n} failed', { n: failed })}</span>}
        <ChevronDown size={12} aria-hidden="true" className={cn('shrink-0 text-muted-foreground transition-transform duration-300', !expanded && '-rotate-90')} />
      </button>

      <div id={`${id}-trace`} inert={!expanded}
        className={cn('grid transition-[grid-template-rows,opacity]', expanded ? 'grid-rows-[1fr] opacity-100 duration-[420ms] ease-[cubic-bezier(0.16,1,0.3,1)]' : 'grid-rows-[0fr] opacity-0 duration-[240ms]')}>
        <div className="min-h-0 overflow-hidden">
          <ol className="space-y-0.5 pt-1">
            {steps.map((step) => (
              <Step key={step.key} step={step} arriving={!known.has(step.key)}
                open={openStep === step.key}
                onToggle={step.detail != null ? () => setOpenStep(openStep === step.key ? null : step.key) : undefined} />
            ))}
          </ol>
          <div className="pt-0.5">{workingLine}</div>
          {footer}
        </div>
      </div>
    </div>
  );
}

function Step({ step, arriving, open, onToggle }: {
  step: ThinkingStep; arriving: boolean; open: boolean; onToggle?: () => void;
}) {
  const { t } = useI18n();
  const active = step.status === 'running';
  const error = step.status === 'error';
  const row = (
    <>
      <span aria-hidden="true" className={cn(
        'grid size-4 shrink-0 place-items-center [&>svg]:size-4',
        error ? 'text-[var(--status-danger)]' : active ? 'text-foreground' : 'text-muted-foreground',
        active && 'cot-beat', arriving && 'cot-land',
      )}>{error ? <AlertCircle /> : step.icon ?? <Search />}</span>
      <span className="sr-only">{t(active ? 'In progress' : error ? 'Failed' : 'Done')}: </span>
      <span className={cn('shrink-0 font-medium', error ? 'text-[var(--status-danger)]' : active ? 'text-foreground' : 'text-muted-foreground', arriving && 'cot-write')}>{step.primary}</span>
      {step.secondary != null && (
        <span dir="auto" className={cn('min-w-0 truncate font-mono text-[12px] text-muted-foreground', arriving && 'cot-write')}>{step.secondary}</span>
      )}
      {step.count != null && <span className={cn('ml-auto shrink-0 pl-2 text-[12px] tabular-nums text-muted-foreground', arriving && 'animate-fade-in')}>{step.count}</span>}
    </>
  );
  return (
    <li aria-current={active ? 'step' : undefined} className={cn('min-w-0', arriving && 'animate-fade-in')}>
      {onToggle ? (
        <button type="button" aria-expanded={open} onClick={onToggle}
          className="-mx-1 flex min-h-6 w-[calc(100%+8px)] min-w-0 items-center gap-2 rounded-md px-1 text-left transition-colors hover:bg-[var(--surface-strong)]">{row}</button>
      ) : <div className="flex min-h-6 min-w-0 items-center gap-2">{row}</div>}
      {open && step.detail != null && <div className="pb-1 pl-6 pt-1 animate-fade-in">{step.detail}</div>}
    </li>
  );
}

/** Under the steps: The Agent's mark at work and "Thinking…" with light sweeping across it, then
 *  a check and how long it took. The ticking time is not announced. */
function WorkingLine({ working, seconds, progress, cells = 1 }: { working: boolean; seconds: number | null; progress?: string | null; cells?: number }) {
  const { t } = useI18n();
  if (!working && seconds == null) return null;
  return (
    <div className="flex min-h-6 items-center gap-2 text-muted-foreground">
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
        {working ? <ClayMark size={16} working cells={cells} className="text-foreground" /> : <Check size={14} strokeWidth={2.5} className="animate-scale-in" />}
      </span>
      <span role="status" className="min-w-0 truncate">
        {working ? <span className="animate-shimmer">{progress || t('Thinking…')}</span> : t('Thought for {n}s', { n: seconds! })}
      </span>
      {working && seconds != null && <span aria-hidden="true" className="shrink-0 text-[12px] tabular-nums">{t('{n}s', { n: seconds })}</span>}
    </div>
  );
}

/** Whole seconds a stretch of work took so far, and then in all. Null before
 *  the first second, and for work this view never saw (a kept turn has no timing). */
function useWorkedSeconds(working: boolean): number | null {
  const [seconds, setSeconds] = useState<number | null>(null);
  useEffect(() => {
    if (!working) return;
    const start = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.max(1, Math.round((Date.now() - start) / 1000))), 500);
    return () => window.clearInterval(timer);
  }, [working]);
  return seconds;
}
