'use client';

import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';

// A page's views as a strip of pill tabs under its header — the same strip
// as an Object's (TabBar), for pages whose tabs are fixed: no
// reordering, adding or closing.

/** A view that is not the open one: a pill drawn by a fine ring in the
 *  border colour. The open one is the filled `secondary` pill. */
export const VIEW_TAB_REST = 'ring-1 ring-inset ring-[var(--border-default)]';
/** A page's tabs take the md step (32px, 13px type): they name the page's
 *  views, so they stand a step above the toolbar's controls. */
export const VIEW_TAB_SIZE = 'md' as const;

export function ViewTabs<T extends string>({ tabs, active, onSelect, label, actions }: {
  /** `count`: how many things the view lists, drawn after its name. */
  tabs: readonly { id: T; label: string; icon?: React.ComponentType<{ size?: number }>; count?: number }[];
  active: T;
  onSelect: (id: T) => void;
  /** What the tabs choose between, for assistive tech. */
  label: string;
  /** Page chrome that belongs on the tabs' own line, at its right end. */
  actions?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    // On a narrow window the strip scrolls sideways rather than cutting a
    // view off; each tab keeps its width.
    <div role="tablist" aria-label={label} className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto bg-transparent py-2 pl-[19px] pr-4">
      {tabs.map((v) => {
        const Icon = v.icon;
        const isActive = active === v.id;
        return (
          <Button key={v.id} type="button" shape="tab" size={VIEW_TAB_SIZE} role="tab" aria-selected={isActive}
            variant={isActive ? 'secondary' : 'ghost'} className={`shrink-0 ${isActive ? '' : VIEW_TAB_REST}`} onClick={() => onSelect(v.id)}>
            {Icon && <span className={isActive ? 'text-foreground' : 'text-muted-foreground'}><Icon size={14} /></span>}
            {t(v.label)}
            {v.count !== undefined && (
              <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-md bg-[var(--surface-muted)] px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                {v.count}
              </span>
            )}
          </Button>
        );
      })}
      {actions && <div className="ml-auto flex shrink-0 items-center">{actions}</div>}
    </div>
  );
}
