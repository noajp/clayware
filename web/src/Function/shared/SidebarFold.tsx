'use client';

import { useState, type ReactNode } from 'react';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';

const read = (key: string) => { try { return window.localStorage.getItem(key) !== '0'; } catch { return true; } };

/** A sidebar section that folds under its heading ("Follow ▾", "Your
 *  Domain ▾"): the heading names it and folds it; open by default, and each
 *  section remembers whether it was folded. The heading's right end holds
 *  the section's own buttons ("+" to add to it). */
export function SidebarFold({ id, label, actions, children }: { id: string; label: string; actions?: ReactNode; children: ReactNode }) {
  const key = `clayware:sidebar-fold:${id}`;
  const [open, setOpen] = useState(() => typeof window === 'undefined' ? true : read(key));
  const toggle = () => setOpen((o) => {
    try { window.localStorage.setItem(key, o ? '0' : '1'); } catch { /* the choice lasts this visit */ }
    return !o;
  });
  return (
    <div className="mt-3.5 first:mt-1">
      <div className="mb-1 flex h-6 items-center gap-1 pr-1">
        <button type="button" onClick={toggle} aria-expanded={open}
          className="flex h-6 min-w-0 items-center gap-1.5 rounded-[5px] px-2 text-[11.5px] font-medium text-muted-foreground/85 transition-colors hover:text-foreground">
          <span className="truncate">{label}</span>
          <DisclosureTriangle open={open} />
        </button>
        {actions && <div className="ml-auto flex shrink-0 items-center gap-0.5">{actions}</div>}
      </div>
      {open && <div className="space-y-0.5">{children}</div>}
    </div>
  );
}
