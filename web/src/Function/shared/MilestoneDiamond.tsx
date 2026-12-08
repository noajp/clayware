'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';
import { useI18n } from '@/Function/i18n/I18nProvider';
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

interface MilestoneDiamondProps {
  /** X position in the timeline's own pixel scale. Centered on this value. */
  left: number;
  /** Y position in the timeline's own pixel scale (not an offset). */
  top: number;
  label: string | null;
  date: string;
  /** Omit for a read-only marker (no button semantics, no click affordance). */
  onClick?: () => void;
  /** Extra classes on the positioned root — e.g. a stacking override so the
   *  marker paints above same-context siblings regardless of DOM order. */
  className?: string;
}

export function MilestoneDiamond({ left, top, label, date, onClick, className }: MilestoneDiamondProps) {
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);
  const color = useMilestoneColor();
  const base = `${label ?? t('Milestone')} · ${date}`;
  const title = onClick ? t('{label} (click to delete)', { label: base }) : base;
  const diamond = <MilestoneMark color={color} className="transition-transform group-hover/ms:scale-110" />;
  return (
    <div
      className={cn('group/ms absolute flex items-center gap-1.5', className)}
      style={{ left, top, transform: 'translateX(-10px)' }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {onClick ? (
        <button type="button" onClick={onClick} title={title} aria-label={t('Milestone')} className="block shrink-0 cursor-pointer">
          {diamond}
        </button>
      ) : (
        <div role="img" title={title} aria-label={t('Milestone')} className="shrink-0">
          {diamond}
        </div>
      )}
      {label && (
        <span
          className={cn(
            'pointer-events-none whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium leading-none shadow-[var(--shadow-card)] transition-colors',
            hovered
              ? 'border-[var(--accent-default)] bg-popover text-foreground z-30'
              : 'border-[var(--border-default)] bg-card text-foreground/90',
          )}
        >
          {label}
        </span>
      )}
    </div>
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
