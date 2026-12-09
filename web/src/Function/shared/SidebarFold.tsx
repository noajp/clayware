'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';

const read = (key: string, byDefault: boolean) => { try { const kept = window.localStorage.getItem(key); return kept === null ? byDefault : kept !== '0'; } catch { return byDefault; } };

/** A sidebar section that folds under its heading ("Following ▾",
 *  "Archived ▾"): the heading names it and folds it; open by default unless the
 *  section says otherwise, and each remembers whether it was folded. Beside
 *  the triangle may stand how many it holds. The heading's right end holds
 *  the section's own buttons ("+" to add to it, "…"); `rootProps` lets the
 *  whole section take drops (a notebook dragged into a Note folder). */
export function SidebarFold({ id, label, count, actions, defaultOpen = true, reveal = false, rootProps, className = '', children }: {
  id: string;
  label: string;
  /** How many the section holds, after the triangle. */
  count?: number;
  actions?: ReactNode;
  defaultOpen?: boolean;
  /** Opens it while true: what is inside is being named. */
  reveal?: boolean;
  rootProps?: Omit<ComponentProps<'div'>, 'className' | 'children'>;
  className?: string;
  children: ReactNode;
}) {
  const key = `clayware:sidebar-fold:${id}`;
  const [open, setOpen] = useState(() => typeof window === 'undefined' ? defaultOpen : read(key, defaultOpen));
  if (reveal && !open) setOpen(true);
  const toggle = () => setOpen((o) => {
    try { window.localStorage.setItem(key, o ? '0' : '1'); } catch { /* the choice lasts this visit */ }
    return !o;
  });
  return (
    <div {...rootProps} className={`group/sfold mt-3.5 first:mt-1 ${className}`}>
      <div className="mb-1 flex h-6 items-center gap-1 pr-1">
        <button type="button" onClick={toggle} aria-expanded={open} title={label}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground">
          <span className="truncate">{label}</span>
          <DisclosureTriangle open={open} />
          {count !== undefined && <span className="shrink-0 tabular-nums text-muted-foreground/70">{count}</span>}
        </button>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</div>}
      </div>
      {open && <div className="space-y-0.5">{children}</div>}
    </div>
  );
}
