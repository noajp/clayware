'use client';

import { appDialog } from '@/Function/shared/appDialogStore';

import { useState } from 'react';
import {
  createObject,
  deleteObject,
  type ClaywareObjectWithChildren,
} from '@/hooks/useSupabase';
import { EntityActionsMenu } from '@/Function/shared/EntityActionsMenu';
import { DropdownMenuItem } from '@/ui/dropdown-menu';
import { RenamePrefixDialog } from './RenamePrefixDialog';
import { DeletedElementsDialog } from './DeletedElementsDialog';
import { ObjectMembersDialog } from './ObjectMembersPanel';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { isArchivedObject } from '@/Function/shared/objectArchive';
import { archiveObject, restoreObject } from '@/hooks/useObjectArchive';
import { useManagesObject } from './ArchivedObjects';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/**
 * "⋯" menu for an Object, wired next to the Object name in the hierarchy
 * header: Members, Duplicate, Rename ID prefix, Deleted Elements, Archive, Delete.
 */
export function ObjectActionsMenu({
  object,
  onRefresh,
  onDeleted,
  extra,
}: {
  object: ClaywareObjectWithChildren;
  /** After its own items (its page's sections to show or hide). */
  extra?: React.ReactNode;
  onRefresh?: () => void | Promise<void>;
  /** Navigate away after the Object is deleted or archived (close detail → Objects). */
  onDeleted?: () => void;
}) {
  const { t } = useI18n();
  const managesObject = useManagesObject();
  const archived = isArchivedObject(object);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const duplicate = async () => {
    try {
      await createObject({
        name: `${object.name} (copy)`,
        description: object.description ?? null,
        color: object.color ?? null,
        activity_space_id: object.activity_space_id ?? null,
      });
      await onRefresh?.();
    } catch (e) {
      console.error('Duplicate Object failed', e);
      if (e instanceof Error && e.message) await appDialog.alert(e.message);
    }
  };

  const del = async () => {
    if (!await appDialog.confirm(
      `Delete "${object.name}"? Its Elements that live only here are deleted too. This can't be undone.`,
    )) return;
    // The page closes before the Object leaves the lists it is drawn from.
    onDeleted?.();
    try {
      await deleteObject(object.id);
    } catch (e) {
      console.error('Delete Object failed', e);
      if (e instanceof Error && e.message) await appDialog.alert(e.message);
    }
  };

  // Archiving hides the Object from lists and pickers and keeps its data; the
  // Archived list (and the banner on the Object) restores it.
  const toggleArchive = async () => {
    try {
      if (archived) {
        await restoreObject(object.id);
        await onRefresh?.();
      } else {
        if (!await appDialog.confirm(t('Archive "{name}"? It leaves lists and pickers, and its Elements leave My Elements. Its data stays, and it can be restored from the Archived list.', { name: object.name }))) return;
        onDeleted?.();
        await archiveObject(object.id);
      }
    } catch (e) {
      console.error('Archive Object failed', e);
      if (e instanceof Error && e.message) await appDialog.alert(e.message);
    }
  };

  return (
    <>
      <EntityActionsMenu
        ariaLabel={t('Object actions')}
        onDuplicate={duplicate}
        onDelete={del}
      >
        <DropdownMenuItem onClick={() => setMembersOpen(true)}>
          <MenuIcon name="members" />
          {t('Members')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setRenameOpen(true)}>
          <MenuIcon name="prefix" />
          {t('Rename ID prefix')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setDeletedOpen(true)}>
          <MenuIcon name="history" />
          {t('Deleted Elements')}
        </DropdownMenuItem>
        {managesObject(object) && (
          <DropdownMenuItem onClick={() => { void toggleArchive(); }}>
            <MenuIcon name={archived ? 'restore' : 'archive'} />
            {t(archived ? 'Restore' : 'Archive')}
          </DropdownMenuItem>
        )}
        {extra}
      </EntityActionsMenu>
      {membersOpen && <ObjectMembersDialog object={object} onClose={() => setMembersOpen(false)} />}
      {deletedOpen && (
        <DeletedElementsDialog
          objectId={object.id}
          objectName={object.name}
          onClose={() => setDeletedOpen(false)}
          onRestored={() => { void onRefresh?.(); }}
        />
      )}
      {renameOpen && (
        <RenamePrefixDialog
          object={object}
          onClose={() => setRenameOpen(false)}
          onRenamed={() => { void onRefresh?.(); }}
        />
      )}
    </>
  );
}
