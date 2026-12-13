'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';

// A page's views as a strip of pill tabs under its header — the same strip
// as an Object's (TabBar), for pages whose tabs are fixed: no
// reordering, adding or closing. Given a `renameKey`, a tab's name is the
// person's to change: a double-click edits it in place, an empty name goes
// back to the view's own. Kept in this browser, per kind of page.

const labelsKey = (key: string) => `clayware.tabLabels.${key}`;
function readLabels(key: string | undefined): Record<string, string> {
  if (!key || typeof window === 'undefined') return {};
  try { return JSON.parse(window.localStorage.getItem(labelsKey(key)) ?? '{}') as Record<string, string>; } catch { return {}; }
}

/** A view that is not the open one: a pill drawn by a fine ring in the
 *  border colour. The open one is the filled `secondary` pill. */
export const VIEW_TAB_REST = 'ring-1 ring-inset ring-[var(--border-default)]';
/** A page's tabs take the md step (32px, 13px type): they name the page's
 *  views, so they stand a step above the toolbar's controls. */
export const VIEW_TAB_SIZE = 'md' as const;

export function ViewTabs<T extends string>({ tabs, active, onSelect, label, actions, renameKey }: {
  /** The views, by name only: a tab carries no icon. */
  tabs: readonly { id: T; label: string }[];
  active: T;
  onSelect: (id: T) => void;
  /** What the tabs choose between, for assistive tech. */
  label: string;
  /** Page chrome that belongs on the tabs' own line, at its right end. */
  actions?: React.ReactNode;
  /** Makes the tabs' names editable, kept under this key. */
  renameKey?: string;
}) {
  const { t } = useI18n();
  const [labels, setLabels] = useState<Record<string, string>>(() => readLabels(renameKey));
  const [editing, setEditing] = useState<T | null>(null);
  const save = (id: T, name: string) => {
    setEditing(null);
    if (!renameKey) return;
    const next = { ...labels };
    if (name.trim()) next[id] = name.trim(); else delete next[id];
    setLabels(next);
    try { window.localStorage.setItem(labelsKey(renameKey), JSON.stringify(next)); } catch { /* private window: this visit only */ }
  };
  return (
    // On a narrow window the strip scrolls sideways rather than cutting a
    // view off; each tab keeps its width.
    <div role="tablist" aria-label={label} className="no-scrollbar flex select-none shrink-0 items-center gap-1.5 overflow-x-auto bg-transparent py-2 pl-[19px] pr-4">
      {tabs.map((v) => {
        const isActive = active === v.id;
        const name = labels[v.id] ?? t(v.label);
        if (editing === v.id) {
          return (
            <input key={v.id} autoFocus defaultValue={name} aria-label={t('Tab name')}
              className="h-8 w-32 shrink-0 rounded-full bg-[var(--surface-strong)] px-3 text-[13px] text-foreground outline-none ring-1 ring-inset ring-[var(--border-strong)]"
              onBlur={(e) => save(v.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); save(v.id, e.currentTarget.value); }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); }
              }} />
          );
        }
        return (
          <Button key={v.id} type="button" shape="tab" size={VIEW_TAB_SIZE} role="tab" aria-selected={isActive}
            variant={isActive ? 'secondary' : 'ghost'} className={`shrink-0 ${isActive ? '' : VIEW_TAB_REST}`} onClick={() => onSelect(v.id)}
            onDoubleClick={renameKey ? () => setEditing(v.id) : undefined}
            title={renameKey ? t('Double-click to rename') : undefined}>
            {name}
          </Button>
        );
      })}
      {actions && <div className="ml-auto flex shrink-0 items-center">{actions}</div>}
    </div>
  );
}
