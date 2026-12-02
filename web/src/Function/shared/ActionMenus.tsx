'use client';

import { Fragment, type ReactNode } from 'react';
import { MoreHorizontal } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu';

export interface ActionItem {
  key: string;
  label: string;
  icon: ReactNode;
  /** Runs after the menu has closed, so an input or picker it opens keeps focus. */
  onSelect: () => void;
  destructive?: boolean;
  /** A rule above this item (none above the first). */
  separatorBefore?: boolean;
}

const later = (fn: () => void) => () => { setTimeout(fn, 0); };

/** The "…" button (on a row while it is hovered, or beside a page's title)
 *  that opens them. */
export function ActionsButton({ items, label, align = 'start' }: { items: ActionItem[]; label: string; align?: 'start' | 'end' }) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={label} onClick={(e) => e.stopPropagation()}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground data-[state=open]:bg-muted/40 data-[state=open]:text-foreground">
          {/* Half a pixel up keeps the dots crisp on a half-pixel row centre. */}
          <MoreHorizontal size={14} className="-translate-y-[0.5px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-[190px]" onCloseAutoFocus={(e) => e.preventDefault()}>
        {items.map((item, i) => (
          <Fragment key={item.key}>
            {item.separatorBefore && i > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem variant={item.destructive ? 'destructive' : 'default'} onSelect={later(item.onSelect)} className="text-[13px]">
              {item.icon}{item.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
