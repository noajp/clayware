'use client';

import { useRef, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier, type UniqueIdentifier } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, GripVertical, Plus, Trash2 } from '@/ui/icons';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { MenuShell } from '@/Function/shared/menu';
import { Button } from '@/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/dialog';
import { InlineField, InlineInput, InlineSelect, InlineTextarea } from '@/Function/shared/InlineField';
import type { CustomColumnWithValues } from '@/hooks/useSupabase';
import type { CustomColumnType, SelectOption } from '@/types/database';
import { COLUMN_TYPES } from './columnTypes';
import { Check } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { CHOICE_TYPES, FIELD_COLORS, formatFieldNumber, optionLabel, validateField, type FieldDraft } from './fieldModel';

const SUPPORTED: CustomColumnType[] = ['text', 'select', 'multi_select', 'status', 'number', 'date', 'person', 'checkbox', 'url', 'email', 'phone'];
const COLOR_NAMES = ['Gray', 'Accent', 'Green', 'Amber', 'Red'];
const FORMAT_LABELS: Record<string, string> = { number: 'Number', currency: 'Currency', percent: 'Percent', custom: 'Custom' };

/** One draft, one save. Failed writes leave the draft intact. */
export function ObjectFieldDialog({ column, note, onClose, onSave, onDelete, onDuplicate }: {
  column?: CustomColumnWithValues;
  /** Where the field belongs and where it shows; an Object's Element field when absent. */
  note?: string;
  onClose: () => void;
  onSave: (draft: FieldDraft) => Promise<void>;
  onDelete?: () => Promise<void>;
  onDuplicate?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<FieldDraft>(() => ({ name: column?.name ?? '', type: column?.column_type ?? 'text', options: structuredClone(column?.options ?? {}) }));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const choices = draft.options.options ?? [];
  const patchOptions = (options: Partial<FieldDraft['options']>) => setDraft((prev) => ({ ...prev, options: { ...prev.options, ...options } }));
  const updateChoice = (index: number, patch: Partial<SelectOption>) => patchOptions({ options: choices.map((o, i) => i === index ? { ...o, ...patch } : o) });
  // Options move by their handle: drag it, or press Space on it, move with
  // the arrow keys and press Space again.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  // While an option is being moved, Escape puts it back instead of closing the dialog.
  const dragging = useRef(false);
  const positionOf = (id: UniqueIdentifier) => choices.findIndex((o) => o.value === id) + 1;
  const nameOf = (id: UniqueIdentifier) => {
    const choice = choices.find((o) => o.value === id);
    return (choice && optionLabel(choice).trim()) || t('Option {n}', { n: positionOf(id) });
  };
  const reorder = ({ active, over }: DragEndEvent) => {
    dragging.current = false;
    if (!over || active.id === over.id) return;
    const from = choices.findIndex((o) => o.value === active.id);
    const to = choices.findIndex((o) => o.value === over.id);
    if (from !== -1 && to !== -1) patchOptions({ options: arrayMove(choices, from, to) });
  };
  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(null);
    try { await action(); onClose(); }
    catch { setError(t('Changes could not be saved. Your draft is still here. Please try again.')); }
    finally { pending.current = false; setBusy(false); }
  };
  const save = () => {
    const validation = validateField(draft);
    if (validation) { setError(t(validation)); return; }
    void run(() => onSave({ ...draft, name: draft.name.trim() }));
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending.current) onClose(); }}>
      <DialogContent className="sm:max-w-lg" showCloseButton={!busy} onEscapeKeyDown={(e) => { if (dragging.current) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{deleting ? t('Delete field') : column ? t('Edit field') : t('Add field')}</DialogTitle>
          <DialogDescription>{deleting ? t('This deletes the field and its saved values. Hide the column instead to keep its data.') : (note ?? t('Custom fields belong to this Object. Tags stay with the Element across views.'))}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (!deleting) save(); }}>
          <fieldset disabled={busy} className="space-y-3.5 max-h-[60vh] overflow-y-auto px-0.5 pb-4">
            {deleting ? (
              <InlineField label={t('Type “{name}” to confirm', { name: column?.name ?? '' })}>
                <InlineInput autoFocus aria-label={t('Confirm field name')} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
              </InlineField>
            ) : <>
              <InlineField label={t('Field name')}>
                <InlineInput autoFocus aria-label={t('Field name')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={t('e.g. Approval stage')} />
              </InlineField>
              <InlineField label={t('Description')}>
                <InlineTextarea aria-label={t('Field description')} rows={2} value={draft.options.description ?? ''} onChange={(e) => patchOptions({ description: e.target.value })} placeholder={t('Explain what this field tracks')} />
              </InlineField>
              <FieldTypePicker value={draft.type} locked={!!column} onChange={(type) => setDraft({ ...draft, type })} />
              {column && <p className="text-[12px] leading-4 text-muted-foreground">{t('The type is fixed to preserve existing values.')}</p>}
              {CHOICE_TYPES.includes(draft.type) && <div className="space-y-2">
                <p className="text-[12px] font-medium text-[var(--text-tertiary)]">{t('Options')}</p>
                <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[alongColumn]}
                  accessibility={{
                    screenReaderInstructions: { draggable: t('To move an option, press Space, move it with the arrow keys, then press Space again. Escape cancels.') },
                    announcements: {
                      onDragStart: ({ active }) => t('Picked up {name}.', { name: nameOf(active.id) }),
                      onDragOver: ({ active, over }) => over ? t('{name} is at position {n} of {total}.', { name: nameOf(active.id), n: positionOf(over.id), total: choices.length }) : undefined,
                      onDragEnd: ({ active, over }) => over ? t('{name} dropped at position {n} of {total}.', { name: nameOf(active.id), n: positionOf(over.id), total: choices.length }) : undefined,
                      onDragCancel: ({ active }) => t('Move cancelled. {name} is back where it was.', { name: nameOf(active.id) }),
                    },
                  }}
                  onDragStart={() => { dragging.current = true; }} onDragEnd={reorder} onDragCancel={() => { dragging.current = false; }}>
                  <SortableContext items={choices.map((o) => o.value)} strategy={verticalListSortingStrategy}>
                    <div className="space-y-1.5">
                      {choices.map((choice, index) => <OptionRow key={choice.value} choice={choice} index={index}
                        onChange={(patch) => updateChoice(index, patch)} />)}
                    </div>
                  </SortableContext>
                </DndContext>
                <Button type="button" variant="secondary" size="sm" onClick={() => patchOptions({ options: [...choices, { value: crypto.randomUUID(), label: '', color: FIELD_COLORS[0] }] })}><Plus size={14} />{t('Add option')}</Button>
                <p className="text-[12px] text-muted-foreground">{t('Retired options remain on existing Elements but cannot be newly selected.')}</p>
              </div>}
              {['number', 'budget'].includes(draft.type) && <div className="space-y-3">
                <InlineField label={t('Format')}>
                  <InlineSelect aria-label={t('Number format')} value={draft.options.format ?? 'number'} onChange={(e) => patchOptions({ format: e.target.value })}>{['number', 'currency', 'percent', 'custom'].map((f) => <option key={f} value={f}>{t(FORMAT_LABELS[f])}</option>)}</InlineSelect>
                </InlineField>
                <InlineField label={t('Decimal places')}>
                  <InlineSelect aria-label={t('Decimal places')} value={draft.options.decimals ?? 2} onChange={(e) => patchOptions({ decimals: Number(e.target.value) })}>{[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</InlineSelect>
                </InlineField>
                {draft.options.format === 'currency' && <InlineSelect aria-label={t('Currency')} value={draft.options.currency ?? 'JPY'} onChange={(e) => patchOptions({ currency: e.target.value })}>{['JPY', 'USD', 'EUR', 'GBP'].map((c) => <option key={c}>{c}</option>)}</InlineSelect>}
                {draft.options.format === 'custom' && <InlineInput aria-label={t('Unit')} placeholder={t('e.g. hours')} value={draft.options.unit ?? ''} onChange={(e) => patchOptions({ unit: e.target.value })} />}
                <p className="text-[12px] tabular-nums text-muted-foreground">{t('Preview: {value}', { value: formatFieldNumber(1234.567, draft.options) })}</p>
              </div>}
            </>}
          </fieldset>
          {error && <p role="alert" className="text-[13px] text-destructive pb-3">{error}</p>}
          <DialogFooter>
            {column && !deleting && <div className="flex flex-1 gap-1"><Button type="button" variant="ghost" size="icon-sm" aria-label={t('Delete field')} disabled={busy} onClick={() => setDeleting(true)}><Trash2 size={14} /></Button><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { if (onDuplicate) void run(onDuplicate); }}>{t('Duplicate')}</Button></div>}
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => deleting ? setDeleting(false) : onClose()}>{t('Cancel')}</Button>
            {deleting ? <Button type="button" variant="danger" size="sm" disabled={busy || confirmation !== column?.name} onClick={() => { if (onDelete) void run(onDelete); }}>{busy ? t('Deleting…') : t('Delete field')}</Button> : <Button type="submit" variant="primary" size="sm" disabled={busy}>{busy ? t('Saving…') : column ? t('Save changes') : t('Create field')}</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const alongColumn: Modifier = ({ transform }) => ({ ...transform, x: 0 });

/** One option of a choice field: its handle, colour, name and Retire. */
function OptionRow({ choice, index, onChange }: {
  choice: SelectOption;
  index: number;
  onChange: (patch: Partial<SelectOption>) => void;
}) {
  const { t } = useI18n();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: choice.value });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`relative flex items-center gap-1.5 rounded-[var(--control-field-radius)] ${isDragging ? 'z-10 bg-[var(--surface-dialog)] shadow-[var(--shadow-overlay)]' : ''}`}>
      <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners}
        aria-label={t('Reorder option {n}', { n: index + 1 })} title={t('Drag to reorder')}
        className="flex h-8 w-5 shrink-0 touch-none cursor-grab items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground focus-visible:bg-[var(--surface-strong)] active:cursor-grabbing disabled:pointer-events-none">
        <GripVertical size={14} />
      </button>
      <ColorPicker color={choice.color} label={t('Color for option {n}', { n: index + 1 })} onPick={(color) => onChange({ color })} />
      <InlineInput aria-label={t('Option {n}', { n: index + 1 })} value={optionLabel(choice)} onChange={(e) => onChange({ label: e.target.value })} />
      <Button type="button" variant="ghost" size="xs" onClick={() => onChange({ archived: !choice.archived })}>{choice.archived ? t('Restore') : t('Retire')}</Button>
    </div>
  );
}

/** An option's colour: its swatch, opening the colours as a menu of
 *  swatches with their names, the chosen one checked. */
function ColorPicker({ color, label, onPick }: { color?: string; label: string; onPick: (color: string) => void }) {
  const { t } = useI18n();
  const current = color ?? FIELD_COLORS[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={label}
          className="flex h-8 w-11 shrink-0 items-center justify-center gap-1 rounded-[var(--control-field-radius)] border border-[var(--border-subtle)] bg-[var(--surface-muted)] transition-colors hover:bg-[var(--surface-strong)] focus-visible:bg-[var(--surface-strong)] data-[state=open]:bg-[var(--surface-strong)]">
          <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: current }} />
          <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="start">
        {FIELD_COLORS.map((swatch, i) => (
          <DropdownMenuItem key={swatch} onSelect={() => onPick(swatch)}>
            <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: swatch }} />
            <span className="flex-1">{t(COLOR_NAMES[i])}</span>
            {swatch === current && <MenuCheck />}
          </DropdownMenuItem>
        ))}
      </MenuShell>
    </DropdownMenu>
  );
}

/** The kinds a field can be, as tiles with their icon: all of them in view at
 *  once, the chosen one marked by a check and its outline, not colour alone.
 *  An existing field shows only its own kind — it cannot change. */
function FieldTypePicker({ value, locked, onChange }: {
  value: CustomColumnType;
  locked: boolean;
  onChange: (type: CustomColumnType) => void;
}) {
  const { t } = useI18n();
  const kinds = COLUMN_TYPES.filter((type) => locked ? type.type === value : SUPPORTED.includes(type.type) || type.type === value);
  return (
    <div className="space-y-2 text-[13px] leading-5">
      <p id="field-type-label">{t('Field type')}</p>
      <div role="radiogroup" aria-labelledby="field-type-label" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {kinds.map((type) => {
          const chosen = type.type === value;
          return (
            <button key={type.type} type="button" role="radio" aria-checked={chosen} disabled={locked}
              onClick={() => onChange(type.type)}
              className={`relative flex h-10 min-w-0 items-center gap-2 rounded-md border px-2.5 text-left text-[13px] transition-colors disabled:cursor-default ${
                chosen ? 'border-foreground/40 bg-muted text-foreground font-medium' : 'border-border text-foreground hover:bg-muted/40'
              }`}>
              <span className={`flex shrink-0 ${chosen ? 'text-foreground' : 'text-muted-foreground'}`}>{type.icon}</span>
              <span className="min-w-0 flex-1 truncate">{t(type.label)}</span>
              {chosen && !locked && <Check size={14} className="shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
