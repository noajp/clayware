'use client';

// The parts a list grows when its bands are an Object's sections (Asana's
// sections): the band's name edited in place, the new section's name field
// under the last band, and the band header as a drop target and as the
// handle that moves the whole section.

import { forwardRef, useId, useState, type ComponentPropsWithoutRef, type CSSProperties, type ReactNode } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { useSortable } from '@dnd-kit/sortable';
import { Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';

/** A section band's header row: a drop target for Elements when `id` is
 *  set, and, when `dragId` is set, picked up by dragging to move the whole
 *  section. Takes a context menu's trigger props (asChild). */
export const DroppableBandRow = forwardRef<HTMLTableRowElement, {
  id: string | null;
  dragId?: string | null;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
} & Omit<ComponentPropsWithoutRef<'tr'>, 'id'>>(function DroppableBandRow({ id, dragId = null, children, className, style, ...rest }, ref) {
  const fallbackId = useId();
  const { setNodeRef: setDropRef } = useDroppable({ id: id ?? fallbackId, disabled: !id });
  const { setNodeRef: setDragRef, attributes, listeners, isDragging } = useSortable({ id: dragId ?? `${fallbackId}-drag`, disabled: !dragId });
  const setRef = (node: HTMLTableRowElement | null) => {
    if (id) setDropRef(node);
    if (dragId) setDragRef(node);
    if (typeof ref === 'function') ref(node); else if (ref) ref.current = node;
  };
  return (
    <tr ref={setRef} {...rest} {...(dragId ? { ...attributes, ...listeners, role: undefined } : {})}
      className={className} style={{ ...style, opacity: isDragging ? 0.4 : style?.opacity }}>
      {children}
    </tr>
  );
});

/** A name as a text field, in place of the name it edits (a section's,
 *  an Element's), with no frame: the words stay where they were and the
 *  caret shows it is being edited. Enter or leaving it saves, Escape keeps
 *  the old name. An empty name is not saved. `className` sets its size and
 *  width. */
export function SectionNameInput({ initial, placeholder, onDone, className = 'w-64 text-[15px]' }: {
  initial: string;
  placeholder: string;
  onDone: (name: string | null) => void;
  className?: string;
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
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
      onBlur={() => finish(true)}
      className={`relative z-10 min-w-0 max-w-full bg-transparent p-0 font-medium text-foreground outline-none placeholder:text-muted-foreground/70 ${className}`}
    />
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
