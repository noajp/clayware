'use client';

import type { ReactNode } from 'react';
import { Paperclip } from '@/ui/icons';
import { ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { AttachmentList } from '@/Function/shared/attachments/AttachmentList';
import { ReactionChips, ReactionPicker } from '@/Function/shared/ReactionControls';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { AttachmentOwner, Attachment } from '@/hooks/attachmentData';

const ICON_BUTTON = 'inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground data-[state=open]:bg-[var(--surface-strong)] data-[state=open]:text-foreground';

/**
 * The one quiet row under a concept page's description — the same on a
 * Vision, a Portfolio, an Object and an Element: react (the
 * smile), the paperclip that attaches something related (a file from this
 * computer, a Note), then the reactions given; under it, the files already
 * attached. A page passes only what differs: its reactions, whose files to
 * list, and the paperclip's items.
 */
export function PageActionRow({
  reactions, userId, onReact, filesOf, attachmentActions, moreItems, moreAnchor, trailing, children,
}: {
  /** Omit where the subject takes no reactions yet: the smile is left out. */
  reactions?: readonly { emoji: string; user_id: string }[];
  userId?: string | null;
  onReact?: (emoji: string) => void;
  /** Whose attached files to list under the row; null while not known. */
  filesOf: AttachmentOwner | null;
  /** Per-file actions on the attached files (an import). */
  attachmentActions?: (file: Attachment) => ReactNode;
  /** The paperclip menu's `DropdownMenuItem`s; none, no paperclip. */
  moreItems?: ReactNode;
  /** Anchored under the paperclip. */
  moreAnchor?: ReactNode;
  /** After the paperclip, before the reactions (an approval's state). */
  trailing?: ReactNode;
  /** Full-width blocks after the attached files (Sub-elements). */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="relative -ml-2.5 flex flex-wrap items-start gap-x-0.5 gap-y-5 [&>*.w-full]:pl-2.5">
      <ButtonAppearanceProvider appearance="inline">
        <div className="flex items-center gap-0.5">
          {onReact && <ReactionPicker onToggle={onReact} />}
          {moreItems && (
            <div className="relative">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" title={t('Attach')} aria-label={t('Attach')} className={ICON_BUTTON}>
                    <Paperclip size={14} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">{moreItems}</DropdownMenuContent>
              </DropdownMenu>
              {moreAnchor}
            </div>
          )}
          {trailing}
          {onReact && reactions && <ReactionChips reactions={reactions} userId={userId ?? null} onToggle={onReact} />}
        </div>
      </ButtonAppearanceProvider>
      {filesOf && <AttachmentList owner={filesOf} actions={attachmentActions} />}
      {children}
    </div>
  );
}
