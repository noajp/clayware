'use client';

import { useMemo } from 'react';
import { useDomains } from '@/hooks/useSupabase';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';

/** Every Domain the viewer may open from this Space: the Space's that they
 *  can see, in the order kept, then those they were invited to from outside. */
export function useVisibleDomains() {
  const { guestDomains, refetch: refetchMember } = useDomains();
  const { data: spaceDomains, loading, refetch: refetchSpace } = useSustainmentDomains();
  const domains = useMemo(() => {
    const own = [...spaceDomains].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    const ids = new Set(own.map((d) => d.id));
    return [...own, ...guestDomains.filter((d) => !ids.has(d.id))];
  }, [spaceDomains, guestDomains]);
  const refetch = async () => { await Promise.all([refetchMember(), refetchSpace()]); };
  return { domains, loading, refetch };
}
