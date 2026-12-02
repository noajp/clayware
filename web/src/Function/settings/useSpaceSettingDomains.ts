'use client';

import { useMemo } from 'react';
import { useManagedDomainIds } from '@/hooks/domainData';
import { useSustainmentDomains } from '@/hooks/useSustainmentDomains';
import { byDomainOrder } from './spaceCatalog';

/** How much of the Space the viewer may change. */
export type SettingsReach = 'all' | 'some' | 'none';

/** The rows the Space's settings are read from — every one the viewer can see,
 *  with or without a membership of it, in the order that settles a
 *  disagreement — and the ones they may write. */
export function useSpaceSettingDomains() {
  const { data, loading, error } = useSustainmentDomains();
  const domains = useMemo(() => [...data].sort(byDomainOrder), [data]);
  const ids = useMemo(() => domains.map((d) => d.id), [domains]);
  const roles = useManagedDomainIds(ids);
  const writable = useMemo(() => domains.filter((d) => roles.managed.has(d.id)), [domains, roles.managed]);
  const reach: SettingsReach = writable.length === 0 ? 'none' : writable.length === domains.length ? 'all' : 'some';
  return {
    domains, ids, writable, reach,
    loading: loading || roles.loading,
    error: error ?? roles.error,
  };
}
