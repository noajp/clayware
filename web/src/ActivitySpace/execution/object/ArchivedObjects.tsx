'use client';

import { useCallback, useState } from 'react';
import { Archive } from '@/ui/icons';
import { Button } from '@/ui/button';
import { appDialog } from '@/Function/shared/appDialogStore';
import { canManageObject, type ManagedObject } from '@/Function/shared/objectArchive';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useCurrentUserId } from '@/providers/authContext';
import { deleteArchivedObject, restoreObject } from '@/hooks/useObjectArchive';
import { useMyDomainRoles, useMyObjectRoles, useMySpaceRoles, useMyWorkerIds } from '@/hooks/useMyMemberships';

/** Whether the viewer manages a given Object (may archive / restore it, and
 *  say who is on it). */
export function useManagesObject(): (object: ManagedObject) => boolean {
  const userId = useCurrentUserId();
  const { data: domainRoles } = useMyDomainRoles(userId);
  const { data: objectRoles } = useMyObjectRoles(userId);
  const { data: spaceRoles } = useMySpaceRoles(userId);
  const { data: workerIds } = useMyWorkerIds(userId);
  return useCallback(
    (object) => !!userId && canManageObject({ userId, domainRoles, objectRoles, spaceRoles, workerIds }, object),
    [userId, domainRoles, objectRoles, spaceRoles, workerIds],
  );
}

function useRestore() {
  const { t } = useI18n();
  const [busyId, setBusyId] = useState<string | null>(null);
  const restore = async (objectId: string, onDone?: () => void) => {
    if (busyId) return;
    setBusyId(objectId);
    try {
      await restoreObject(objectId);
      onDone?.();
    } catch (e) {
      await appDialog.alert(e instanceof Error && e.message ? e.message : t('The Object could not be restored. Try again.'));
    } finally {
      setBusyId(null);
    }
  };
  const remove = async (object: { id: string; name: string }, onDone?: () => void) => {
    if (busyId) return;
    if (!await appDialog.confirm(t('Delete “{name}”? This can’t be undone.', { name: object.name }))) return;
    setBusyId(object.id);
    try {
      await deleteArchivedObject(object.id);
      onDone?.();
    } catch (e) {
      await appDialog.alert(e instanceof Error && e.message ? e.message : t('The Object could not be deleted. Try again.'));
    } finally {
      setBusyId(null);
    }
  };
  return { busyId, restore, remove };
}

/** Shown above an archived Object (the sidebar's Archived, a link, search):
 *  whoever manages it restores or deletes it here. */
export function ArchivedObjectBanner({
  object,
  onDeleted,
}: {
  object: ManagedObject & { name: string; archived_at?: string | null };
  onDeleted: () => void;
}) {
  const { t, locale } = useI18n();
  const managesObject = useManagesObject();
  const { busyId, restore, remove } = useRestore();
  const when = object.archived_at ? new Date(object.archived_at).toLocaleDateString(locale) : null;
  return (
    <div className="flex items-center gap-3 border-b border-border/60 bg-muted/30 px-4 py-2 text-[12px] text-muted-foreground">
      <Archive size={13} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {when
          ? t('This Object was archived on {date}. It is hidden from lists and pickers.', { date: when })
          : t('This Object is archived. It is hidden from lists and pickers.')}
      </span>
      {managesObject(object) && (
        <>
          <Button variant="secondary" size="xs" disabled={busyId === object.id} onClick={() => { void restore(object.id); }}>
            {t('Restore')}
          </Button>
          <Button variant="ghost" size="xs" disabled={busyId === object.id} onClick={() => { void remove(object, onDeleted); }}>
            {t('Delete')}
          </Button>
        </>
      )}
    </div>
  );
}
