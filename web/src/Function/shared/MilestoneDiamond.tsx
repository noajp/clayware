'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';
import { getCachedMilestoneColor, usePreference } from '@/Function/settings/preferencesStore';
import { milestoneColor } from './milestoneColor';

/** The colour milestones draw in, as the person set it (red unless changed). */
export function useMilestoneColor(): string {
  return milestoneColor(usePreference(getCachedMilestoneColor));
}

// Diamond milestone marker — a single-date ◇ on a timeline. Originated in
// StrategyTimelineView (Object-band Portfolio Timeline); pulled out here so
// the Execution-layer Gantt can draw the same object_milestones rows without
// re-implementing the shape.

/**
 * A milestone on a timeline: a diamond a little taller than it is wide,
 * outlined in `color`, and a smaller solid one in its middle with a clear gap
 * between them, at the size the Detail screens' milestones take
 * (ProgressDiamond, 20px).
 */
export function MilestoneMark({ color, size = 20, className }: { color: string; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className={cn('shrink-0 drop-shadow-sm', className)} aria-hidden>
      <path d="M8 1 L13.4 8 L8 15 L2.6 8 Z" strokeLinejoin="round" style={{ fill: 'var(--card)', stroke: color, strokeWidth: 1.6 }} />
      <path d="M8 4.9 L10.4 8 L8 11.1 L5.6 8 Z" strokeLinejoin="round" style={{ fill: color }} />
    </svg>
  );
}

/**
 * A milestone's mark: a diamond outlined in the milestone colour (red unless
 * the person changed it), filled clockwise
 * from the top as its work is done (`progress` 0..1) — an empty outline
 * before anything is done, solid when all of it is.
 */
export function ProgressDiamond({ progress = 0, size = 20, className }: { progress?: number; size?: number; className?: string }) {
  const clip = useId();
  const color = useMilestoneColor();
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
      {p > 0 && (p >= 1
        ? <path d={shape} style={{ fill: color }} />
        : <path d={wedge ?? ''} clipPath={`url(#${clip})`} style={{ fill: color }} />)}
      <path d={shape} strokeLinejoin="round" style={{ fill: 'none', stroke: color, strokeWidth: 1.8 }} />
    </svg>
  );
}
