'use client';

// Clay's face as a mark: the rail's hexagon with two upright eyes, drawn as
// two halves that meet at the top and bottom. While Clay works it comes
// alive in one loop (globals.css, .clay-mark): the frame spins round, the eyes
// look left and right, the two halves part and close again, and it blinks.
// At rest it is still. Reduced motion keeps it still.
export function ClayMark({ size = 16, working = false, className }: {
  size?: number;
  /** Animate while Clay is at work. */
  working?: boolean;
  className?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className={`clay-mark shrink-0 ${working ? 'clay-mark-working' : ''} ${className ?? ''}`}>
      <g className="clay-mark-frame">
        <path className="clay-mark-left" d="M12 4H7L2.5 12 7 20h5" />
        <path className="clay-mark-right" d="M12 4h5l4.5 8-4.5 8h-5" />
      </g>
      <g className="clay-mark-look">
        <g className="clay-mark-blink">
          <path d="M10 11.25v1.5M14 11.25v1.5" />
        </g>
      </g>
    </svg>
  );
}
