'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { selectIn } from '@/hooks/chunkedIn';
import { supabase } from '@/lib/supabase';
import type { Worker } from '@/types/database';

export interface NoteEdit {
  at: string;
  /** auth user id of whoever saved the page last. */
  by: string | null;
}

/** Who saved each of these pages last, and when (their saved bodies, not
 *  their names), with those people's own Workers for their faces. */
export function useNoteEdits(pageIds: readonly string[]) {
  const sorted = useMemo(() => [...new Set(pageIds)].sort(), [pageIds]);
  const edits = useQuery({
    queryKey: ['note-edits', sorted.join(',')],
    queryFn: () => selectIn<{ note_id: string; updated_by: string | null; updated_at: string }>(sorted, (chunk) =>
      supabase.from('note_contents').select('note_id, updated_by, updated_at').in('note_id', chunk)),
    enabled: sorted.length > 0,
    staleTime: 30_000,
  });
  const userIds = useMemo(() => [...new Set((edits.data ?? []).flatMap((r) => (r.updated_by ? [r.updated_by] : [])))].sort(), [edits.data]);
  const people = useQuery({
    queryKey: ['note-editors', userIds.join(',')],
    queryFn: () => selectIn<Worker>(userIds, (chunk) =>
      supabase.from('workers').select('*').in('user_id', chunk).eq('type', 'human').is('object_id', null)),
    enabled: userIds.length > 0,
    staleTime: 60_000,
  });
  return useMemo(() => ({
    edits: new Map<string, NoteEdit>((edits.data ?? []).map((r) => [r.note_id, { at: r.updated_at, by: r.updated_by }])),
    workerOf: new Map<string, Worker>((people.data ?? []).flatMap((w) => (w.user_id ? [[w.user_id, w] as const] : []))),
  }), [edits.data, people.data]);
}
