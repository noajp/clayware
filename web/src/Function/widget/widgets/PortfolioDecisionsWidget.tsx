'use client';

import { PortfolioDecisions } from '@/ActivitySpace/work/portfolio/PortfolioDecisions';
import { usePortfolioIntentContext } from '@/ActivitySpace/work/portfolio/PortfolioIntent';
import type { WidgetHost } from '../types';

/** Decisions — one of the Portfolio's hand-written Intent sections. Reads through
 *  the surface's shared Intent context; see PortfolioIntent.tsx for why the
 *  read cannot be per-widget. */
export function PortfolioDecisionsWidget({ host }: { host: WidgetHost }) {
  const portfolio = usePortfolioIntentContext();
  if (!portfolio) return null;
  return (
    <PortfolioDecisions
      portfolio={portfolio}
      onOpenObject={(objectId) => host.onNavigate?.({ objectId })}
    />
  );
}
