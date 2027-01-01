'use client';

import { useEffect, useRef, useState } from 'react';

// The Agent's face as a mark: a hexagon lying on its side with two upright eyes.
// Where it stands for the Agent itself (the rail) it is alive: at rest it glances
// about now and then and blinks; elsewhere it is still at rest. While the Agent
// works it looks around, spins, divides into two and then four, the halves
// look at each other, and they come back together into one. When the Agent is
// doing several things at once — calls running side by side, Elements it has
// handed to runs — it divides into that many (2, 4 or 8) and stays divided,
// each one hopping in turn, until they are done.
//
// Driven by script, not CSS animation, so it can divide into as many as the
// work asks. With reduced motion each change lands at once and nothing spins
// or hops, but the glances, blinks and divisions still show.

const VIEW = 24;
const C = VIEW / 2;
const MAX = 8;
// The face around the mark's centre: the hexagon, and the eyes' pills.
const HEX = 'M-9.5 0-5-8h10l4.5 8-4.5 8h-10Z';
const EYE_W = 1.7;
const EYE_H = 3.4;
const EYE_X = 2.2;

type Bot = {
  x: number; y: number; s: number; r: number; sx: number; sy: number;
  op: number; hop: number; lx: number; ly: number; blink: number;
  // The idle glance, eased toward its target each frame, and when the next
  // glance and blink come.
  ilx: number; ily: number; tlx: number; tly: number; nextGlance: number; nextBlink: number; blinkAt: number;
};
type Num = Record<string, number>;
type Tick = { t0: number; d: number; f: (v: number, p: number) => void; e: (t: number) => number; res: () => void };

const ease = {
  io: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  out: (t: number) => 1 - (1 - t) ** 3,
  in: (t: number) => t * t * t,
  back: (t: number) => { const c = 1.9; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; },
  elastic: (t: number) => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * 2.094) + 1),
  linear: (t: number) => t,
};
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Where n of them stand in the mark, and how large. */
function layout(n: number): { x: number; y: number; s: number }[] {
  if (n <= 1) return [{ x: C, y: C, s: 1 }];
  if (n === 2) return [-5.4, 5.4].map((dx) => ({ x: C + dx, y: C, s: 0.5 }));
  if (n <= 4) {
    return [[-5.2, -4.6], [5.2, -4.6], [-5.2, 4.6], [5.2, 4.6]].slice(0, n).map(([dx, dy]) => ({ x: C + dx, y: C + dy, s: 0.44 }));
  }
  const spots: [number, number][] = [];
  for (const dy of [-4.4, 4.4]) for (const dx of [-8.1, -2.7, 2.7, 8.1]) spots.push([dx, dy]);
  return spots.slice(0, n).map(([dx, dy]) => ({ x: C + dx, y: C + dy, s: 0.24 }));
}

const CELLS_HOLD_MS = 900;

/** The value once it has stayed the same for `ms`. */
function useSteady<T>(value: T, ms: number): T {
  const [steady, setSteady] = useState(value);
  useEffect(() => {
    if (Object.is(value, steady)) return;
    const id = window.setTimeout(() => setSteady(value), ms);
    return () => window.clearTimeout(id);
  }, [value, steady, ms]);
  return steady;
}

/** Pure. How many it divides into for this much work at once: 1, 2, 4 or 8. */
export function clayCellsFor(n: number): number {
  return n <= 1 ? 1 : n === 2 ? 2 : n <= 4 ? 4 : 8;
}

export function ClayMark({ size = 16, working = false, cells = 1, alive = false, className, style, label }: {
  size?: number;
  /** Glance about and blink at rest too (the rail's the Agent); otherwise it is
   *  still until the Agent works. */
  alive?: boolean;
  /** The Agent is at work: it goes through its loop. */
  working?: boolean;
  /** How many things the Agent is doing at once; it divides into that many (2, 4 or 8). */
  cells?: number;
  className?: string;
  style?: React.CSSProperties;
  /** Its name, where the mark stands for the Agent on its own; decorative otherwise. */
  label?: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const state = useRef({ working, alive, cells: clayCellsFor(cells), wake: () => {} });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const parts = Array.from(svg.querySelectorAll<SVGGElement>('[data-bot]')).map((g) => ({
      g,
      body: g.querySelector<SVGGElement>('[data-body]')!,
      frame: g.querySelector<SVGPathElement>('[data-frame]')!,
      eyes: Array.from(g.querySelectorAll<SVGRectElement>('[data-eye]')),
    }));
    let now = performance.now();
    const fresh = (o: Partial<Bot> = {}): Bot => ({
      x: C, y: C, s: 1, r: 0, sx: 1, sy: 1, op: 0, hop: 0, lx: 0, ly: 0, blink: 0,
      ilx: 0, ily: 0, tlx: 0, tly: 0, nextGlance: now + rnd(400, 1600), nextBlink: now + rnd(1200, 3500), blinkAt: -1, ...o,
    });
    const bots: Bot[] = Array.from({ length: MAX }, () => fresh());
    bots[0].op = 1;
    let live = 1;
    const ticks: Tick[] = [];
    const timers = new Set<number>();
    let raf = 0;
    let stopped = false;
    let gen = 0;

    const shown = () => bots.slice(0, live);
    const all = (f: (b: Bot, i: number) => Promise<unknown>) => Promise.all(shown().map(f));
    const later = (ms: number, f: () => void) => {
      const id = window.setTimeout(() => { timers.delete(id); f(); }, ms);
      timers.add(id);
    };
    const tick = (d: number, f: Tick['f'], e: Tick['e'] = ease.io) => {
      if (reduce) d = Math.min(d, 60);
      return new Promise<void>((res) => { ticks.push({ t0: now, d, f, e, res }); start(); });
    };
    const tw = (b: Bot, to: Partial<Bot>, d: number, e: Tick['e'] = ease.io) => {
      const from: Num = {};
      for (const k in to) from[k] = (b as unknown as Num)[k];
      return tick(d, (v) => { for (const k in to) (b as unknown as Num)[k] = from[k] + ((to as Num)[k] - from[k]) * v; }, e);
    };
    const wait = (ms: number) => new Promise<void>((res) => later(reduce ? Math.min(ms, 400) : ms, res));

    // Draws every one, and says whether an idle glance or blink is still moving.
    const draw = (t: number) => {
      let moving = false;
      bots.forEach((b, i) => {
        const p = parts[i];
        if (i >= live && b.op <= 0) { p.g.setAttribute('opacity', '0'); return; }
        const awake = state.current.alive || state.current.working;
        if (!awake) { b.nextGlance = Math.max(b.nextGlance, t + 400); b.nextBlink = Math.max(b.nextBlink, t + 400); b.tlx = 0; b.tly = 0; }
        if (awake && t > b.nextGlance) {
          if (Math.random() < 0.3) { b.tlx = 0; b.tly = 0; } else { b.tlx = rnd(-1, 1); b.tly = rnd(-1, 1) * 0.8; }
          b.nextGlance = t + rnd(700, 2600);
        }
        const dx = b.tlx - b.ilx; const dy = b.tly - b.ily;
        if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
          b.ilx += dx * (reduce ? 1 : 0.25); b.ily += dy * (reduce ? 1 : 0.25); moving = true;
        }
        let k = b.blink;
        if (awake && t > b.nextBlink && b.blinkAt < 0) b.blinkAt = t;
        if (b.blinkAt >= 0) {
          const d = (t - b.blinkAt) / 150;
          if (d >= 1) { b.blinkAt = -1; b.nextBlink = t + rnd(1800, 4800) * (Math.random() < 0.2 ? 0.15 : 1); }
          else { k = Math.max(k, Math.sin(d * Math.PI)); moving = true; }
        }
        const free = Math.max(0, 1 - Math.abs(b.lx) - Math.abs(b.ly));
        const gx = Math.max(-1.2, Math.min(1.2, b.lx + b.ilx * free));
        const gy = Math.max(-1.2, Math.min(1.2, b.ly + b.ily * free));
        p.g.setAttribute('opacity', String(Math.max(0, Math.min(1, b.op))));
        p.g.setAttribute('transform', `translate(${b.x} ${b.y - b.hop})`);
        p.body.setAttribute('transform', `rotate(${b.r}) scale(${b.s * b.sx} ${b.s * b.sy})`);
        // A small one keeps a line that still reads, and eyes a touch larger.
        p.frame.setAttribute('stroke-width', String(Math.max(1, 2 * Math.sqrt(b.s)) / b.s));
        const eyeScale = 1 + (1 - b.s) * 0.35;
        p.eyes.forEach((eye, j) => {
          const side = j === 0 ? -1 : 1;
          eye.setAttribute('transform', `translate(${side * EYE_X + gx * 1.6} ${gy * 1.4}) scale(${eyeScale} ${eyeScale * Math.max(0.15, 1 - k)})`);
        });
      });
      return moving;
    };

    const frame = (t: number) => {
      now = t;
      raf = 0;
      for (const a of ticks.slice()) {
        const p = Math.min(1, (t - a.t0) / a.d);
        a.f(a.e(p), p);
        if (p >= 1) { ticks.splice(ticks.indexOf(a), 1); a.res(); }
      }
      const moving = draw(t);
      if (stopped) return;
      // Keep drawing while something moves; at rest, sleep until the next glance or blink.
      if (moving || ticks.length) { start(); return; }
      // A still mark sleeps until the Agent works.
      if (!state.current.alive && !state.current.working) return;
      const next = Math.min(...shown().map((b) => Math.min(b.nextGlance, b.nextBlink)));
      later(Math.max(16, next - performance.now()), start);
    };
    function start() { if (!raf && !stopped) raf = requestAnimationFrame(frame); }

    // Divides into n, from however many there are now.
    const divide = async (n: number) => {
      const L = layout(n);
      const from = shown().map((b) => ({ x: b.x, y: b.y, s: b.s, r: b.r }));
      // A squash before it splits.
      await all((b) => tick(280, (_v, p) => { b.sx = 1 + 0.25 * p * p; b.sy = 1 - 0.18 * p * p; }, ease.linear));
      for (let i = 0; i < MAX; i++) {
        const src = from[Math.min(from.length - 1, Math.floor((i * from.length) / n))];
        if (i < n) Object.assign(bots[i], fresh({ x: src.x, y: src.y, s: src.s * 0.85, r: src.r, sx: 1.25, sy: 0.75, op: 1, lx: i % 2 ? 1 : -1 }));
        else bots[i].op = 0;
      }
      live = n;
      await all((b, i) => {
        const to = L[i]; const x0 = b.x; const y0 = b.y; const s0 = b.s; const h = reduce ? 0 : rnd(2.5, 4);
        return tick(620, (v, p) => {
          b.x = x0 + (to.x - x0) * v; b.y = y0 + (to.y - y0) * v; b.hop = Math.sin(p * Math.PI) * h * to.s; b.s = s0 + (to.s - s0) * v; b.r *= 0.9;
        }, ease.out).then(() => Promise.all([tw(b, { sx: 1, sy: 1 }, 480, ease.elastic), tw(b, { lx: 0 }, 400, ease.out)]));
      });
      bots.forEach((b) => { b.r = 0; b.hop = 0; });
    };
    // Back into one.
    const merge = async () => {
      if (live < 2) return;
      await all((b) => tw(b, { lx: (C - b.x) / 6, ly: (C - b.y) / 6 }, 200, ease.out));
      await wait(220);
      await all((b) => tw(b, { x: C, y: C, s: b.s * 0.7, r: reduce ? 0 : b.r + 360 }, 460, ease.in));
      for (let i = 1; i < MAX; i++) bots[i].op = 0;
      Object.assign(bots[0], fresh({ s: 0.35, sx: 1.35, sy: 0.65, op: 1 }));
      live = 1;
      await tw(bots[0], { s: 1, sx: 1, sy: 1 }, 820, ease.elastic);
      await tw(bots[0], { blink: 1 }, 70).then(() => tw(bots[0], { blink: 0 }, 90));
    };
    const look = async () => {
      for (const [x, y] of [[-1.2, 0], [1.2, -0.3], [0, -1.1], [-0.8, 0.9], [0, 0]]) {
        await all((b, i) => wait(i * 40).then(() => tw(b, { lx: x, ly: y }, 180, ease.out)));
        await wait(rnd(220, 400));
      }
    };
    const spin = async () => {
      if (reduce) return;
      await all(async (b, i) => {
        const dir = i % 2 ? -1 : 1; const r0 = b.r;
        await tw(b, { sx: 1.12, sy: 0.88 }, 120, ease.out);
        // The eyes go round as it turns.
        await Promise.all([
          tw(b, { r: r0 + dir * 720 }, 1100, ease.back),
          tw(b, { sx: 1, sy: 1 }, 300, ease.out),
          tick(1250, (_v, p) => { const a = p * Math.PI * 6 * dir; const m = Math.sin(p * Math.PI); b.lx = Math.cos(a) * m; b.ly = Math.sin(a) * m; }),
        ]);
        b.r = r0; b.lx = 0; b.ly = 0;
      });
    };
    // Each one hops in turn while they are divided over the work.
    const hop = async () => {
      await all((b, i) => wait(i * 90).then(async () => {
        await tw(b, { sx: 1.18, sy: 0.8 }, 110, ease.out);
        b.sx = 1; b.sy = 1;
        await tick(380, (_v, p) => { b.hop = reduce ? 0 : Math.sin(p * Math.PI) * 3.5 * b.s; b.ly = -Math.sin(p * Math.PI); }, ease.linear);
        b.ly = 0;
        await tw(b, { sx: 1, sy: 1 }, 300, ease.elastic);
      }));
    };

    // The loop while the Agent works; it ends when the work does, or a new loop
    // replaces it, and leaves it as one.
    const run = async (my: number) => {
      const alive = () => my === gen && !stopped;
      const many = () => state.current.cells > 1;
      while (alive() && state.current.working) {
        if (many()) {
          if (live !== state.current.cells) await divide(state.current.cells);
          if (!alive()) break;
          await hop();
          await wait(900);
          continue;
        }
        if (live > 1) { await merge(); continue; }
        await look(); if (!alive() || many()) continue;
        await spin(); if (!alive() || many()) continue;
        await divide(2); if (!alive() || many()) continue;
        await wait(500);
        await divide(4); if (!alive() || many()) continue;
        // The four look at each other.
        await all((b) => tw(b, { lx: b.x < C ? 1 : -1, ly: 0 }, 200, ease.out));
        await wait(500);
        await merge();
        await wait(700);
      }
      if (alive() && live > 1) await merge();
    };

    // A new loop takes over from the old one: whatever the old one had in
    // motion lands where it was going first, so two loops never move the
    // same shapes at once.
    state.current.wake = () => {
      gen += 1;
      for (const a of ticks.splice(0)) { a.f(a.e(1), 1); a.res(); }
      void run(gen);
      start();
    };
    if (state.current.working) state.current.wake();
    start();
    return () => {
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      timers.forEach((id) => window.clearTimeout(id));
      ticks.length = 0;
    };
  }, []);

  // How many it divides into changes only once the count has held for a
  // moment: calls that start and finish within it would otherwise split and
  // merge it over and over.
  const steadyCells = useSteady(clayCellsFor(cells), CELLS_HOLD_MS);
  useEffect(() => {
    const s = state.current;
    s.alive = alive;
    if (s.working === working && s.cells === steadyCells) return;
    s.working = working;
    s.cells = steadyCells;
    s.wake();
  }, [working, steadyCells, alive]);

  return (
    <svg ref={svgRef} width={size} height={size} viewBox={`0 0 ${VIEW} ${VIEW}`} fill="none" stroke="currentColor"
      strokeLinecap="round" strokeLinejoin="round" style={{ overflow: 'visible', ...style }}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={`shrink-0 ${className ?? ''}`}>
      {Array.from({ length: MAX }, (_, i) => (
        <g key={i} data-bot="" opacity={i === 0 ? 1 : 0} transform={`translate(${C} ${C})`}>
          <g data-body="">
            <path data-frame="" d={HEX} strokeWidth={2} />
            {[-1, 1].map((side) => (
              <rect key={side} data-eye="" x={-EYE_W / 2} y={-EYE_H / 2} width={EYE_W} height={EYE_H} rx={EYE_W / 2}
                fill="currentColor" stroke="none" transform={`translate(${side * EYE_X} 0)`} />
            ))}
          </g>
        </g>
      ))}
    </svg>
  );
}
