import type { Portfolio, PortfolioChild, PortfolioObject, PortfolioWithObjects } from '@/types/database';

// The only place a Portfolio's Object set is derived (ADR 0017). The set is
// read from the portfolio_objects junction and from nothing else — in
// particular not from `portfolios.scope`, whose jsonb may still list
// Objects on rows written before the junction became the single source.
// That key is never consulted, so a stale one cannot disagree with the
// junction.
export function assemblePortfolios(
  portfolios: readonly Portfolio[],
  links: readonly PortfolioObject[],
  nesting: readonly PortfolioChild[],
): PortfolioWithObjects[] {
  const byPortfolio = new Map<string, string[]>();
  for (const link of links) {
    if (!byPortfolio.has(link.portfolio_id)) byPortfolio.set(link.portfolio_id, []);
    byPortfolio.get(link.portfolio_id)!.push(link.object_id);
  }
  // child_portfolio_id -> its parent_portfolio_id[] (DAG — multi-parent
  // allowed). Empty parentIds means the Portfolio is top-level, at the
  // root of the Portfolio list.
  const byChild = new Map<string, string[]>();
  for (const edge of nesting) {
    if (!byChild.has(edge.child_portfolio_id)) byChild.set(edge.child_portfolio_id, []);
    byChild.get(edge.child_portfolio_id)!.push(edge.parent_portfolio_id);
  }
  return portfolios.map((s) => ({
    ...s,
    objectIds: byPortfolio.get(s.id) ?? [],
    parentIds: byChild.get(s.id) ?? [],
  }));
}
