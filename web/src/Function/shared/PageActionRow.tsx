'use client';

import type { ReactNode } from 'react';
import { ButtonAppearanceProvider } from '@/ui/button';
import { AttachmentList } from '@/Function/shared/attachments/AttachmentList';
import { ReactionChips, ReactionPicker } from '@/Function/shared/ReactionControls';
import type { AttachmentOwner, Attachment } from '@/hooks/attachmentData';

/**
 * The one quiet row under a concept page's description — the same on a
 * Vision, a Portfolio, an Object and an Element: react (the smile), then the
 * reactions given; under it, the files already attached. Something related is
 * added from the page's "+ Add". A page passes only what differs: its
 * reactions and whose files to list.
 */
export function PageActionRow({
  reactions, userId, onReact, filesOf, attachmentActions, trailing, children,
}: {
  /** Omit where the subject takes no reactions yet: the smile is left out. */
  reactions?: readonly { emoji: string; user_id: string }[];
  userId?: string | null;
  onReact?: (emoji: string) => void;
  /** Whose attached files to list under the row; null while not known. */
  filesOf: AttachmentOwner | null;
  /** Per-file actions on the attached files (an import). */
  attachmentActions?: (file: Attachment) => ReactNode;
  /** Before the reactions (an approval's state). */
  trailing?: ReactNode;
  /** Full-width blocks after the attached files (Sub-elements). */
  children?: ReactNode;
}) {
  return (
    <div className="relative -ml-2.5 flex flex-wrap items-start gap-x-0.5 gap-y-5 [&>*.w-full]:pl-2.5">
      <ButtonAppearanceProvider appearance="inline">
        <div className="flex items-center gap-0.5">
          {onReact && <ReactionPicker onToggle={onReact} />}
          {trailing}
          {onReact && reactions && <ReactionChips reactions={reactions} userId={userId ?? null} onToggle={onReact} />}
        </div>
      </ButtonAppearanceProvider>
      {filesOf && <AttachmentList owner={filesOf} actions={attachmentActions} />}
      {children}
    </div>
  );
}
