// The one look of every menu: a "…" menu, a right-click menu, a list to pick
// from. ui/dropdown-menu, ui/context-menu and Function/shared/menu all draw
// with these, so a menu is the same width, the same row and the same rule
// whichever of them opened it.
//
// An action's row is its icon and its name (ui/icons/MenuIcon: one icon to an
// action, the same in every menu), with no colour of its own: what deletes is
// set apart by the rule above it, and asks before it acts. A row that picks a
// value carries that value's mark instead (a Status, a priority, a person, a
// colour), and a check at its end while it is the one picked.

/** The surface alone, for what is not a list of rows: a toolbar, a small form.
 *  It sets its own padding, and whether it clips what is inside. */
export const POPUP_SURFACE = 'gloss-overlay text-popover-foreground z-50 rounded-[10px] border text-[13px]';

/** A menu's surface, minus its width and how tall it may grow. */
export const MENU_SURFACE = `${POPUP_SURFACE} overflow-x-hidden overflow-y-auto p-1`;

/** Every menu is this wide; a list whose rows carry a second detail may ask for w-72. */
export const MENU_DEFAULT_WIDTH = 'w-56';

const ROW = 'flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-[13px]';

/** A row Radix gives focus to. */
export const MENU_ITEM =
  `${ROW} focus:bg-[var(--surface-strong)] focus:text-foreground data-[state=open]:bg-[var(--surface-strong)] relative cursor-default outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg:not([class*='text-'])]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5`;

/** The same row as a plain button, in a popover. */
export const MENU_ROW = `${ROW} w-full text-left transition-colors hover:bg-[var(--surface-strong)]`;

/** The rule between groups, and above what deletes. It reaches both edges; add
 *  `mx-0` inside a scroll box of its own, where the negative margin would
 *  raise a horizontal bar. */
export const MENU_SEPARATOR = '-mx-1 my-1 h-px bg-border/60';

/** A group's heading: quieter and shorter than a row, since it cannot be picked. */
export const MENU_SECTION_LABEL = 'px-2 py-1 text-[11px] font-medium text-muted-foreground';
