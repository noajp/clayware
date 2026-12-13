'use client';

import type { ReactNode } from 'react';
import { formatAge } from '@/Function/shared/dateUtils';

// One artifact in a list (a notebook, a deck): Artifacts' list and Note's
// notebook list draw their rows the same way, under IslandColumns — 36px
// rows, the mark 30px in, the name 8px after it, the columns after the name
// and the last change at the right end.

/** The row's box. Compact packs it to 28px. */
export const artifactRowClass = (compact = false) =>
  `group/row flex w-full items-center gap-3 rounded-md px-[18px] text-left hover:bg-muted/40 ${compact ? 'h-7' : 'h-9'}`;

/** The mark and the name (or a control standing in for the name). */
export function ArtifactRowName({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="flex shrink-0 items-center text-muted-foreground">{icon}</span>
      {children}
    </span>
  );
}

/** The last change, at the row's right end. */
export function ArtifactRowUpdated({ at }: { at: string | null | undefined }) {
  return <span className="w-16 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{at ? formatAge(at, true) : '—'}</span>;
}
