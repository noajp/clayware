'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hydrateLabelColors } from '@/Function/shared/labelColor';
import { EMPTY_SPACE_SETTINGS, isNotThereYet, settingsOfDomains, type SpaceSettings, type TypeKind } from '@/Function/settings/spaceCatalog';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useSpaceRoleQuery } from '@/Function/space/data';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';

// A Space's settings: one space_settings row. Its members read it, and people
// invited to one of its Objects; its owners change it. Every change goes
// through an RPC that names only the keys it is about, so two at once both land.

const SETTINGS_KEY = ['space-settings'] as const;
const COLUMNS = 'element_types, object_types, element_type_icons, object_type_icons, label_colors, risk_thresholds';

export async function fetchSpaceSettings(spaceId: string): Promise<SpaceSettings> {
  const { data, error } = await supabase.from('space_settings').select(COLUMNS).eq('activity_space_id', spaceId).maybeSingle();
  if (!error) return data ?? EMPTY_SPACE_SETTINGS;
  if (!isNotThereYet(error)) throw error;
  // Until the database has the row: what the Space's Domains hold.
  const before = await supabase.from('domains').select(`id, order_index, created_at, ${COLUMNS}`).eq('activity_space_id', spaceId);
  if (before.error) throw before.error;
  return settingsOfDomains(before.data ?? []);
}

/** A Space's settings (the open one's unless another is named), and whether
 *  the viewer may change them. */
export function useSpaceSettings(of?: string | null) {
  const userId = useCurrentUserId();
  const activeSpaceId = useActiveSpaceId();
  const spaceId = of ?? activeSpaceId;
  const query = useQuery({
    queryKey: [...SETTINGS_KEY, userId, spaceId],
    enabled: !!userId && !!spaceId,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: () => fetchSpaceSettings(spaceId!),
  });
  const role = useSpaceRoleQuery(spaceId);
  // Label chips everywhere read the Space's picked colours from one catalogue.
  const colors = query.data?.label_colors;
  useEffect(() => { if (spaceId && colors) hydrateLabelColors(spaceId, colors); }, [spaceId, colors]);
  return {
    spaceId,
    settings: query.data ?? EMPTY_SPACE_SETTINGS,
    canEdit: role.data === 'owner',
    loading: !!userId && !!spaceId && (query.isPending || role.isPending),
    error: (query.error as Error | null) ?? (role.error as Error | null) ?? null,
  };
}

async function changed(): Promise<void> {
  await getQueryClient().invalidateQueries({ queryKey: SETTINGS_KEY });
}

type MapKey = 'element_type_icons' | 'object_type_icons' | 'label_colors' | 'risk_thresholds';

/** Set and remove keys of one of the Space's maps, leaving the others. */
export async function mergeSpaceSetting(
  spaceId: string, key: MapKey, patch: { set?: Record<string, string | number>; remove?: string[] },
): Promise<void> {
  const { error } = await supabase.rpc('merge_space_setting', {
    p_space_id: spaceId, p_key: key, p_set: patch.set ?? {}, p_remove: patch.remove ?? [],
  });
  if (error) throw error;
  await changed();
}

/** Add a type to the Space's list, or take one off it with its icon. Rows
 *  that already carry a type keep their value. */
export async function changeSpaceTypes(spaceId: string, kind: TypeKind, change: { add?: string; remove?: string }): Promise<void> {
  const { error } = await supabase.rpc('change_space_types', {
    p_space_id: spaceId, p_kind: kind, p_add: change.add ?? '', p_remove: change.remove ?? '',
  });
  if (error) throw error;
  await changed();
}

/** The colour of one label, picked from an Element. */
export const setSpaceLabelColor = (spaceId: string, name: string, colorKey: string): Promise<void> =>
  mergeSpaceSetting(spaceId, 'label_colors', { set: { [name]: colorKey } });
