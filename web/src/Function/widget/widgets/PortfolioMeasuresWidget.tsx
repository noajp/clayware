'use client';

import { PortfolioMeasures } from '@/ActivitySpace/work/portfolio/PortfolioMeasures';
import { usePortfolioIntentContext } from '@/ActivitySpace/work/portfolio/PortfolioIntent';

/** Measures — the conditions this Portfolio is held to, and whether they are
 *  being met. Reads through the surface's shared Intent context; see
 *  PortfolioIntent.tsx for why the read cannot be per-widget. */
export function PortfolioMeasuresWidget() {
  const portfolio = usePortfolioIntentContext();
  if (!portfolio) return null;
  return <PortfolioMeasures portfolio={portfolio} />;
}
