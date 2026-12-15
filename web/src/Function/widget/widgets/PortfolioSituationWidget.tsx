'use client';

import { useMemo } from 'react';
import { useObjects, usePortfolios } from '@/hooks/useSupabase';
import { PortfolioSituation } from '@/ActivitySpace/work/portfolio/PortfolioSituation';
import type { WidgetHost } from '../types';

/**
 * Situation — is this Portfolio going to land.
 *
 * Reads the Phases its Objects' Elements sit in, so it needs the Objects
 * themselves rather than the flattened Element list the host resolves. It
 * fetches them itself: `useObjects` is query-cached, so asking again beside
 * the surface that already asked costs nothing.
 */
export function PortfolioSituationWidget({ host }: { host: WidgetHost }) {
  const { data: portfolios } = usePortfolios();
  const { data: explorer } = useObjects();

  const objectIds = useMemo(
    () => portfolios.find((s) => s.id === host.subject.id)?.objectIds ?? [],
    [portfolios, host.subject.id],
  );

  const allObjects = explorer.objects;

  return <PortfolioSituation objectIds={objectIds} allObjects={allObjects} />;
}
