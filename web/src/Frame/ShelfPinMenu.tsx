'use client';

import type { ReactNode } from 'react';
import type { ShelfItem } from '@/Frame/railSections';
import { useRailPins } from '@/Frame/railPins';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/ui/context-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/** A right-click on one of the Shelf's buttons, there or on the rail: keep it on
 *  the rail, or take it off. */
export function ShelfPinMenu({ item, children }: { item: ShelfItem; children: ReactNode }) {
  const { t } = useI18n();
  const { pinned, toggle } = useRailPins();
  const on = pinned.includes(item);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild><div className="contents">{children}</div></ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => toggle(item)}>
          <MenuIcon name={on ? 'unpin' : 'pin'} />{t(on ? 'Remove from sidebar' : 'Keep in sidebar')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
