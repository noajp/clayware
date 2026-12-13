'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { SidebarRow } from '@/Function/shared/SidebarRow';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { ObjectIcon } from '@/Frame/icons';
import { NAV_FOLDER_SCALE, NavStrategyIcon, NavVisionIcon } from '@/Frame/sidebar/NavIcons';
import { useFollows, type FollowKind, type Followed } from '@/hooks/followData';
import type { ElementWithDetails } from '@/hooks/useSupabase';

/** "Following ▾", in Activity's sidebar: what this person follows (the
 *  check beside a page's "…"), of the kinds given; each opens where it lives.
 *  Absent until they follow something. */
export function FollowSection({ kinds, activeId, onOpen }: {
  kinds: readonly FollowKind[];
  /** The open Portfolio or Object, to mark its row. */
  activeId: string | null;
  onOpen: (item: Followed) => void;
}) {
  const { t } = useI18n();
  const { follows, loading } = useFollows();
  const shown = follows.filter((f) => kinds.includes(f.kind));
  if (loading || !shown.length) return null;
  return (
    <SidebarFold id={`following-${kinds.join('-')}`} label={t('Following')}>
      <div className="space-y-px">
        {shown.map((f) => (
          <SidebarRow key={`${f.kind}:${f.id}`} label={f.label} title={f.label}
            active={f.id === activeId}
            // The Status mark fills its box where the line icons leave a
            // margin, so it is set a step smaller to be drawn as large.
            icon={f.kind === 'vision' ? <NavVisionIcon size={16} />
              : f.kind === 'strategy' ? <NavStrategyIcon size={16} className={NAV_FOLDER_SCALE} />
              : f.kind === 'object' ? <ObjectIcon size={16} />
              : <ElementProgressMark status={f.status as ElementWithDetails['status']} size={14} />}
            onClick={() => onOpen(f)} />
        ))}
      </div>
    </SidebarFold>
  );
}
