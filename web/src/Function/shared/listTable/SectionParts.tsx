'use client';

// The parts a list grows when its bands are an Object's sections (Asana's
// sections): the band's name edited in place, its "⋯" menu, the new
// section's name field under the last band, and the band header as a drop
// target.

import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { MoreHorizontal, Plus } from '@/ui/icons';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { MORE_BUTTON } from '@/Function/shared/ActionMenus';

// At rest a section's band is drawn exactly like an Object's band; its "⋯"
// shows on hover, on focus, or while its menu is open.
const MORE_ON_BAND = `${MORE_BUTTON} opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100`;
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { useI18n } from '@/Function/i18n/I18nProvider';

/** A section band's header row, registered as a drop target when `id` is
 *  set. */
export function DroppableBandRow({ id, children, className, style }: { id: string | null; children: ReactNode; className?: string; style?: CSSProperties }) {
  const fallbackId = useId();
  const { setNodeRef } = useDroppable({ id: id ?? fallbackId, disabled: !id });
  return <tr ref={id ? setNodeRef : undefined} className={className} style={style}>{children}</tr>;
}

/** A section's name as a text field: Enter or leaving it saves, Escape
 *  keeps the old name. An empty name is not saved. */
export function SectionNameInput({ initial, placeholder, onDone }: {
  initial: string;
  placeholder: string;
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const finish = (save: boolean) => {
    const name = value.trim();
    onDone(save && name ? name : null);
  };
  return (
    <input
      autoFocus
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)}
      className="relative z-10 min-w-0 w-64 max-w-full rounded-md bg-card px-1.5 py-0.5 -ml-1.5 text-[15px] font-medium text-foreground outline-none placeholder:text-muted-foreground/70"
    />
  );
}

/** The "⋯" on a section's band: rename, move, delete. */
export function SectionMenu({ name, canMoveUp, canMoveDown, onRename, onStep, onDelete }: {
  name: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onRename: () => void;
  onStep: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        onClick={(e) => e.stopPropagation()}
        aria-label={t('Section actions for {name}', { name })}
        title={t('Section actions')}
        className={`${MORE_ON_BAND} relative z-10`}
      >
        <MoreHorizontal size={14} />
      </DropdownMenuTrigger>
      {/* Focus stays in the name field Rename opens, instead of coming
          back to "⋯" and closing it. */}
      <MenuShell as="dropdown" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
        <DropdownMenuItem onSelect={() => setTimeout(onRename, 0)}><MenuIcon name="rename" />{t('Rename section')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!canMoveUp} onSelect={() => onStep(-1)}><MenuIcon name="up" />{t('Move up')}</DropdownMenuItem>
        <DropdownMenuItem disabled={!canMoveDown} onSelect={() => onStep(1)}><MenuIcon name="down" />{t('Move down')}</DropdownMenuItem>
        <div className={MENU_SEPARATOR} />
        <DropdownMenuItem onSelect={onDelete}><MenuIcon name="delete" />{t('Delete section')}</DropdownMenuItem>
      </MenuShell>
    </DropdownMenu>
  );
}

/** The name field for a new section, under the last band. It is there only
 *  while a section is being added ("+ Add" → Section); there is no standing
 *  "Add section" row. */
export function AddSectionRow({ colSpan, onAdd, startEditing = false }: { colSpan: number; onAdd: (name: string) => void; startEditing?: boolean }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(startEditing);
  if (!editing) return null;
  return (
    <tr>
      <td className="sticky left-0 z-10 bg-card w-13 pl-7.5 pr-1.5 py-2">
        <div className="flex items-center text-muted-foreground"><Plus size={16} /></div>
      </td>
      <td colSpan={colSpan} className="bg-card pl-3.5 pr-0.5 py-2 min-w-0">
        <div className="sticky left-[66px] flex w-fit items-center min-w-0 min-h-[1.875rem]">
          <SectionNameInput
            initial=""
            placeholder={t('Section name')}
            onDone={(name) => { setEditing(false); if (name) onAdd(name); }}
          />
        </div>
      </td>
    </tr>
  );
}
