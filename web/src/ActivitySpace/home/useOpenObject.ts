'use client';

import { useCallback, useEffect, useRef } from 'react';
import { fetchObjectSpace } from '@/hooks/objectData';
import { getActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useMySpaceIds } from '@/Function/space/mySpaces';
import { objectInSpace } from '@/Function/space/objectInSpace';
import type { NavigationState } from '@/types/navigation';

/**
 * Opens an Object that shows in the open Space. Resolves to false when it is
 * of another of the viewer's Spaces, or not theirs to see; a newer call, or a
 * Space switch in between, drops the older one silently — its failure
 * included, so a stale error cannot trigger the caller's fallback.
 */
export function useOpenObject({ onNavigate, onViewChange }: {
  onNavigate?: (nav: Partial<NavigationState>) => void;
  onViewChange?: (view: string) => void;
}) {
  const mySpaceIds = useMySpaceIds();
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);

  return useCallback(async (objectId: string): Promise<boolean> => {
    const mine = ++request.current;
    const space = getActiveSpaceId();
    const superseded = () => mine !== request.current || getActiveSpaceId() !== space;
    let found: Awaited<ReturnType<typeof fetchObjectSpace>>;
    try {
      found = await fetchObjectSpace(objectId);
    } catch (error) {
      if (superseded()) return true;
      throw error;
    }
    if (superseded()) return true;
    if (!found || !objectInSpace(found, space, mySpaceIds)) return false;
    onNavigate?.({ objectId });
    onViewChange?.('objects');
    return true;
  }, [onNavigate, onViewChange, mySpaceIds]);
}
