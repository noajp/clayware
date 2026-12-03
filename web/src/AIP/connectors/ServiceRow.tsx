'use client';

import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from '@/ui/icons';
import { SETTINGS_ISLAND } from '@/shared/designTokens';
import { cn } from '@/lib/utils';
import { IntegrationIcon } from './IntegrationDetailDialog';

export type ServiceRowTone = 'warning' | 'danger' | 'muted';

const TONES: Record<ServiceRowTone, string> = {
  warning: 'text-[var(--status-warning)]',
  danger: 'text-[var(--status-danger)]',
  muted: 'text-muted-foreground',
};

/** A titled group of services on Settings › Connectors, as one island. */
export function ServiceGroup({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[12px] font-medium text-muted-foreground">{title}</h2>
      <div className={`${SETTINGS_ISLAND} divide-y divide-[var(--border-subtle)] overflow-hidden`}>{children}</div>
      {note && <p className="mt-1.5 px-1 text-[12px] leading-4 text-muted-foreground">{note}</p>}
    </section>
  );
}

/** One service: its logo, its name, one line about it, and at the right what
 *  pressing the row does ("Connect", "View"). A connection in trouble says so
 *  in words before that. */
export function ServiceRow({ name, icon, detail, status, action, expanded, onOpen }: {
  name: string;
  /** The service's logo; null falls back to its first letter. */
  icon: string | null;
  detail?: string | null;
  /** Only what needs saying: a service that works says nothing. */
  status?: { label: string; tone: ServiceRowTone } | null;
  /** The row's verb. Without one the row ends in a chevron. */
  action?: string;
  /** For a row that opens something beneath it. */
  expanded?: boolean;
  onOpen: () => void;
}) {
  return (
    <button type="button" onClick={onOpen} aria-expanded={expanded}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)]">
      <IntegrationIcon name={name} icon={icon} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-foreground">{name}</span>
        {detail && <span className={cn('block truncate text-[12px] text-muted-foreground', status && 'max-sm:hidden')} title={detail}>{detail}</span>}
        {/* On a phone the status takes the second line. */}
        {status && <span className={cn('block truncate text-[12px] sm:hidden', TONES[status.tone])}>{status.label}</span>}
      </span>
      {status && <span className={cn('max-w-[45%] shrink-0 truncate text-[12px] max-sm:hidden', TONES[status.tone])}>{status.label}</span>}
      {action
        ? <span className="shrink-0 pl-1 text-[13px] font-medium text-[var(--accent-text)]">{action}</span>
        : expanded !== undefined
          ? <ChevronDown size={14} aria-hidden="true" className={cn('shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
          : <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />}
    </button>
  );
}
