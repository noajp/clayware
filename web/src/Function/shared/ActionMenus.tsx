'use client';

import { Fragment, type ReactNode } from 'react';
import { MoreHorizontal } from '@/ui/icons';
import { MenuIcon, type MenuIconName } from '@/ui/icons/MenuIcon';
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent,
  ContextMenuSubTrigger, ContextMenuTrigger,
} from '@/ui/context-menu';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger, MenuCheck,
} from '@/ui/dropdown-menu';

export interface ActionItem {
  key: string;
  label: string;
  icon: MenuIconName;
  /** Runs after the menu has closed, so an input or picker it opens keeps focus. */
  onSelect?: () => void;
  /** A list of its own, opened beside the row, in place of acting. */
  items?: ActionItem[];
  /** A row that is on or off: a check at its end while on. */
  checked?: boolean;
  disabled?: boolean;
  /** A rule above this item (none above the first). */
  separatorBefore?: boolean;
}

const later = (fn?: () => void) => () => { if (fn) setTimeout(fn, 0); };

/** The button that opens a "…" menu, wherever one stands: on a row, beside a
 *  page's title, in a heading. */
export const MORE_BUTTON = 'inline-flex size-6 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground outline-none transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground focus-visible:text-foreground data-[state=open]:bg-[var(--surface-strong)] data-[state=open]:text-foreground';

/** On a row: hidden until the row is hovered, focused or its menu is open. The row is a `group/srow`. */
export const MORE_BUTTON_ON_ROW = `${MORE_BUTTON} opacity-0 focus-visible:opacity-100 group-hover/srow:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100`;

type Parts = {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
  Sub: typeof DropdownMenuSub | typeof ContextMenuSub;
  SubTrigger: typeof DropdownMenuSubTrigger | typeof ContextMenuSubTrigger;
  SubContent: typeof DropdownMenuSubContent | typeof ContextMenuSubContent;
};
const DROPDOWN: Parts = { Item: DropdownMenuItem, Separator: DropdownMenuSeparator, Sub: DropdownMenuSub, SubTrigger: DropdownMenuSubTrigger, SubContent: DropdownMenuSubContent };
const CONTEXT: Parts = { Item: ContextMenuItem, Separator: ContextMenuSeparator, Sub: ContextMenuSub, SubTrigger: ContextMenuSubTrigger, SubContent: ContextMenuSubContent };

function rows(items: ActionItem[], parts: Parts): ReactNode {
  const { Item, Separator, Sub, SubTrigger, SubContent } = parts;
  return items.map((item, i) => (
    <Fragment key={item.key}>
      {item.separatorBefore && i > 0 && <Separator />}
      {item.items ? (
        <Sub>
          <SubTrigger disabled={item.disabled}><MenuIcon name={item.icon} /><span className="flex-1 truncate">{item.label}</span></SubTrigger>
          <SubContent className="max-h-80">{rows(item.items, parts)}</SubContent>
        </Sub>
      ) : (
        <Item disabled={item.disabled} onSelect={later(item.onSelect)}>
          <MenuIcon name={item.icon} />
          <span className="flex-1 truncate">{item.label}</span>
          {item.checked && <MenuCheck />}
        </Item>
      )}
    </Fragment>
  ));
}

/** The "…" button (on a row while it is hovered, or beside a page's title)
 *  that opens them. */
export function ActionsButton({ items, label, align = 'start', onRow = false }: {
  items: ActionItem[];
  label: string;
  align?: 'start' | 'end';
  /** Shown only while its row is hovered, focused or open. */
  onRow?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={label} onClick={(e) => e.stopPropagation()}
          className={onRow ? MORE_BUTTON_ON_ROW : MORE_BUTTON}>
          <MoreHorizontal size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} onCloseAutoFocus={(e) => e.preventDefault()}>{rows(items, DROPDOWN)}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The same items on a right click of a row. */
export function ActionsContextMenu({ items, children }: { items: ActionItem[]; children: ReactNode }) {
  if (items.length === 0) return <>{children}</>;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>{rows(items, CONTEXT)}</ContextMenuContent>
    </ContextMenu>
  );
}
