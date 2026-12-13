'use client';

// A small hexagon with two dot eyes, centred on the mark: one of the cells
// Clay divides into. Drawn with a finer line than the face, as it is half
// its size.
const CELL = 'M7.25 12 9.5 8h5l2.25 4-2.25 4h-5Z';
const CELL_EYES = 'M11 12h0M13 12h0';

// Clay's face as a mark: the rail's hexagon with two upright eyes. While Clay
// works it comes alive in one loop (globals.css, .clay-mark): the frame spins
// round, the eyes look left and right, it divides into two hexagons and then
// four, they come back together into one, and it blinks. At rest it is
// still.
export function ClayMark({ size = 16, working = false, className, style, label }: {
  size?: number;
  /** Animate while Clay is at work. */
  working?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Its name, where the mark stands for Clay on its own; decorative otherwise. */
  label?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" style={style}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={`clay-mark shrink-0 ${working ? 'clay-mark-working' : ''} ${className ?? ''}`}>
      <g className="clay-mark-face">
        <path className="clay-mark-frame" d="M2.5 12 7 4h10l4.5 8-4.5 8H7Z" />
        <g className="clay-mark-look">
          <g className="clay-mark-blink">
            <path d="M10 11.25v1.5M14 11.25v1.5" />
          </g>
        </g>
      </g>
      {working && [1, 2, 3, 4].map((n) => (
        <g key={n} className={`clay-mark-cell clay-mark-cell-${n}`} strokeWidth={1}>
          <path d={CELL} />
          <path d={CELL_EYES} strokeWidth={1.25} />
        </g>
      ))}
    </svg>
  );
}
