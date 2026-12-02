'use client';

import { useMemo } from 'react';
import { addDomainElementType, addDomainObjectType, removeDomainElementType, useManagedDomainIds, useDomains } from '@/hooks/domainData';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';
import { byDomainOrder, mergeTypes, settingsErrorMessage, typesOf, writeEach, writeProblem } from '@/Function/settings/spaceCatalog';

/** The rows a Space's types are read from: what the viewer can see of the open
 *  Space or, for an Object they were invited to (`domainId`, where it is
 *  filed), of the Space it belongs to. */
export function useSpaceTypeRows(domainId?: string | null) {
  const { data, refetch: refetchSpace } = useSustainmentDomains();
  const { guestDomains, refetch: refetchGuest } = useDomains();
  const rows = useMemo(() => {
    const invited = domainId ? guestDomains.find((d) => d.id === domainId) : undefined;
    const of = !invited ? data : guestDomains.filter((d) => d.id === invited.id
      || (!!invited.activity_space_id && d.activity_space_id === invited.activity_space_id));
    return [...of].sort(byDomainOrder);
  }, [data, guestDomains, domainId]);
  const refetch = async () => { await Promise.all([refetchSpace(), refetchGuest()]); };
  const ids = useMemo(() => rows.map((d) => d.id), [rows]);
  return { rows, ids, refetch };
}

/** The Space's Element and Object types, and adding to or taking from them:
 *  written in every place the viewer may, refused when there is none. */
export function useSpaceTypes(domainId?: string | null) {
  const { rows, ids, refetch } = useSpaceTypeRows(domainId);
  const { managed, loading } = useManagedDomainIds(ids);
  return useMemo(() => {
    // Until the roles are read, the database says who may.
    const inEach = async (of: readonly string[], write: (id: string) => Promise<unknown>) => {
      const result = await writeEach(loading ? of : of.filter((id) => managed.has(id)), write);
      await refetch();
      if (result.saved.length === 0) throw result.error ?? new Error(settingsErrorMessage({ code: '42501' }));
      const problem = loading ? null : writeProblem(result);
      if (problem) throw new Error(problem);
    };
    const holding = (name: string) => rows.filter((d) => typesOf(d, 'element').some((type) => type.toLowerCase() === name.toLowerCase())).map((d) => d.id);
    return {
      elementTypes: mergeTypes(rows, 'element').map((type) => type.name),
      objectTypes: mergeTypes(rows, 'object').map((type) => type.name),
      canAdd: ids.some((id) => managed.has(id)),
      addElementType: (name: string) => inEach(ids, (id) => addDomainElementType(id, name)),
      removeElementType: (name: string) => inEach(holding(name), (id) => removeDomainElementType(id, name)),
      addObjectType: (name: string) => inEach(ids, (id) => addDomainObjectType(id, name)),
    };
  // `refetch` is made anew each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, ids, managed, loading]);
}
