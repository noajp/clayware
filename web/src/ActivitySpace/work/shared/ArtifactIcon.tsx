'use client';

import { NavNoteIcon, NavSlidesIcon } from '@/Frame/sidebar/NavIcons';
import { FileTypeIcon } from '@/Function/office/fileTypeIcon';
import type { ArtifactKind } from '@/hooks/artifactLinkData';

/** The icon an artifact shows everywhere: a file by its type, a notebook,
 *  a slide deck. */
export function ArtifactIcon({ kind, name, mime, size = 16 }: { kind: ArtifactKind; name: string; mime: string | null; size?: number }) {
  if (kind === 'notebook') return <NavNoteIcon size={size} />;
  if (kind === 'deck') return <NavSlidesIcon size={size} />;
  return <FileTypeIcon name={name} mime={mime} size={size} />;
}
