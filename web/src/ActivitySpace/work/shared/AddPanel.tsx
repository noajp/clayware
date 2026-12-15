'use client';

import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Plus, Search } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Checkbox } from '@/ui/checkbox';
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog';
import { useI18n } from '@/Function/i18n/I18nProvider';

export interface AddPanelItem {
  id: string;
  name: string;
  icon: ReactNode;
  /** Where else it is, or what it holds. */
  meta?: string;
}

/** From this many rows the list keeps one height, so a search does not move the panel. */
const STEADY_ROWS = 8;

// A row is as tall as a list's (ListTable), and named in the same weight.

/**
 * The card a section's "+" opens: what can be in it, each with a tick box. A
 * tick adds it and clearing one takes it out, saved at once. What is in it
 * already is listed first, in the order it opened with, so a row never moves
 * under the pointer. The last line makes a new one, on its create card.
 */
export function AddPanel({ title, searchLabel, emptyLabel, create, items, selectedIds, error, onToggle, onClose }: {
  title: string;
  searchLabel: string;
  /** Shown when nothing matches the search. */
  emptyLabel: string;
  /** Makes a new one; left out, nothing is made here. */
  create?: { label: string; onCreate: () => void };
  items: readonly AddPanelItem[];
  selectedIds: ReadonlySet<string>;
  error?: string | null;
  onToggle: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [firstIn] = useState<ReadonlySet<string>>(() => new Set(selectedIds));
  // Radix gives focus back to a trigger; this is opened without one.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null));
  const listRef = useRef<HTMLDivElement | null>(null);

  const q = query.trim().toLowerCase();
  const matching = items.filter((i) => !q || i.name.toLowerCase().includes(q));
  const rows = [...matching.filter((i) => firstIn.has(i.id)), ...matching.filter((i) => !firstIn.has(i.id))];
  const picked = items.filter((i) => selectedIds.has(i.id)).length;

  // Arrow keys walk from the search through the tick boxes and back.
  const walk = (e: KeyboardEvent) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.nativeEvent.isComposing) return;
    const boxes = [...(listRef.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    const at = boxes.indexOf(document.activeElement as HTMLInputElement);
    if (at === -1 && e.key === 'ArrowUp') return;
    e.preventDefault();
    if (at === 0 && e.key === 'ArrowUp') document.getElementById('add-panel-search')?.focus();
    else boxes[e.key === 'ArrowDown' ? Math.min(at + 1, boxes.length - 1) : at - 1]?.focus();
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined} onKeyDown={walk}
        onCloseAutoFocus={(e) => { e.preventDefault(); opener?.focus(); }}
        className="flex max-h-[calc(100dvh-4rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[480px]">
        <DialogTitle className="px-4 pb-2 pr-12 pt-4 text-[15px] leading-5">{title}</DialogTitle>
        {/* The first control, so the dialog focuses it on opening. */}
        <label className="mx-4 mb-2 mt-1 flex h-8 shrink-0 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--surface-muted)] px-3 text-muted-foreground focus-within:border-[var(--border-strong)]">
          <Search size={14} className="shrink-0" />
          <input id="add-panel-search" value={query} onChange={(e) => setQuery(e.target.value)}
            aria-label={searchLabel} placeholder={searchLabel}
            className="min-w-0 flex-1 bg-transparent text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground" />
        </label>
        <div ref={listRef} role="group" aria-label={title}
          className={`min-h-0 overflow-y-auto overscroll-contain p-2 ${items.length >= STEADY_ROWS ? 'h-[23rem]' : ''}`}>
          {rows.length === 0 && <p className="px-2 py-2 text-[13px] text-muted-foreground">{emptyLabel}</p>}
          {rows.map((i) => (
            <label key={i.id} className="flex h-11.5 cursor-pointer items-center gap-3 rounded-lg px-2.5 text-[13px] transition-colors hover:bg-[var(--surface-strong)] focus-within:bg-[var(--surface-strong)]">
              <Checkbox checked={selectedIds.has(i.id)} onChange={() => onToggle(i.id)} />
              <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">{i.icon}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground" title={i.name}>{i.name}</span>
              {i.meta && <span className="max-w-[40%] truncate text-[12px] text-muted-foreground">{i.meta}</span>}
            </label>
          ))}
        </div>
        {error && <p role="alert" className="px-4 pb-2 text-[12px] text-[var(--status-danger)]">{error}</p>}
        <div className="flex items-center gap-2 border-t border-[var(--border-default)] px-2 py-2">
          {create && <Button variant="ghost" size="sm" onClick={create.onCreate}><Plus size={14} />{create.label}</Button>}
          <span className="ml-auto text-[12px] tabular-nums text-muted-foreground" aria-live="polite">{t('{n} selected', { n: picked })}</span>
          <Button variant="secondary" size="sm" onClick={onClose}>{t('Done')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
