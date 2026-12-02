'use client';

import { useMemo } from 'react';
import { addDomainElementType, addDomainObjectType, removeDomainElementType } from '@/hooks/useSupabase';
import { useVisibleDomains } from '@/hooks/useVisibleDomains';

const union = (lists: readonly (readonly string[] | null | undefined)[]) => [...new Set(lists.flatMap((l) => l ?? []))];

/** Run one write in each place the types are kept; what the viewer may not
 *  change in one place is not a failure while another took it. */
async function inEach(ids: readonly string[], write: (id: string) => Promise<unknown>): Promise<void> {
  const results = await Promise.allSettled(ids.map(write));
  const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (refused && !results.some((r) => r.status === 'fulfilled')) throw refused.reason;
}

/** The Space's Element and Object types, and adding to or taking from them. */
export function useSpaceTypes() {
  const { domains, refetch } = useVisibleDomains();
  return useMemo(() => {
    const ids = domains.map((d) => d.id);
    return {
      elementTypes: union(domains.map((d) => d.element_types)),
      objectTypes: union(domains.map((d) => d.object_types)),
      addElementType: async (name: string) => { await inEach(ids, (id) => addDomainElementType(id, name)); await refetch(); },
      removeElementType: async (name: string) => { await inEach(ids, (id) => removeDomainElementType(id, name)); await refetch(); },
      addObjectType: async (name: string) => { await inEach(ids, (id) => addDomainObjectType(id, name)); await refetch(); },
    };
  // `refetch` is made anew each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domains]);
}
