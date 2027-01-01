'use client';

import { useState } from 'react';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { Button } from '@/ui/button';
import { cn } from '@/lib/utils';
import type { ChatPlanStep } from './useClaywareCopilot';

const FOLD_AT = 5;

/**
 * Shared task plan card (CUX-06 / CUX-20): displays `record_plan` steps with
 * Clayware's own ElementProgressMark and `done/total` counter. Rendered pinned
 * above the composer while streaming, beneath the assistant message when
 * settled, and above the work trace in Element `AgentRunPanel`.
 */
export function ChatPlan({
  steps,
  pinned = false,
  onSaveAsElements,
}: {
  steps: readonly ChatPlanStep[];
  pinned?: boolean;
  /** Optional chat action: asks the Agent to save these steps as Elements. */
  onSaveAsElements?: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!steps.length) return null;
  const done = steps.filter((s) => s.status === 'done').length;
  const total = steps.length;
  const visible = expanded ? steps : steps.slice(0, FOLD_AT);
  return (
    <section
      aria-label={t('Plan')}
      className={cn(
        'rounded-md border border-[var(--border-subtle)] bg-card px-3.5 py-2.5',
        pinned && 'mb-2 shadow-sm',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-[12px] font-medium text-foreground">{t('Plan')}</span>
        <span className="text-[12px] tabular-nums text-muted-foreground">{done}/{total}</span>
        <div className="flex-1" />
        {onSaveAsElements && (
          <Button type="button" size="xs" variant="ghost" onClick={onSaveAsElements}>
            {t('Save as Elements')}
          </Button>
        )}
      </div>
      <ul className="mt-1.5 space-y-0.5">
        {visible.map((step, i) => (
          <li key={`${step.title}-${i}`} className="flex min-w-0 items-center gap-2 py-0.5 text-[13px]">
            <span className="inline-flex w-4 shrink-0 justify-center">
              <ElementProgressMark
                status={step.status}
                progress={step.status === 'in_progress' ? 50 : step.status === 'done' ? 100 : 0}
                size={14}
              />
            </span>
            <span className={cn('min-w-0 truncate', step.status === 'done' ? 'text-muted-foreground' : 'text-foreground')}>
              {step.title}
            </span>
          </li>
        ))}
      </ul>
      {total > FOLD_AT && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 pl-6 text-[12px] text-muted-foreground hover:text-foreground"
        >
          {expanded ? t('Show fewer') : t('Show all {count}', { count: total })}
        </button>
      )}
    </section>
  );
}
