// The one width every sidebar shares — the Workspace's, and the panels the
// Inbox and the Agent keep beside their screens. Dragging any of their edges sets
// it for all of them: it is kept in this browser and drawn through
// `--sidebar-width`, and the change is announced so a sidebar already on
// screen takes it up.

export const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 360;
const SIDEBAR_WIDTH_KEY = 'clayware:sidebarWidth';
const SIDEBAR_WIDTH_EVENT = 'clayware:sidebar-width';

/** Pure. A dragged width held within the least and the most. */
export function clampSidebarWidth(raw: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, raw));
}

/** The width kept in this browser, or the least one. */
export function readSidebarWidth(): number {
  if (typeof window === 'undefined') return SIDEBAR_MIN_WIDTH;
  const saved = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
  return Number.isFinite(saved) && saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH ? saved : SIDEBAR_MIN_WIDTH;
}

/** Draws a width while it is being dragged, without keeping it. */
function drawSidebarWidth(width: number): void {
  document.documentElement.style.setProperty('--sidebar-width', `${width}px`);
}

/** Keeps a width, draws it, and tells the sidebars on screen. */
export function saveSidebarWidth(width: number, announce = true): void {
  try { window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width)); } catch { /* private mode */ }
  drawSidebarWidth(width);
  if (announce) window.dispatchEvent(new CustomEvent<number>(SIDEBAR_WIDTH_EVENT, { detail: width }));
}

/** Calls `fn` with each width another sidebar keeps. */
export function onSidebarWidth(fn: (width: number) => void): () => void {
  const handle = (e: Event) => fn((e as CustomEvent<number>).detail);
  window.addEventListener(SIDEBAR_WIDTH_EVENT, handle);
  return () => window.removeEventListener(SIDEBAR_WIDTH_EVENT, handle);
}

/** Starts dragging a sidebar's right edge: the width follows the pointer
 *  (drawn, not kept) and is kept on release. */
export function startSidebarDrag(e: { clientX: number; preventDefault: () => void }, startWidth: number): void {
  e.preventDefault();
  const startX = e.clientX;
  let next = startWidth;
  const onMove = (ev: PointerEvent) => {
    next = clampSidebarWidth(startWidth + (ev.clientX - startX));
    drawSidebarWidth(next);
  };
  const onUp = () => {
    saveSidebarWidth(next);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/** Where a closed sidebar opens as a drawer: the window right of the 48px
 *  rail, top to bottom, so the two read as one panel. It clips the drawer
 *  and lets every press outside it through. */
export const DRAWER_AREA = 'pointer-events-none fixed inset-y-0 right-0 left-[calc(48px+env(safe-area-inset-left))] z-50 overflow-hidden';
