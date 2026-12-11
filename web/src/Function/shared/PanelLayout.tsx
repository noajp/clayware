'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { ButtonAppearanceProvider } from '@/ui/button';
import { ActionsButton, MORE_BUTTON, type ActionItem } from '@/Function/shared/ActionMenus';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { SidebarReveal } from '@/Function/shared/SidebarReveal';

// The list a screen keeps inside its main island (Inbox, AI, Note): a title
// row that stays put, and under it the body that scrolls — so the scrollbar
// starts below the title. The groups in a body (Pinned, a folder) fold, and
// a group may carry a "…" menu of its own.

/** The panel: header over a scrolling body; fills the island's column. */
export function Panel({ label, children }: { label: string; children: ReactNode }) {
  return <section aria-label={label} className="flex min-h-0 flex-1 flex-col">{children}</section>;
}

/** The title row, level with the other pages' 50px headers: the title at
 *  the left, a count beside it, actions at the right. */
export function PanelHeader({ title, count, actions }: { title?: string; count?: number; actions?: ReactNode }) {
  return (
    <header className="gloss-bar flex h-12 shrink-0 items-center gap-1.5 bg-card pl-3.5 pr-3">
      <SidebarReveal />
      {title && <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>}
      {count ? (
        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-[var(--surface-muted)] px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
          {count}
        </span>
      ) : null}
      <div className="flex-1" />
      {actions && <ButtonAppearanceProvider appearance="navigation">{actions}</ButtonAppearanceProvider>}
    </header>
  );
}

/** What scrolls under the header: without a bar, as every sidebar does. */
export function PanelBody({ children }: { children: ReactNode }) {
  return <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 pb-3 pt-1.5">{children}</div>;
}

/** A group in the body, headed as a sidebar's sections are: its name (a fold
 *  toggle), its own buttons at the right ("+" to add to it), and, on hover,
 *  its "…". */
export function PanelGroup({ title, count, open, onToggle, menu, actions, children }: {
  title: string;
  /** How many it holds, beside the name. */
  count?: number;
  open: boolean;
  onToggle: () => void;
  /** The group's "…" items. */
  menu?: ActionItem[];
  /** Buttons that stay in the heading's right end (PanelGroupButton). */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mt-3.5">
      <div className="group/srow mb-1 flex h-6 items-center gap-1 pr-1">
        <button type="button" onClick={onToggle} aria-expanded={open}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground">
          <span className="truncate">{title}</span>
          {count ? <span className="tabular-nums">{count}</span> : null}
          <DisclosureTriangle open={open} />
        </button>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {actions}
          {menu && <ActionsButton onRow align="end" items={menu} label={title} />}
        </div>
      </div>
      {open && <div className="space-y-0.5">{children}</div>}
    </div>
  );
}

/** A button in a group's heading: "+", a magnifier. */
export function PanelGroupButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={pressed}
      className={`${MORE_BUTTON} ${pressed ? 'bg-[var(--surface-strong)] text-foreground' : ''}`}>{children}</button>
  );
}

/** What a group says in place of rows. */
export function PanelNote({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-[12px] text-muted-foreground/70">{children}</p>;
}

/** The ids a person pinned in one list, kept in this browser. */
export function usePinned(key: string) {
  const storageKey = `clayware:pinned:${key}`;
  const [pinned, setPinned] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const toggle = useCallback((id: string) => {
    setPinned((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* kept for this session */ }
      return next;
    });
  }, [storageKey]);
  return { pinned, isPinned: (id: string) => pinned.includes(id), toggle };
}

/** A search box at the top of the body, shown once Search is pressed. */
export function PanelSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
      onKeyDown={(e) => { if (e.key === 'Escape') onChange(''); }}
      className="mb-1 h-7 w-full rounded-md bg-muted/50 px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:bg-muted/70" />
  );
}
