// The Space an AI entry works in (the Agent panel's open Space, an
// Element's run, a Portfolio conversation) bounds what the AI finds there.
// RLS answers "may this person see it"; a person in two companies' Spaces
// may see both, but the Agent working in one must not list, search or carry the
// other's records into it. So every listing and search, run inside a Space,
// keeps to rows that belong to that Space. A record named by its id (one the
// person pasted, or one a bounded listing returned) is still read as RLS
// allows. The outside agent (MCP, API) has no ambient Space and is not bound.
//
// An Object says its Space (objects.activity_space_id); an Element belongs to
// its Object's, through an embed joined with !inner so the filter drops the
// rest. A Note linked to an Object belongs to that Object's Space here; a
// notebook placed in a Space's Artifacts folder is found through its folder
// (contextTools.ts).

export type ScopedKind = "object" | "element" | "note";

const EMBED: Record<ScopedKind, string | null> = {
  object: null,
  element: "space_object:objects!elements_object_id_fkey!inner(activity_space_id)",
  note: "space_object:objects!notes_linked_object_id_fkey!inner(activity_space_id)",
};
const PATH: Record<ScopedKind, string> = {
  object: "activity_space_id",
  element: "space_object.activity_space_id",
  note: "space_object.activity_space_id",
};

/** Pure. The select list, with the join to the Space when bounded by one. */
export function spaceSelect(kind: ScopedKind, columns: string, spaceId: string | null): string {
  const embed = EMBED[kind];
  return spaceId && embed ? `${columns}, ${embed}` : columns;
}

/** A query bounded to the Space, when there is one. Unconstrained in Q:
 *  checking a query builder against a shape is too deep for the compiler. */
export function inSpace<Q>(q: Q, kind: ScopedKind, spaceId: string | null): Q {
  return spaceId ? (q as unknown as { eq: (column: string, value: string) => Q }).eq(PATH[kind], spaceId) : q;
}

/** Pure. Rows without the join the bound added. */
export function withoutSpaceJoin<T>(rows: T[] | null | undefined): T[] {
  return (rows ?? []).map((r) => {
    if (!r || typeof r !== "object") return r;
    const { space_object: _o, ...rest } = r as Record<string, unknown>;
    return rest as T;
  });
}

/**
 * Pure. A tool's `spaceId` argument inside an entry bound to a Space: one
 * naming another Space is refused; a read that leaves it out keeps to the
 * entry's Space. A write that leaves it out keeps its own meaning (a
 * personal memory stays personal). Outside a Space, the input is as given.
 */
export function bindSpaceInput(
  input: Record<string, unknown>,
  opts: { takesSpaceId: boolean; read: boolean; spaceId: string | null },
): { ok: true; input: Record<string, unknown> } | { ok: false; error: string } {
  if (!opts.spaceId || !opts.takesSpaceId) return { ok: true, input };
  const given = typeof input.spaceId === "string" ? input.spaceId.trim() : "";
  if (given && given !== opts.spaceId) {
    return { ok: false, error: "この会話は開いている Space の中で動いています。ほかの Space のものは扱えません。" };
  }
  if (!given && opts.read) return { ok: true, input: { ...input, spaceId: opts.spaceId } };
  return { ok: true, input };
}
