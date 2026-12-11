'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';
import { getCachedMilestoneColor, usePreference } from '@/Function/settings/preferencesStore';
import { milestoneColor } from './milestoneColor';

/** The colour milestones draw in, as the person set it (red unless changed). */
export function useMilestoneColor(): string {
  return milestoneColor(usePreference(getCachedMilestoneColor));
}

/**
 * A milestone's mark, the one every surface draws (the Milestones widget,
 * the timelines, the Settings choices): a diamond outlined in the milestone
 * colour (red unless the person changed it), filled clockwise from the top
 * as its work is done (`progress` 0..1) — an empty outline before anything
 * is done, solid when all of it is. `late` (past its date with work left)
 * draws it red whatever colour is picked; `color` draws it in another
 * colour (a Settings choice). Inside the outline is the card, so it reads
 * the same over a timeline's bars as on a page.
 */
export function ProgressDiamond({ progress = 0, size = 20, className, color: override, late = false }: {
  progress?: number; size?: number; className?: string; color?: string; late?: boolean;
}) {
  const clip = useId();
  const picked = useMilestoneColor();
  const color = late ? 'var(--status-danger)' : override ?? picked;
  const p = Math.max(0, Math.min(1, progress));
  // A rhombus taller than it is wide, inside a 16-unit box.
  const shape = 'M8 0.9 L12.6 8 L8 15.1 L3.4 8 Z';
  // The wedge swept so far, from 12 o'clock clockwise around the center.
  const angle = p * 2 * Math.PI;
  const r = 12;
  const x = 8 + r * Math.sin(angle);
  const y = 8 - r * Math.cos(angle);
  const wedge = p >= 1 ? null : `M8 8 L8 ${8 - r} A${r} ${r} 0 ${p > 0.5 ? 1 : 0} 1 ${x.toFixed(3)} ${y.toFixed(3)} Z`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={cn('shrink-0', className)} aria-hidden>
      <defs><clipPath id={clip}><path d={shape} /></clipPath></defs>
      <path d={shape} style={{ fill: 'var(--card)' }} />
      {p > 0 && (p >= 1
        ? <path d={shape} style={{ fill: color }} />
        : <path d={wedge ?? ''} clipPath={`url(#${clip})`} style={{ fill: color }} />)}
      <path d={shape} strokeLinejoin="round" style={{ fill: 'none', stroke: color, strokeWidth: 1.8 }} />
    </svg>
  );
}
