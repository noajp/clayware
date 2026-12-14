'use client';

import { PortfolioAssumptions } from '@/ActivitySpace/work/portfolio/PortfolioAssumptions';
import { usePortfolioIntentContext } from '@/ActivitySpace/work/portfolio/PortfolioIntent';
import type { WidgetHost } from '../types';

/** Assumptions — one of the Portfolio's hand-written Intent sections. Reads through
 *  the surface's shared Intent context; see PortfolioIntent.tsx for why the
 *  read cannot be per-widget. */
export function PortfolioAssumptionsWidget({ host }: { host: WidgetHost }) {
  const portfolio = usePortfolioIntentContext();
  if (!portfolio) return null;
  return (
    <PortfolioAssumptions
      portfolio={portfolio}
      onOpenObject={(objectId) => host.onNavigate?.({ objectId })}
    />
  );
}
