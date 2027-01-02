// The colour behind a person's initial, where they have no picture. It comes
// from the name, so the same person has the same colour on every screen and
// nothing is stored. The colours are --person-1 to --person-8 in globals.css:
// each dark enough for white text, and none a status colour (red, yellow).

const COUNT = 8;

/** Pure. */
export function personColor(name: string | null | undefined): string {
  // FNV-1a, folded: short names that differ in one character still spread out.
  let h = 2166136261;
  for (const ch of (name ?? '').trim()) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  return `var(--person-${(((h ^ (h >>> 15)) >>> 0) % COUNT) + 1})`;
}
