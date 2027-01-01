'use client';

import { useMemo } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { openInApp } from '@/Function/shared/appNavigation';
import { attentionItems, type AttentionItem } from '@/Function/shared/attention';
import { toDateOnlyString } from '@/Function/shared/dateUtils';
import { useOptionalExplorerData } from '@/Function/shared/ExplorerDataContext';
import { useNotifications } from '@/hooks/notificationData';
import { useObjectDependencies } from '@/hooks/objectDependencyData';
import { useCurrentUserId } from '@/providers/authContext';

// What an empty conversation opens on: what is worth a look in this Space
// now, one row each. A row asks the Agent about it; an approval opens the
// Inbox, where it is decided. With nothing to show, the questions people
// start with stand in its place.

const DOT: Record<AttentionItem['kind'], string> = {
  clash: 'bg-[var(--status-danger)]',
  overdue: 'bg-[var(--status-danger)]',
  approval: 'bg-[var(--element-status-review)]',
  review: 'bg-[var(--element-status-review)]',
  decide: 'bg-[var(--accent-default)]',
};

const STARTERS = [
  { label: 'Review what is due', prompt: 'Summarize my overdue Elements and the ones due this week.' },
  { label: 'Check Portfolio progress', prompt: 'Summarize current progress and blockers across our Portfolios.' },
  { label: 'Plan today', prompt: 'Suggest a focused plan for what I should tackle today.' },
] as const;

const ROW = '-mx-2 flex w-[calc(100%+16px)] min-w-0 items-center gap-2.5 rounded-md px-2 text-left transition-colors hover:bg-[var(--surface-strong)]';

export function AttentionList({ compact, disabled, onAsk }: {
  compact: boolean;
  /** The Agent cannot be asked here: the rows say what they say. */
  disabled?: boolean;
  onAsk: (text: string) => void;
}) {
  const { t } = useI18n();
  const userId = useCurrentUserId();
  const data = useOptionalExplorerData();
  const { notifications } = useNotifications(userId);
  const objects = useMemo(() => data?.objects ?? [], [data]);
  const ids = useMemo(() => objects.map((o) => o.id), [objects]);
  const { data: dependencies } = useObjectDependencies(ids);

  const items = useMemo(() => {
    const names = new Map(objects.flatMap((o) => (o.elements ?? []).map((e) => [e.id, e.title] as const)));
    const approvals = notifications
      .filter((n) => n.kind === 'approval_requested' && !n.is_read && !n.is_archived)
      .map((n) => ({ id: n.id, title: (n.element_id && names.get(n.element_id)) || n.title }));
    return attentionItems({ objects, dependencies, approvals, today: toDateOnlyString(new Date()) });
  }, [objects, dependencies, notifications]);

  const note = (i: AttentionItem) => {
    if (i.kind === 'clash' || i.kind === 'overdue') return i.days === 1 ? t('1 day late') : t('{n} days late', { n: i.days });
    if (i.kind === 'approval') return t('Awaiting approval');
    return i.kind === 'review' ? t('Needs a check') : t('This week');
  };
  const question = (i: AttentionItem) => {
    if (i.kind === 'clash') return t('“{name}” runs {n} days into “{next}”. What is holding it up, and how do we make the dates hold?', { name: i.title, next: i.waiting, n: i.days });
    if (i.kind === 'overdue') return t('“{name}” is {n} days late. What is holding it up, and what should happen next?', { name: i.title, n: i.days });
    if (i.kind === 'review') return t('What should I check in “{name}” before it is done?', { name: i.title });
    return t('Help me settle “{name}”: what are the options, and which do you recommend?', { name: i.title });
  };
  const size = compact ? 'min-h-8 py-1 text-[13px]' : 'min-h-9 py-1.5 text-[14px]';

  return (
    <div className="w-full">
      <h2 className={`pb-1 font-medium text-muted-foreground ${compact ? 'text-[12px]' : 'text-[13px]'}`}>
        {items.length ? t('Worth a look now') : t('Ask about')}
      </h2>
      <ul>
        {items.map((i) => (
          <li key={`${i.kind}-${i.id}`}>
            <button type="button" disabled={disabled && i.kind !== 'approval'} className={`${ROW} ${size}`}
              onClick={() => (i.kind === 'approval' ? openInApp('inbox') : onAsk(question(i)))}>
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${DOT[i.kind]}`} />
              <span className="min-w-0 flex-1 truncate text-foreground">{i.title}</span>
              <span className={`shrink-0 tabular-nums ${compact ? 'text-[12px]' : 'text-[13px]'} ${i.kind === 'clash' || i.kind === 'overdue' ? 'text-[var(--status-danger)]' : 'text-muted-foreground'}`}>{note(i)}</span>
            </button>
          </li>
        ))}
        {!items.length && STARTERS.map((s) => (
          <li key={s.label}>
            <button type="button" disabled={disabled} className={`${ROW} ${size} text-foreground`} onClick={() => onAsk(t(s.prompt))}>{t(s.label)}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
