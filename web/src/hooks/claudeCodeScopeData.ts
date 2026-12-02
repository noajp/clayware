'use client';

import { useQuery } from '@tanstack/react-query';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { supabase } from '@/lib/supabase';
import { handoffBlock, type HandoffBlock } from '@/Function/team/claudeCodeHandoff';

// Whether Claude Code can take an Element: the development Space the
// dispatcher works from (dev_control) against the Space of the Element's
// Object.

export interface ClaudeCodeScope {
  block: HandoffBlock | null;
  /** The development Space's name, to say where the Element has to be. */
  devSpaceName: string | null;
  loading: boolean;
}

async function devSpaceId(): Promise<string | null> {
  const { data, error } = await supabase.from('dev_control').select('activity_space_id').eq('id', 1).maybeSingle();
  if (!error) return data?.activity_space_id ?? null;
  if (!isNotThereYet(error)) throw error;
  // Until the database has the column: the Space of its Domain.
  const before = await supabase.from('dev_control').select('domain:domains(activity_space_id)').eq('id', 1).maybeSingle();
  if (before.error) throw before.error;
  return (before.data as { domain: { activity_space_id: string | null } | null } | null)?.domain?.activity_space_id ?? null;
}

export function useClaudeCodeScope(objectId: string | null): ClaudeCodeScope {
  const dev = useQuery({
    queryKey: ['dev-control-space'],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const id = await devSpaceId();
      const space = id ? await supabase.from('activity_spaces').select('name').eq('id', id).maybeSingle() : null;
      if (space?.error) throw space.error;
      return { id, name: space?.data?.name ?? null };
    },
  });
  const own = useQuery({
    queryKey: ['object-space', objectId],
    enabled: !!objectId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('objects')
        .select('activity_space_id').eq('id', objectId!).maybeSingle();
      if (error) throw error;
      return data?.activity_space_id ?? null;
    },
  });
  const loading = dev.isPending || (!!objectId && own.isPending);
  return {
    block: loading ? null : handoffBlock({ elementSpaceId: objectId ? own.data ?? null : null, devSpaceId: dev.data?.id ?? null }),
    devSpaceName: dev.data?.name ?? null,
    loading,
  };
}
