// Which definition a slot resolves to, shared by every server consumer
// (run-agent, plan-initiative, automations) so they cannot drift: a
// disabled definition behaves as if its slot were empty. Hierarchical
// slots fall through to the next candidate; a slot that is the whole
// contract (an automation's binding) is checked with usableDefinition and
// refused by the caller instead.

export interface DefinitionCandidate { id: string; name: string; enabled: boolean }
export interface DefinitionResolution { id: string | null; skippedDisabled: string[] }
export type DefinitionScope = "element" | "strategy" | "space";

/** First enabled candidate wins; the disabled names before it are reported. */
export function resolveDefinition(candidates: (DefinitionCandidate | null | undefined)[]): DefinitionResolution {
  const skippedDisabled: string[] = [];
  for (const c of candidates) {
    if (!c) continue;
    if (c.enabled) return { id: c.id, skippedDisabled };
    skippedDisabled.push(c.name);
  }
  return { id: null, skippedDisabled };
}

/** Pure. Resolves which definition applies to an Element and its scope
 *  (element > portfolio/strategy > space default; harness-index-in-context). */
export function resolveDefinitionWithScope(args: {
  ownId: string | null;
  portfolioIds: readonly string[];
  spaceDefaultId: string | null;
  byId: ReadonlyMap<string, DefinitionCandidate>;
}): { id: string | null; scope: DefinitionScope | null; skippedDisabled: string[] } {
  const candidates: (DefinitionCandidate | null)[] = [];
  const seen = new Set<string>();
  const push = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    candidates.push(args.byId.get(id) ?? null);
  };
  push(args.ownId);
  for (const pid of args.portfolioIds) push(pid);
  push(args.spaceDefaultId);
  const { id, skippedDisabled } = resolveDefinition(candidates);
  if (!id) return { id: null, scope: null, skippedDisabled };
  const scope: DefinitionScope = id === args.ownId
    ? "element"
    : args.portfolioIds.includes(id)
    ? "strategy"
    : "space";
  return { id, scope, skippedDisabled };
}

/** An automation's sole binding: the row itself, or null when missing/disabled. */
export function usableDefinition<T extends { enabled: boolean }>(row: T | null): T | null {
  return row && row.enabled ? row : null;
}
