'use client';

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { NoteFolder } from '@/Function/notebook/noteFolders';

// One's own Note folders (note_folders). Each is its creator's alone, like
// their notes, so the list is the signed-in person's.

const key = (me: string | null) => ['note-folders', me] as const;

interface NoteFolderRow { id: string; name: string; order_index: number }
const toFolder = (r: NoteFolderRow): NoteFolder => ({ id: r.id, name: r.name, orderIndex: r.order_index });

/** Pure. The table is not there yet (a database the migration has not
 *  reached): Note works without folders. */
const missingTable = (e: { code?: string } | null) => e?.code === '42P01' || e?.code === 'PGRST205';

export function useNoteFolders() {
  const me = useCurrentUserId();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: key(me),
    queryFn: async (): Promise<{ folders: NoteFolder[]; available: boolean }> => {
      const { data, error } = await supabase.from('note_folders').select('id, name, order_index')
        .eq('created_by', me!).order('order_index', { ascending: true });
      if (missingTable(error)) return { folders: [], available: false };
      if (error) throw error;
      return { folders: (data ?? []).map(toFolder), available: true };
    },
    enabled: !!me,
    staleTime: 30_000,
  });
  const folders = useMemo(() => query.data?.folders ?? [], [query.data]);
  const setFolders = useCallback((update: (prev: NoteFolder[]) => NoteFolder[]) => {
    qc.setQueryData(key(me), (prev: { folders: NoteFolder[]; available: boolean } | undefined) =>
      ({ available: prev?.available ?? true, folders: update(prev?.folders ?? []) }));
  }, [me, qc]);
  const refetch = useCallback(() => qc.invalidateQueries({ queryKey: key(me) }), [me, qc]);

  /** A new folder, last in the list. */
  const createFolder = useCallback(async (name: string): Promise<NoteFolder> => {
    const last = folders.reduce((m, f) => Math.max(m, f.orderIndex), 0);
    const { data, error } = await supabase.from('note_folders')
      .insert({ name, order_index: last + 1 }).select('id, name, order_index').single();
    if (error) throw error;
    const folder = toFolder(data);
    setFolders((prev) => [...prev, folder]);
    return folder;
  }, [folders, setFolders]);

  const renameFolder = useCallback(async (id: string, name: string) => {
    setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
    const { error } = await supabase.from('note_folders').update({ name, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) { void refetch(); throw error; }
  }, [refetch, setFolders]);

  /** Deletes the folder; its notebooks stay, loose (the database sets their
   *  folder to null). */
  const deleteFolder = useCallback(async (id: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== id));
    const { error } = await supabase.from('note_folders').delete().eq('id', id);
    if (error) { void refetch(); throw error; }
  }, [refetch, setFolders]);

  return {
    folders,
    /** False until the database has note_folders: hide making folders. */
    available: query.data?.available ?? false,
    loading: !!me && query.isPending,
    createFolder,
    renameFolder,
    deleteFolder,
  };
}
