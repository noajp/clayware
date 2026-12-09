'use client';

import { useCallback, useState } from 'react';
import type { ElementWithDetails } from '@/types/database';
import { ElementStatusMark, useElementStatusName } from '@/Function/shared/ElementStatusMark';
import { getElementProgress } from '@/Function/shared/ElementProgressMark';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { CellText } from '@/Function/property/CustomColumnCell';
import { formatDateShort } from '@/Function/shared/listTable/shared';
import { isOverdue } from '@/Function/shared/dateUtils';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { useI18n } from '@/Function/i18n/I18nProvider';

// =============================================================
// A Portfolio's Objects, opened in place: each Object row of the Overview
// folds down to its Elements — the ones homed in it and the ones only
// linked to it (element_objects) — so the work under the Portfolio reads
// without leaving the page. Which Objects are open is kept in this
// browser, per Portfolio.
// =============================================================

const storageKey = (portfolioId: string) => `clayware.portfolio.open-objects.${portfolioId}`;

function readOpen(portfolioId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(storageKey(portfolioId));
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch { /* private window, or unreadable */ }
  return new Set();
}

/** The Objects open on this Portfolio's page, kept across visits. */
export function useOpenObjects(portfolioId: string): { isOpen: (objectId: string) => boolean; toggle: (objectId: string) => void } {
  const [state, setState] = useState(() => ({ id: portfolioId, open: readOpen(portfolioId) }));
  // Another Portfolio opens with its own set.
  const current = state.id === portfolioId ? state : { id: portfolioId, open: readOpen(portfolioId) };
  if (current !== state) setState(current);
  const toggle = useCallback((objectId: string) => setState((prev) => {
    const next = new Set(prev.open);
    if (next.has(objectId)) next.delete(objectId); else next.add(objectId);
    try { window.localStorage.setItem(storageKey(prev.id), JSON.stringify([...next])); } catch { /* private window */ }
    return { id: prev.id, open: next };
  }), []);
  return { isOpen: (objectId) => current.open.has(objectId), toggle };
}

/** The fold mark in the gutter left of an Object row. */
export function ObjectFoldButton({ open, name, onToggle }: { open: boolean; name: string; onToggle: () => void }) {
  const { t } = useI18n();
  const label = t(open ? 'Hide the Elements of {name}' : 'Show the Elements of {name}', { name });
  return (
    <button type="button" aria-expanded={open} aria-label={label} title={label}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      className="absolute -left-6 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted/40 hover:text-foreground">
      <DisclosureTriangle open={open} />
    </button>
  );
}

/** An Object's Elements under its row: Status, name, who holds it and when
 *  it is due, in the Object row's own columns. */
export function ObjectElementRows({ elements, shows, onOpenElement }: {
  elements: ElementWithDetails[];
  /** The section's Display choice, so the columns line up with the Object rows. */
  shows: (column: string) => boolean;
  onOpenElement?: (elementId: string) => void;
}) {
  const { t, locale } = useI18n();
  const statusName = useElementStatusName();
  if (elements.length === 0) {
    return <p className="py-1.5 pl-8 text-[12px] text-muted-foreground">{t('No Elements yet.')}</p>;
  }
  return (
    <ul aria-label={t('Elements')}>
      {elements.map((el) => {
        const closed = el.status === 'done' || el.status === 'cancelled';
        const due = el.due_date ? el.due_date.slice(0, 10) : null;
        const late = !!due && isOverdue(due, closed);
        const holders = (el.assignees ?? []).map((a) => a.worker).filter((w) => !!w);
        const first = holders[0];
        return (
          <li key={el.id}>
            <button type="button" onClick={() => onOpenElement?.(el.id)} disabled={!onOpenElement}
              // Same columns and thresholds as the Object row above it, so a
              // due date sits under the Object's due date and the holder
              // under its Lead. Indented to the Object's name.
              className="@container flex w-full items-center gap-2 rounded-md py-0.5 pl-8 pr-2 text-left min-h-8 transition-colors hover:bg-muted/40 disabled:cursor-default disabled:hover:bg-transparent">
              <span className="flex size-4 shrink-0 items-center justify-center" title={t('Status: {value}', { value: statusName(el) })}>
                <ElementStatusMark status={el.status} statusId={el.status_id} progress={getElementProgress(el)} size={14} />
              </span>
              <span className={`flex min-w-[7.5rem] flex-1 items-center gap-1.5 truncate text-[13px] ${closed ? 'text-muted-foreground' : 'text-foreground'}`}>
                {el.icon && <ItemIcon icon={el.icon} color={el.color} size={14} />}
                <span className="truncate" title={el.title}>{el.title}</span>
              </span>
              {shows('type') && <span className="w-20 shrink-0 @max-[620px]:hidden" />}
              {shows('due') && (
                <span className="w-24 shrink-0 @max-[530px]:hidden">
                  {due && (
                    <span className={`inline-flex max-w-full px-2 text-[13px] leading-5 ${late ? 'text-[var(--status-danger)]' : 'text-muted-foreground'}`}>
                      <CellText>{formatDateShort(due, locale)}</CellText>
                    </span>
                  )}
                </span>
              )}
              {shows('lead') && (
                <span className="w-28 shrink-0 @max-[420px]:hidden">
                  {first && (
                    <span className="inline-flex max-w-full items-center gap-1.5 px-2 text-[13px] leading-5 text-muted-foreground">
                      <WorkerAvatar worker={first} size={16} />
                      <CellText>{first.name}</CellText>
                      {holders.length > 1 && <span className="shrink-0 tabular-nums">+{holders.length - 1}</span>}
                    </span>
                  )}
                </span>
              )}
              {shows('progress') && <span className="w-24 shrink-0 @max-[260px]:hidden" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
