'use client';

import { useMemo } from 'react';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useMySpaceIds } from '@/Function/space/mySpaces';
import { objectInSpace } from '@/Function/space/objectInSpace';
import { useObjects } from '@/hooks/useSupabase';

/** The Space's Objects with their Elements, and those the viewer was invited
 *  to: every one they read, from one cache, narrowed. */
export function useSpaceExplorer(of?: string | null) {
  const activeSpaceId = useActiveSpaceId();
  const spaceId = of ?? activeSpaceId;
  const query = useObjects();
  const mySpaceIds = useMySpaceIds();
  const data = useMemo(() => ({ objects: query.data.objects.filter((o) => objectInSpace(o, spaceId, mySpaceIds)), rootElements: [] }),
    [query.data, spaceId, mySpaceIds]);
  return { ...query, data };
}

/** The Space's own Objects with their Elements, without those the viewer was
 *  invited to from outside it. */
export function useOwnSpaceExplorer() {
  const spaceId = useActiveSpaceId();
  const query = useObjects();
  const data = useMemo(() => ({ objects: query.data.objects.filter((o) => !!spaceId && o.activity_space_id === spaceId), rootElements: [] }),
    [query.data, spaceId]);
  return { ...query, data };
}
