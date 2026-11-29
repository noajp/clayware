import type { FilesRoute } from '@/Function/files/filesRoute';
import type { ObjectTabType } from '@/types/database';

/** Where an Element opened from ⌘K goes back to: the view, its Object and
 *  the Domain that were open when it was opened. */
export interface ElementReturn {
  view: string;
  objectId: string | null;
  objectDomainId: string | null;
  domainId: string | null;
}

export interface NavigationState {
  /** The Files App's page and open file within this window tab. */
  files?: FilesRoute;
  /** The Table App's page when no Table is open: every Table in the Space,
   *  or a Domain's home, its folders (or one folder), its Tables. */
  tableBrowse?: { domainId?: string | null; view?: 'home' | 'folders' | 'tables'; folderId?: string | null };
  objectId: string | null;
  /** Domain accompanying an explicit Object route. Keeps the destination
   * Object selected while the shell changes its active Domain. */
  objectDomainId?: string | null;
  /** A Worker selected from Team; Workload keeps the filter in this tab. */
  workerId?: string | null;
  /** People: the unit in focus (its members' load and its page). */
  unitId?: string | null;
  /** An Element opened by id (⌘K) over the Domain Elements list, and where
   *  its Back returns to. */
  elementId?: string | null;
  elementReturn?: ElementReturn | null;
  noteId?: string | null;
  /** Note Folder currently focused in the middle pane (a root folder id). */
  noteFolderId?: string | null;
  /** Section picked in the sidebar's notebook tree. null = derived from the
   *  open page, else the Folder's first Section. */
  noteSectionId?: string | null;
  /** Table currently open in the Table surface (a `tables` row id). The list
   *  lives in the sidebar; this is which one the main pane shows. */
  tableId?: string | null;
  /** Strategy currently open in the Strategy surface (a `strategies` row
   *  id). null = the Strategy list. Lets other surfaces (e.g. an
   *  Object's Properties rail) deep-link straight into a Strategy. */
  strategyId?: string | null;
  /** The Vision the Strategy place shows: its page on the 'vision' screen,
   *  its Portfolios on the 'strategy' list. null = the Space's first. */
  visionId?: string | null;
  /** The Sustainment the 'sustainment' screen shows (a `sustainments` row
   *  id), picked from its button on the ModeRail. */
  sustainmentId?: string | null;
  /** The function of that Sustainment the screen shows (a
   *  `sustainment_functions` row id). null = the Sustainment's own page. */
  sustainmentFunctionId?: string | null;
  /** The Sustainment console opens on adding a function to that
   *  Sustainment (its page's "Add function"), rather than on its parts. */
  sustainmentAddFunction?: boolean;
  /** The sidebar's "+" in Strategy mode asked for a new Strategy. The
   *  Strategy list opens its create dialog and clears this. Carried in
   *  navigation so the request lands in this tab's surface once it is
   *  mounted, not in whichever listener happened to exist. */
  strategyCreate?: boolean | null;
  /** A one-shot request that the Domain surface open on this tab. Set by
   *  the entry points that promise a landing (the sidebar's Domain row
   *  promises Overview, its Objects row promises All Objects); DomainView
   *  applies it once and clears it, so an incidental mount shows the tab
   *  last used in that Domain instead. Not a place: excluded from history
   *  route keys and stripped on reload restore, like `strategyCreate`. */
  landOnTab?: ObjectTabType | null;
  documentId?: string | null;
  canvasId?: string | null;
}
