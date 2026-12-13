'use client';

import { RailRow } from '@/Function/shared/RailRow';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { Plus } from '@/ui/icons';
import type { RecordKind } from '@/hooks/useSupabase';
import { COLUMN_TYPES } from './columnTypes';
import { CustomColumnCell, EmptyCellMark } from './CustomColumnCell';
import { fieldValueText } from './fieldModel';
import { useRecordFields } from './useRecordFields';

/**
 * An Object's or a Portfolio's own fields in its Properties rail: one row per
 * field the Space defines for that kind of thing, the value edited in place,
 * and a row that adds a field. The same fields are the list's columns.
 */
export function RecordFieldRows({ kind, recordId, spaceId, readOnly = false }: {
  kind: RecordKind;
  recordId: string;
  /** The Space the Object or Portfolio belongs to: its fields are that Space's. */
  spaceId: string | null | undefined;
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const fields = useRecordFields(kind, { spaceId });
  return (
    <>
      {fields.fields.map((field) => {
        const value = field.values?.[recordId]?.value ?? null;
        const icon = COLUMN_TYPES.find((c) => c.type === field.column_type)?.icon;
        return (
          <RailRow key={field.id} name={field.name}
            icon={icon && <span className="flex scale-[0.875] items-center justify-center">{icon}</span>}
            label={readOnly
              ? (fieldValueText(value, field.options) || <EmptyCellMark />)
              : <span className="-ml-1.5 block"><CustomColumnCell column={field} value={value}
                  onChange={(v) => fields.setValue(field.id, recordId, v)} /></span>} />
        );
      })}
      {!readOnly && fields.canAdd && (
        <button type="button" onClick={fields.openAddField} className="w-full text-left">
          <RailRow icon={<Plus size={14} />} name={t('Add field')} label="" placeholder />
        </button>
      )}
      {fields.fieldDialog}
    </>
  );
}
