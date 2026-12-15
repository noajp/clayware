'use client';

import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { memo, useState } from 'react';
import type { ClaywareObjectWithChildren, Worker } from '@/hooks/useSupabase';
import type { Json } from '@/types/database';
import { useSortable } from '@dnd-kit/sortable';
import { ObjectIcon } from '@/Frame/icons';
import { type DataColumn } from '@/Function/shared/listTable/useListColumns';
import { OBJECT_DRAG_PREFIX, DROP_LINE_CLASS, DROP_LINE_SQUARE, dropLineVar, ROW_ROUND_BASE, ROW_END_HOVER, ROW_END_SELECTED, LEAD_CELL, LEAD_CELL_HOVER, LEAD_CELL_SELECTED, selectionSquareClass } from './shared';
import { ObjectCell } from './cells';
import { SectionNameInput } from './SectionParts';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/ui/context-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// Object row — sortable + selectable, mirrors ElementRow at the structural
// level. The checkbox affordance, hover/selected bg, and sticky-left
// frozen first three columns all behave the same so Object lists and
// Element lists feel like one surface.
interface ObjectRowProps {
  obj: ClaywareObjectWithChildren;
  isSelected: boolean;
  hasSelectionRef: { readonly current: boolean };
  visibleColumns: DataColumn[];
  hasTrailingCol: boolean;
  elementTypes: string[];
  canRowSelect: boolean;
  onAddType?: (name: string) => void | Promise<void>;
  onRemoveType?: (name: string) => void | Promise<void>;
  dropEdge?: 'before' | 'after';
  selPrev?: boolean;
  selNext?: boolean;
  onSelectObject: (id: string) => void;
  onRowSelect: (id: string, mode: 'single' | 'range' | 'replace') => void;
  onObjectUpdate?: (objectId: string, updates: { name?: string; type?: string | null; due_date?: string | null; lead_id?: string | null }) => void | Promise<void>;
  objectWorkers: Worker[];
  /** Save one of the Space's Object fields for this Object. */
  onCustomColumnValueChange?: (columnId: string, objectId: string, value: Json) => void | Promise<void>;
  /** The row's place among all the list's rows, when only some are drawn. */
  ariaRowIndex?: number;
  /** The host's own items for the row's right-click menu (Remove from
   *  Portfolio), after Open and Rename. None, no menu. */
  menu?: React.ReactNode;
}

export const ObjectRow = memo(function ObjectRow({
  obj, isSelected, hasSelectionRef, visibleColumns, hasTrailingCol,
  elementTypes, canRowSelect, onAddType, onRemoveType, dropEdge, selPrev, selNext, onSelectObject, onRowSelect,
  onObjectUpdate, objectWorkers, onCustomColumnValueChange, ariaRowIndex, menu,
}: ObjectRowProps) {
  const { t } = useI18n();
  // The name is renamed where it stands, as an Element's title is: a click
  // on its words opens the field; the rest of the row opens the Object.
  const [renaming, setRenaming] = useState(false);
  const dragId = OBJECT_DRAG_PREFIX + obj.id;
  // No sortable transform — rows stay static; the DragOverlay card and blue
  // drop line carry the feedback (see ElementRow for the rationale).
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({ id: dragId });
  // Modifier-clicks are selection gestures (range / toggle) — don't let dnd
  // pick them up.
  const dragListeners = {
    ...listeners,
    onPointerDown: (e: React.PointerEvent) => {
      if (e.shiftKey || e.metaKey || e.ctrlKey) return;
      listeners?.onPointerDown?.(e);
    },
  };
  const dragStyle: React.CSSProperties = {
    opacity: isDragging ? 0.4 : undefined,
    ['--drop-line' as string]: dropLineVar(dropEdge),
  };
  const row = (
    <tr
      ref={setNodeRef}
      data-row
      data-row-id={obj.id}
      aria-rowindex={ariaRowIndex}
      style={dragStyle}
      {...attributes}
      // A table row stays a row to assistive tech: dnd-kit gives it
      // role="button", which hides its cells and the controls in them.
      role={undefined}
      {...dragListeners}
      // Enter on the focused row opens it, as a click does; Space stays the
      // drag key (dnd-kit's keyboard sensor).
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.click(); return; }
        (dragListeners as { onKeyDown?: (event: React.KeyboardEvent) => void } | undefined)?.onKeyDown?.(e);
      }}
      // The Object list never scrolls horizontally (overflow-x-hidden on the
      // wrap), so nothing can slide under the sticky Name cells — the selected
      // tint safely spans the full rounded band, which runs to the last cell
      // as the Element rows' does.
      className={`group cursor-pointer select-none leading-[1.4] ${ROW_ROUND_BASE} ${isSelected ? selectionSquareClass(selPrev, selNext) : ''} ${DROP_LINE_CLASS} ${dropEdge ? DROP_LINE_SQUARE : ''} ${
        isSelected
          ? `[&>td:not(:first-child):not(:last-child)]:bg-[var(--accent-default)]/15 dark:[&>td:not(:first-child):not(:last-child)]:bg-[var(--accent-default)]/20 [&:hover>td:not(:first-child):not(:last-child)]:bg-[var(--accent-default)]/20 dark:[&:hover>td:not(:first-child):not(:last-child)]:bg-[var(--accent-default)]/25 ${ROW_END_SELECTED}`
          // Hover tints the cells between the lead and the last, which paint
          // their own parts (LEAD_CELL, ROW_ROUND_BASE).
          : `[&:hover>td:not(:first-child):not(:last-child)]:bg-muted/70 ${ROW_END_HOVER}`
      }`}
      onClick={(e) => {
        if (canRowSelect && (e.shiftKey || e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onRowSelect(obj.id, e.shiftKey ? 'range' : 'single');
          return;
        }
        if (canRowSelect && hasSelectionRef.current) {
          onRowSelect(obj.id, 'replace');
          return;
        }
        onSelectObject(obj.id);
      }}
    >
      {/* No checkbox: Shift- or ⌘-click selects (the bulk bar appears). */}
      <td className={`sticky left-0 z-10 bg-card w-13 pl-7.5 pr-1.5 py-2 ${LEAD_CELL} ${isSelected ? LEAD_CELL_SELECTED : LEAD_CELL_HOVER}`}>
        <div className="flex items-center text-muted-foreground/70">
          <ItemIcon icon={obj.icon} color={obj.color} size={18} fallback={<ObjectIcon size={18} />} />
        </div>
      </td>
      <td className="md:sticky md:left-13 z-10 bg-card pl-3.5 pr-0.5 py-2 min-w-0 max-w-0">
        <div className="list-row-inner flex items-center min-w-0 min-h-[1.875rem]">
          {renaming && onObjectUpdate ? (
            <SectionNameInput initial={obj.name} placeholder={t('Object name')} className="w-full text-[13px]"
              onDone={(name) => {
                setRenaming(false);
                if (name && name !== obj.name) void onObjectUpdate(obj.id, { name });
              }} />
          ) : (
            <span
              className={`list-row-title text-[13px] font-medium text-foreground truncate min-w-0 ${onObjectUpdate ? 'cursor-text' : ''}`}
              onClick={onObjectUpdate ? (e) => {
                if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                e.stopPropagation();
                setRenaming(true);
              } : undefined}
            >{obj.name}</span>
          )}
          <span className="flex-1" />
        </div>
      </td>
      {/* The Element rows' signals cell — an Object carries none. */}
      <td className="p-0" />
      {visibleColumns.map((col) => (
        <ObjectCell
          key={col.id}
          column={col}
          obj={obj}
          elementTypes={elementTypes}
          onObjectUpdate={onObjectUpdate}
          objectWorkers={objectWorkers}
          onCustomColumnValueChange={onCustomColumnValueChange}
          onAddType={onAddType}
          onRemoveType={onRemoveType}
        />
      ))}
      {hasTrailingCol && (
        <td className="table-cell w-8 px-1 py-2" />
      )}
    </tr>
  );
  if (!menu) return row;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => onSelectObject(obj.id)}><MenuIcon name="right" />{t('Open')}</ContextMenuItem>
        {onObjectUpdate && <ContextMenuItem onSelect={() => setTimeout(() => setRenaming(true), 0)}><MenuIcon name="rename" />{t('Rename')}</ContextMenuItem>}
        <ContextMenuSeparator />
        {menu}
      </ContextMenuContent>
    </ContextMenu>
  );
});
