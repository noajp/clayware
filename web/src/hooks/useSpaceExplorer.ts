'use client';

import { useMemo } from 'react';
import { objectInSpace } from '@/Function/space/objectInSpace';
import { useObjects } from '@/hooks/useSupabase';

/** The Space's Objects with their Elements: every one the viewer reads, from
 *  one cache, narrowed to the Space. */
export function useSpaceExplorer(spaceId: string | null, domains: readonly { id: string }[]) {
  const query = useObjects(null);
  const ids = useMemo(() => new Set(domains.map((d) => d.id)), [domains]);
  const data = useMemo(() => ({ objects: query.data.objects.filter((o) => objectInSpace(o, spaceId, ids)), rootElements: [] }),
    [query.data, spaceId, ids]);
  return { ...query, data };
}
