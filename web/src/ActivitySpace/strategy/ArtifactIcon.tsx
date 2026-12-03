'use client';

import { NavNoteIcon, NavSlidesIcon } from '@/Frame/sidebar/NavIcons';
import { FileTypeIcon } from '@/Function/office/fileTypeIcon';
import type { ArtifactKind } from '@/hooks/artifactLinkData';

/** The icon an artifact shows everywhere: a file by its type, a notebook,
 *  a slide deck. */
export function ArtifactIcon({ kind, name, mime }: { kind: ArtifactKind; name: string; mime: string | null }) {
  if (kind === 'notebook') return <NavNoteIcon size={16} />;
  if (kind === 'deck') return <NavSlidesIcon size={16} />;
  return <FileTypeIcon name={name} mime={mime} size={16} />;
}
