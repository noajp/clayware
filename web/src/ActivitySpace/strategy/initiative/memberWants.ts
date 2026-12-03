/** What was asked for and not read back yet: id → in (true) or out (false). */
export type MemberWants = ReadonlyMap<string, boolean>;

/** The members as asked for: what the database last said, with each want on top. */
export function withWants(actual: readonly string[], wants: MemberWants): string[] {
  const kept = actual.filter((id) => wants.get(id) !== false);
  const here = new Set(kept);
  return [...kept, ...[...wants].filter(([id, want]) => want && !here.has(id)).map(([id]) => id)];
}

/** The wants the database does not show yet; the same map when none is met. */
export function openWants(actual: readonly string[], wants: MemberWants): MemberWants {
  const here = new Set(actual);
  const open = [...wants].filter(([id, want]) => here.has(id) !== want);
  return open.length === wants.size ? wants : new Map(open);
}
