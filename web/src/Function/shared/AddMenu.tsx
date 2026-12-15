'use client';

// "+ Add" at the right of a page's header: the word alone, lit as a pill on
// hover, opening a menu of what the page can make (an Object page: an Element
// or a section, and on its Overview something Related or a Milestone; a
// Portfolio page: a Portfolio or an Object, and something Related).

import { Fragment, type ReactNode } from 'react';
import { Plus } from '@/ui/icons';
import { Button } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell } from '@/Function/shared/menu';
import { useI18n } from '@/Function/i18n/I18nProvider';

export interface AddMenuItem {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  /** Items sharing a group sit under its heading ("Related"). */
  group?: string;
}

export function AddMenu({ items }: { items: AddMenuItem[] }) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm"
          className="rounded-full data-[state=open]:bg-[var(--surface-strong)]">
          <Plus size={14} />{t('Add')}
        </Button>
      </DropdownMenuTrigger>
      {/* Focus stays where the chosen creator puts it (a name field, a
          popup) instead of coming back to "+ Add" and closing it. */}
      <MenuShell as="dropdown" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
        {items.map((item, i) => {
          const opensGroup = !!item.group && item.group !== items[i - 1]?.group;
          return (
            <Fragment key={item.id}>
              {i > 0 && item.group !== items[i - 1].group && <DropdownMenuSeparator />}
              {opensGroup && <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">{item.group}</DropdownMenuLabel>}
              {/* The menu closes first, then the creator opens — so its focus
                  is not handed back to the trigger. */}
              <DropdownMenuItem onSelect={() => setTimeout(item.onSelect, 0)}>
                <span className="flex size-[15px] items-center justify-center text-muted-foreground">{item.icon}</span>
                {item.label}
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </MenuShell>
    </DropdownMenu>
  );
}
