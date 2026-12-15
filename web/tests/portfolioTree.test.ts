import { describe, expect, it } from 'vitest';
import { buildPortfolioTree, flattenPortfolioTree, planPortfolioDrop } from '../src/ActivitySpace/work/portfolio/portfolioTree';

const s = (id: string, parentIds: string[] = [], objectIds: string[] = [], created_at = '2026-11-01T00:00:00Z') =>
  ({ id, name: id, vision_id: null, parentIds, objectIds, created_at });

describe('buildPortfolioTree', () => {
  const list = [
    s('B', [], [], '2026-11-02T00:00:00Z'), s('A', [], [], '2026-11-01T00:00:00Z'),
    s('A1', ['A'], [], '2026-11-03T00:00:00Z'), s('A2', ['A'], [], '2026-11-04T00:00:00Z'),
    s('A1x', ['A1']), s('lost', ['gone']),
  ];
  it('nests by parent, oldest first, and keeps one whose parent is missing at the top', () => {
    const tree = buildPortfolioTree(list);
    expect(tree.map((n) => n.portfolio.id)).toEqual(['A', 'lost', 'B']);
    const a = tree.find((n) => n.portfolio.id === 'A')!;
    expect(a.children.map((n) => [n.portfolio.id, n.depth])).toEqual([['A1', 1], ['A2', 1]]);
    expect(a.children[0].children[0].portfolio.id).toBe('A1x');
    expect(a.children[0].children[0].key).toBe('A/A1/A1x');
  });
  it('flattens depth first and skips folded rows', () => {
    const tree = buildPortfolioTree(list);
    expect(flattenPortfolioTree(tree, () => true).map((n) => n.portfolio.id)).toEqual(['A', 'A1', 'A1x', 'A2', 'lost', 'B']);
    expect(flattenPortfolioTree(tree, (key) => key !== 'A/A1').map((n) => n.portfolio.id)).toEqual(['A', 'A1', 'A2', 'lost', 'B']);
  });
  it('shows a Portfolio under each of its parents', () => {
    const tree = buildPortfolioTree([s('P'), s('Q'), s('shared', ['P', 'Q'])]);
    expect(flattenPortfolioTree(tree, () => true).map((n) => n.key)).toEqual(['P', 'P/shared', 'Q', 'Q/shared']);
  });
  it('lifts Portfolios caught in a loop so each appears', () => {
    const tree = buildPortfolioTree([s('X', ['Y']), s('Y', ['X']), s('C')]);
    const all = flattenPortfolioTree(tree, () => true).map((n) => n.portfolio.id);
    expect(new Set(all)).toEqual(new Set(['X', 'Y', 'C']));
    expect(all.length).toBe(3);
  });
});

describe('sibling order', () => {
  it('puts dragged-into order first, then the unmoved oldest first', () => {
    const tree = buildPortfolioTree([
      { ...s('a', [], [], '2026-11-01T00:00:00Z') },
      { ...s('b', [], [], '2026-11-02T00:00:00Z'), order_index: 1 },
      { ...s('c', [], [], '2026-11-03T00:00:00Z'), order_index: 0 },
    ]);
    expect(tree.map((n) => n.portfolio.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('planPortfolioDrop', () => {
  const tree = buildPortfolioTree([
    s('a', [], [], '2026-11-01T00:00:00Z'),
    s('b', [], [], '2026-11-02T00:00:00Z'),
    s('a1', ['a'], [], '2026-11-03T00:00:00Z'),
    s('a2', ['a'], [], '2026-11-04T00:00:00Z'),
  ]);
  it('reorders within a level', () => {
    expect(planPortfolioDrop(tree, 'a/a2', 'a/a1', 'before')).toEqual({ id: 'a2', fromParentId: 'a', toParentId: 'a', siblingIds: ['a2', 'a1'] });
  });
  it('moves a row to the top level', () => {
    expect(planPortfolioDrop(tree, 'a/a1', 'b', 'after')).toEqual({ id: 'a1', fromParentId: 'a', toParentId: null, siblingIds: ['a', 'b', 'a1'] });
  });
  it('nests a row inside another, last', () => {
    expect(planPortfolioDrop(tree, 'b', 'a', 'inside')).toEqual({ id: 'b', fromParentId: null, toParentId: 'a', siblingIds: ['a1', 'a2', 'b'] });
  });
  it('refuses a drop onto itself or into its own branch', () => {
    expect(planPortfolioDrop(tree, 'a', 'a', 'inside')).toBeNull();
    expect(planPortfolioDrop(tree, 'a', 'a/a1', 'after')).toBeNull();
  });
});
