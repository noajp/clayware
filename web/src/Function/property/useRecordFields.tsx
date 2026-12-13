'use client';
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createCustomColumn, deleteCustomColumn, fetchRecordFields, isPropertyWriteRefused, noticePropertyValueFailed,
  setRecordFieldValue, updateCustomColumn, type CustomColumnWithValues, type RecordKind,
} from '@/hooks/useSupabase';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import type { Json } from '@/types/database';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ObjectFieldDialog } from './ObjectFieldDialog';
import type { FieldDraft } from './fieldModel';
import { revealCustomColumn } from '@/Function/shared/listTable/useListColumns';

/** The query key of a Space's Object or Portfolio fields. Under
 *  'custom-columns', so every field write refreshes it. */
function recordFieldsKey(spaceId: string | null, kind: RecordKind) {
  return ['custom-columns', 'record', spaceId ?? '', kind] as const;
}

/**
 * A Space's fields for Objects or Portfolios (the active Space unless one is
 * named): the definitions with
 * their values (keyed by the Object's or Portfolio's id), a write for one
 * value, and the dialog that adds, edits and deletes a field. The list and
 * the Properties rail read the same query, so a change in one shows in both.
 */
export function useRecordFields(kind: RecordKind, options: { colStorageKey?: string; spaceId?: string | null } = {}) {
  const { t } = useI18n();
  const activeSpaceId = useActiveSpaceId();
  // The Space the thing belongs to; the active Space for a list.
  const spaceId = options.spaceId ?? activeSpaceId;
  const qc = useQueryClient();
  const queryKey = useMemo(() => recordFieldsKey(spaceId, kind), [spaceId, kind]);
  const query = useQuery({ queryKey, queryFn: () => fetchRecordFields(spaceId!, kind), enabled: !!spaceId });
  const fields = query.data ?? EMPTY;
  const [editor, setEditor] = useState<{ column?: CustomColumnWithValues } | null>(null);
  const refresh = useCallback(async () => { await qc.invalidateQueries({ queryKey: ['custom-columns'] }); }, [qc]);

  const setValue = useCallback(async (columnId: string, recordId: string, value: Json) => {
    // Show the new value at once; the read after the write settles it.
    qc.setQueryData<CustomColumnWithValues[]>(queryKey, (old) => old?.map((c) => c.id !== columnId ? c : {
      ...c,
      values: { ...c.values, [recordId]: { ...(c.values?.[recordId] ?? { id: '', column_id: columnId, element_id: null, object_id: null, created_at: null, updated_at: null }), value } },
    }));
    try { await setRecordFieldValue(columnId, kind, recordId, value); }
    catch (error) {
      noticePropertyValueFailed(error);
      if (!isPropertyWriteRefused(error)) console.error('Field value was not saved', error);
      throw error;
    }
    finally { await qc.invalidateQueries({ queryKey }); }
  }, [qc, queryKey, kind]);

  const save = async (draft: FieldDraft) => {
    if (!spaceId) throw new Error('No Space selected');
    if (editor?.column) await updateCustomColumn(editor.column.id, { name: draft.name, options: draft.options });
    else {
      const created = await createCustomColumn({ activity_space_id: spaceId, applies_to: kind, name: draft.name, column_type: draft.type, options: draft.options });
      revealCustomColumn(options.colStorageKey, created.id);
    }
    await refresh();
  };

  return {
    fields,
    loading: query.isPending && !!spaceId,
    setValue,
    canAdd: !!spaceId,
    openAddField: () => setEditor({}),
    openEditField: (column: CustomColumnWithValues) => setEditor({ column }),
    fieldDialog: editor && <ObjectFieldDialog
      key={editor.column?.id ?? 'new'} column={editor.column}
      note={kind === 'object'
        ? t('This field belongs to the Space and shows on every Object in it.')
        : t('This field belongs to the Space and shows on every Portfolio in it.')}
      onClose={() => setEditor(null)} onSave={save}
      onDelete={editor.column ? async () => { await deleteCustomColumn(editor.column!.id); await refresh(); } : undefined}
      onDuplicate={editor.column ? async () => {
        const column = editor.column!;
        const created = await createCustomColumn({ activity_space_id: spaceId!, applies_to: kind, name: t('{name} (copy)', { name: column.name }), column_type: column.column_type, options: column.options });
        revealCustomColumn(options.colStorageKey, created.id);
        await refresh();
      } : undefined}
    />,
  };
}


const EMPTY: CustomColumnWithValues[] = [];
