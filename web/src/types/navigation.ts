import type { FilesRoute } from '@/Function/files/filesRoute';

/** Where an Element opened from ⌘K goes back to: the view and what it showed
 *  when the Element was opened. */
export interface ElementReturn {
  view: string;
  objectId: string | null;
  portfolioId?: string | null;
  visionId?: string | null;
}

/** The My profile page's tabs. */
export type ProfileTab = 'overview' | 'notes' | 'elements';

export interface NavigationState {
  /** The Files App's page and open file within this window tab. */
  files?: FilesRoute;
  /** The Table App's page when no Table is open: every Table in the Space,
   *  its folders (or one folder). */
  tableBrowse?: { view?: 'home' | 'folders' | 'tables'; folderId?: string | null };
  objectId: string | null;
  /** On the chat screen: the conversation with a person or a group that is
   *  open. null = an Agent's. */
  chatThreadId?: string | null;
  /** A Worker selected from Team; Workload keeps the filter in this tab. */
  workerId?: string | null;
  /** People: the unit in focus (its members' load and its page). */
  unitId?: string | null;
  /** An Element opened by id (⌘K, a link), and where its Back returns to. */
  elementId?: string | null;
  elementReturn?: ElementReturn | null;
  noteId?: string | null;
  /** Note Folder currently focused in the middle pane (a root folder id). */
  noteFolderId?: string | null;
  /** The person's Note folder whose notebooks Note lists while no notebook
   *  is open; null lists every notebook. */
  noteShelfId?: string | null;
  /** Section picked in the sidebar's notebook tree. null = derived from the
   *  open page, else the Folder's first Section. */
  noteSectionId?: string | null;
  /** Table currently open in the Table surface (a `tables` row id). The list
   *  lives in the sidebar; this is which one the main pane shows. */
  tableId?: string | null;
  /** Portfolio currently open in the Portfolio surface (a `portfolios` row
   *  id). null = the Portfolio list. Lets other surfaces (e.g. an
   *  Object's Properties rail) deep-link straight into a Portfolio. */
  portfolioId?: string | null;
  /** The Vision the Portfolio place shows: its page on the 'vision' screen,
   *  its Portfolios on the 'portfolio-list' list. null = the Space's first. */
  visionId?: string | null;
  /** The Sustainment the 'sustainment' screen shows (a `sustainments` row
   *  id), picked from its button on the ModeRail. */
  sustainmentId?: string | null;
  /** The function of that Sustainment the screen shows (a
   *  `sustainment_functions` row id). null = the Sustainment's own page. */
  sustainmentFunctionId?: string | null;
  /** The function's screen shown (a screen's key, screens.ts), or
   *  'definition'. null = the function's first screen. */
  sustainmentScreen?: string | null;
  /** The record open on that screen. null = the screen itself. */
  sustainmentRecordId?: string | null;
  /** The Sustainment console opens on adding a function to that
   *  Sustainment (its page's "Add function"), rather than on its parts. */
  sustainmentAddFunction?: boolean;
  /** Asked to make a Portfolio ("+", ⌘K, a Vision's page): this tab opens the
   *  dialog over its screen and clears this. */
  portfolioCreate?: boolean | null;
  documentId?: string | null;
  canvasId?: string | null;
  /** The tab the My profile page shows. null = its Overview. */
  profileTab?: ProfileTab | null;
}
