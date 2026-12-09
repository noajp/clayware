import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { getQueryClient } from '@/lib/queryClient';
import { selectIn } from '@/hooks/chunkedIn';
import type { DependencyKind } from '@/Function/shared/objectDependencyModel';
import type { Json } from '@/types/database';

// Element dependencies: element_edges rows of type 'depends_on', `to_element`
// waiting for `from_element`. Which ends they tie (Function/shared/
// objectDependencyModel) rides in attributes.kind; a row without one is 'fs'.

/** One dependency as a list of Elements draws it. */
export interface ElementDependencyEdge {
  id: string;
  from_element: string;
  to_element: string;
  attributes: Json | null;
}

/** Kept current by Function/sync/deltaStream (edges drawn or cut by anyone)
 *  and by the writers below (so the person who drew it sees it at once). */
export const ELEMENT_DEPENDENCIES_QUERY_PREFIX = ['element-dependencies'] as const;
const NO_EDGES: ElementDependencyEdge[] = [];

const refreshDependencies = () =>
  getQueryClient().invalidateQueries({ queryKey: ELEMENT_DEPENDENCIES_QUERY_PREFIX });

/** Records that `waiting` waits for `first`, tying the ends `kind` names. */
export async function addElementDependency(first: string, waiting: string, kind: DependencyKind = 'fs'): Promise<void> {
  const { error } = await supabase.from('element_edges')
    .insert({ from_element: first, to_element: waiting, edge_type: 'depends_on', attributes: { kind } });
  if (error) throw new Error(error.message);
  await refreshDependencies();
}

/** Changes which ends an Element dependency ties, keeping its other attributes. */
export async function setElementDependencyKind(edgeId: string, kind: DependencyKind): Promise<void> {
  const { data: row, error: readError } = await supabase.from('element_edges').select('attributes').eq('id', edgeId).maybeSingle();
  if (readError) throw new Error(readError.message);
  const attributes = { ...((row?.attributes as Record<string, Json> | null) ?? {}), kind };
  const { error } = await supabase.from('element_edges').update({ attributes }).eq('id', edgeId);
  if (error) throw new Error(error.message);
  await refreshDependencies();
}

export async function removeElementDependency(edgeId: string): Promise<void> {
  const { error } = await supabase.from('element_edges').delete().eq('id', edgeId);
  if (error) throw new Error(error.message);
  await refreshDependencies();
}

async function fetchDependencies(elementIds: string[]): Promise<ElementDependencyEdge[]> {
  return selectIn(elementIds, (chunk) =>
    supabase.from('element_edges')
      .select('id, from_element, to_element, attributes')
      .eq('edge_type', 'depends_on')
      .in('to_element', chunk),
  );
}

/** The dependencies whose waiting Element is one of `elementIds`. The lists
 *  of Elements (get_explorer_data) carry no edges, so a screen that draws
 *  them reads them here. */
export function useElementDependencies(elementIds: string[], enabled = true): ElementDependencyEdge[] {
  // Callers rebuild the ids array every render: key on the sorted membership.
  const idsKey = useMemo(() => [...elementIds].sort().join('\n'), [elementIds]);
  const query = useQuery({
    queryKey: [...ELEMENT_DEPENDENCIES_QUERY_PREFIX, idsKey],
    queryFn: () => fetchDependencies(idsKey.split('\n')),
    enabled: enabled && !!idsKey,
    placeholderData: keepPreviousData,
    gcTime: 5 * 60_000,
  });
  return query.data ?? NO_EDGES;
}
