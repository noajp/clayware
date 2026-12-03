'use client';

// The surface of every popover or dropdown that behaves like a menu. What a
// menu looks like — its surface, rows, rule and headings — is ui/menu-styles;
// this adds the two widths and the cap on its height.

import * as React from 'react';

import { cn } from '@/lib/utils';
import { DropdownMenuContent } from '@/ui/dropdown-menu';
import { MENU_SECTION_LABEL } from '@/ui/menu-styles';
import { PopoverContent } from '@/ui/popover';

export { MENU_ROW, MENU_SECTION_LABEL, MENU_SEPARATOR } from '@/ui/menu-styles';

/**
 * The two width steps. Two, and only two — a third is a sign that the *content*
 * needs restructuring, not that the scale needs another rung.
 *
 * `standard` (224px) is the single-column step: value pickers, facet lists,
 * Sort, column menus. It also happens to be the exact inner width of the
 * AppSidebar (240px − px-2), so a sidebar menu lines up with
 * its full-width trigger without asking for the trigger width by name.
 *
 * `wide` (288px) is only for panels with label + right-aligned control rows —
 * Display's Grouping/Ordering selects and Filter's date range — and for the
 * widget picker, whose rows carry a name and a one-line description.
 */
export const MENU_WIDTH = {
  standard: 'w-56',
  wide: 'w-72',
} as const;

export type MenuWidth = keyof typeof MENU_WIDTH;

const MENU_SHELL_BASE = 'max-h-[min(70vh,480px)] min-w-0 overflow-y-auto rounded-[10px] p-1 text-[13px]';

type MenuShellOwnProps = { width?: MenuWidth };

type MenuShellProps =
  | ({ as?: 'popover' } & MenuShellOwnProps & React.ComponentProps<typeof PopoverContent>)
  | ({ as: 'dropdown' } & MenuShellOwnProps & React.ComponentProps<typeof DropdownMenuContent>);

/**
 * A menu surface. Renders the Radix content element for whichever primitive is
 * hosting it, so the skeleton cannot drift between Popover-based and
 * DropdownMenu-based menus.
 */
export function MenuShell(props: MenuShellProps) {
  const { as = 'popover', width = 'standard', className, ...rest } = props as MenuShellProps & {
    as?: 'popover' | 'dropdown';
    className?: string;
  };
  const shell = cn(MENU_SHELL_BASE, MENU_WIDTH[width], className);

  if (as === 'dropdown') {
    return (
      <DropdownMenuContent
        data-menu-shell=""
        className={shell}
        {...(rest as React.ComponentProps<typeof DropdownMenuContent>)}
      />
    );
  }
  return (
    <PopoverContent
      data-menu-shell=""
      className={shell}
      {...(rest as React.ComponentProps<typeof PopoverContent>)}
    />
  );
}

/** A group heading inside a MenuShell. */
export function MenuSectionLabel({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="menu-section-label"
      className={cn(MENU_SECTION_LABEL, className)}
      {...props}
    />
  );
}
