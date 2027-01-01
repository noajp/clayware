'use client';

import { useEffect, useRef, useState } from 'react';
import { nextShownLength, STEP_MS } from './steadyPace';

// The Agent's answer reaches the screen in pieces, as the engine saves it. Drawn
// as they land, a whole paragraph would appear at once and then nothing for
// a while. Instead the screen lets the text out at a steady pace behind what
// has arrived: never slower than a reading pace, and fast enough to catch up
// with what is waiting within a second or two.

/** The part of `text` to draw now. While `writing` it grows steadily toward
 *  the text, and text that was arriving here goes on flowing out after the
 *  answer settles until it has caught up; text settled from the start shows
 *  whole. */
export function useSteadyText(text: string, writing: boolean): string {
  const [shown, setShown] = useState(() => (writing ? 0 : text.length));
  const [arrived, setArrived] = useState(writing);
  if (writing && !arrived) setArrived(true);
  // The interval reads the latest length without starting over on each piece.
  const target = useRef(text.length);
  useEffect(() => { target.current = text.length; }, [text.length]);
  const length = Math.min(shown, text.length);
  const flowing = arrived && length < text.length;

  useEffect(() => {
    if (!flowing) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now();
      const ms = now - last;
      last = now;
      setShown((s) => {
        const next = nextShownLength(Math.min(s, target.current), target.current, ms);
        if (next >= target.current) window.clearInterval(id);
        return next;
      });
    }, STEP_MS);
    return () => window.clearInterval(id);
  }, [flowing]);

  return arrived ? text.slice(0, length) : text;
}
