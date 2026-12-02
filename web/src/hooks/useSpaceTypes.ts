'use client';

import { useMemo } from 'react';
import { addDomainElementType, addDomainObjectType, removeDomainElementType, useManagedDomainIds, useDomains } from '@/hooks/domainData';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';
import { byDomainOrder, mergeTypes, settingsErrorMessage, writeEach } from '@/Function/settings/spaceCatalog';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';

/** The rows the Space's types are read from: all of it the viewer can see, or
 *  the parts of it a guest was let into. */
export function useSpaceTypeRows() {
  const spaceId = useActiveSpaceId();
  const { data, refetch } = useSustainmentDomains();
  const { guestDomains } = useDomains();
  const rows = useMemo(() => [...(data.length ? data : guestDomains.filter((d) => d.activity_space_id === spaceId))].sort(byDomainOrder), [data, guestDomains, spaceId]);
  const ids = useMemo(() => rows.map((d) => d.id), [rows]);
  return { rows, ids, refetch };
}

/** The Space's Element and Object types, and adding to or taking from them:
 *  written in every place the viewer may, refused when there is none. */
export function useSpaceTypes() {
  const { rows, ids, refetch } = useSpaceTypeRows();
  const { managed } = useManagedDomainIds(ids);
  return useMemo(() => {
    const inEach = async (write: (id: string) => Promise<unknown>) => {
      const result = await writeEach(ids.filter((id) => managed.has(id)), write);
      await refetch();
      if (result.saved.length === 0) throw result.error ?? new Error(settingsErrorMessage({ code: '42501' }));
    };
    return {
      elementTypes: mergeTypes(rows, 'element').map((type) => type.name),
      objectTypes: mergeTypes(rows, 'object').map((type) => type.name),
      canAdd: ids.some((id) => managed.has(id)),
      addElementType: (name: string) => inEach((id) => addDomainElementType(id, name)),
      removeElementType: (name: string) => inEach((id) => removeDomainElementType(id, name)),
      addObjectType: (name: string) => inEach((id) => addDomainObjectType(id, name)),
    };
  // `refetch` is made anew each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, ids, managed]);
}
