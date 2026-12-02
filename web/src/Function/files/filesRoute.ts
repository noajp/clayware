// Where Artifacts is in a window tab: which tab (and its Object), a folder of
// its tree (the top without one), or the trash — and the file open beside the
// list.

export type ArtifactTab = 'space' | 'object' | 'my';

export interface FilesRoute {
  /** The trash; otherwise the folder tree. */
  view?: 'trash';
  /** Whose artifacts: the Space's (the default), an Object's, or yours. */
  tab?: ArtifactTab;
  /** Kept for window tabs saved with it; Artifacts does not read it. */
  domainId?: string | null;
  /** The Object open in the Objects tab. */
  objectId?: string | null;
  /** The open folder; the top of the tree without one. */
  folderId?: string | null;
  /** The file open beside the list. */
  fileId?: string | null;
}

/** Pure. The tab a route or a folder's scope shows in. What is shared with
 *  part of the Space (a folder whose scope is neither an Object nor one
 *  person) is listed in the Space's, and so is a window tab saved with a tab
 *  there no longer is. */
export function artifactTabOf(scope: string | null | undefined): ArtifactTab {
  return scope === 'object' || scope === 'my' ? scope : 'space';
}
