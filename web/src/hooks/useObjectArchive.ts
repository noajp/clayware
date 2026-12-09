'use client';

import { translate } from '@/Function/i18n/I18nProvider';
import { hideObjectFromLists } from '@/Function/sync/explorerCache';
import { normalizeExplorerData, type ExplorerData } from '@/Function/sync/explorerPatch';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import { useMySpaceIds } from '@/Function/space/mySpaces';
import { objectInSpace } from '@/Function/space/objectInSpace';
import type { ClaywareObject } from '@/types/database';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { refreshAfterObjectLeft, writeObjectDelete } from './objectData';

// Archive / restore an Object, and the reads that still reach an archived
// one: the Space's "Archived" list and the Object opened by id. Rules live
// in Function/shared/objectArchive and in the database
// (objects_archive_guard, archive_object / restore_object).

const ARCHIVE_REFUSED = 'Only an owner or admin can archive or restore this Object.';
const ARCHIVE_FAILED = 'The Object could not be archived. Try again.';
const RESTORE_FAILED = 'The Object could not be restored. Try again.';

export type ArchivedObject = Pick<ClaywareObject, 'id' | 'name' | 'color' | 'activity_space_id' | 'archived_at' | 'archived_by'>;

/** Archives an Object. It leaves the lists at once and comes back if refused. */
export async function archiveObject(objectId: string): Promise<void> {
  const putBack = await hideObjectFromLists(objectId);
  const { error } = await supabase.rpc('archive_object', { p_object: objectId });
  if (error) putBack();
  refreshAfterObjectLeft();
  if (error?.code === '42501') throw new Error(translate(ARCHIVE_REFUSED));
  if (error) throw new Error(translate(ARCHIVE_FAILED));
}

export async function restoreObject(objectId: string): Promise<void> {
  const { error } = await supabase.rpc('restore_object', { p_object: objectId });
  if (error?.code === '42501') throw new Error(translate(ARCHIVE_REFUSED));
  if (error) throw new Error(translate(RESTORE_FAILED));
  refreshAfterObjectLeft();
}

/** Deletes an archived Object for good, from the Archived list. */
export async function deleteArchivedObject(objectId: string): Promise<void> {
  await writeObjectDelete(objectId);
  refreshAfterObjectLeft();
}

/** Every archived Object the viewer can see, newest first. */
async function fetchArchivedObjects(): Promise<ArchivedObject[]> {
  const { data, error } = await supabase
    .from('objects')
    .select('id, name, color, activity_space_id, archived_at, archived_by')
    .not('archived_at', 'is', null)
    .order('archived_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as ArchivedObject[];
}

const NO_ARCHIVED: ArchivedObject[] = [];

/** The Space's archived Objects, and those the viewer was invited to. */
export function useArchivedObjects(spaceId: string | null) {
  const userId = useCurrentUserId();
  const mySpaceIds = useMySpaceIds();
  const query = useQuery({
    queryKey: ['archived-objects', userId],
    queryFn: fetchArchivedObjects,
    enabled: Boolean(userId),
  });
  const all = query.data ?? NO_ARCHIVED;
  const objects = useMemo(() => all.filter((o) => objectInSpace(o, spaceId, mySpaceIds)), [all, spaceId, mySpaceIds]);
  return { objects, loading: query.isPending && Boolean(userId) };
}

/**
 * One Object by id, archived or not, in the explorer shape. Lists leave
 * archived Objects out, so a link to one is resolved here. Cached under the
 * explorer prefix, so Element edits patch it and Object changes refresh it.
 */
async function fetchObjectById(objectId: string, signal: AbortSignal): Promise<ExplorerData> {
  const { data, error } = await supabase.rpc('get_explorer_data', { p_object_id: objectId }).abortSignal(signal);
  if (error) throw error;
  return normalizeExplorerData(data as ExplorerData | null);
}

export function useObjectById(objectId: string | null) {
  const userId = useCurrentUserId();
  const enabled = Boolean(userId && objectId);
  const query = useQuery({
    queryKey: ['explorer', 'by-id', objectId, userId],
    queryFn: ({ signal }) => fetchObjectById(objectId!, signal),
    enabled,
  });
  return {
    object: query.data?.objects[0] ?? null,
    /** True once the read has answered (or there is nothing to read). */
    settled: !enabled || query.isFetched || query.isError,
  };
}
