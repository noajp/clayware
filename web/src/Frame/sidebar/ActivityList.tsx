'use client';

import { useState, type ReactNode } from 'react';
import { Plus } from '@/ui/icons';
import { NAV_FOLDER_SCALE, NavStrategyIcon, NavVisionIcon } from '@/Frame/sidebar/NavIcons';
import { ElementIcon, ObjectIcon } from '@/Function/shared/conceptIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { SidebarRow, SidebarRowAction } from '@/Function/shared/SidebarRow';
import { ActionsButton } from '@/Function/shared/ActionMenus';
import { useVisionActions } from '@/ActivitySpace/strategy/vision/visionActions';
import { useMyVisionRoles, useVisions } from '@/hooks/visionData';
import { useArchivedObjects } from '@/hooks/useObjectArchive';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import type { Vision } from '@/types/database';

// Which Visions a person folded or unfolded themselves; one they never
// touched is open.
const FOLD_KEY = 'clayware:activity-tree';
function readFolds(): Record<string, boolean> {
  try { return JSON.parse(window.localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; }
}

/** The lists under a Vision's name, and the screens that light each one:
 *  its list, and the pages its rows open. */
const VISION_LISTS = [
  { view: 'portfolio-list', label: 'Portfolio', Icon: NavStrategyIcon, className: NAV_FOLDER_SCALE, lights: ['portfolio-list', 'strategy'] },
  { view: 'object-list', label: 'Objects', Icon: ObjectIcon, className: undefined, lights: ['object-list', 'objects'] },
  { view: 'element-list', label: 'Elements', Icon: ElementIcon, className: undefined, lights: ['element-list', 'element'] },
] as const;

/**
 * "Your Activity" in the Activity sidebar: the Space's Visions, each by its
 * name — which opens the Vision's own page — and, under it, its Portfolio,
 * Objects and Elements, each opening that list of the Vision. The row of the
 * open screen lights: the Vision's page, one of its lists, or a page opened
 * from one. A Vision's owners and admins rename it from "…", its owners
 * delete it; its triangle folds the lists under it.
 */
export function ActivityList({ activeView, visionId, onOpenVision, onOpenList, onCreateVision }: {
  /** The open screen. */
  activeView: string;
  /** The Vision the open screen is of; null is the Space's first. */
  visionId: string | null;
  onOpenVision: (id: string) => void;
  onOpenList: (view: string, visionId: string) => void;
  onCreateVision: () => void;
}) {
  const { t } = useI18n();
  const { data: visions, loading, error } = useVisions();
  const roles = useMyVisionRoles();
  const [folds, setFolds] = useState<Record<string, boolean>>(() => (typeof window === 'undefined' ? {} : readFolds()));
  const openVisionId = visionId ?? visions[0]?.id ?? null;
  const toggle = (key: string, next: boolean) => {
    const stored = { ...folds, [key]: next };
    setFolds(stored);
    try { window.localStorage.setItem(FOLD_KEY, JSON.stringify(stored)); } catch { /* the choice lasts this visit */ }
  };
  return (
    <SidebarFold id="your-activity" label={t('Your Activity')}>
      <div className="space-y-0.5">
        {visions.map((vision) => {
          const key = `vision:${vision.id}`;
          const expanded = folds[key] ?? true;
          const here = openVisionId === vision.id;
          return (
            <div key={vision.id}>
              <SidebarRow active={here && activeView === 'vision'} icon={<NavVisionIcon size={16} />}
                label={vision.name} title={vision.name} onClick={() => onOpenVision(vision.id)}
                actions={<>
                  <VisionMenu vision={vision} role={roles.get(vision.id)} />
                  <SidebarRowAction label={t(expanded ? 'Collapse {name}' : 'Expand {name}', { name: vision.name })} aria-expanded={expanded} onClick={() => toggle(key, !expanded)}>
                    <DisclosureTriangle open={expanded} />
                  </SidebarRowAction>
                </>} />
              {expanded && (
                <Nested>
                  {VISION_LISTS.map(({ view, label, Icon, className, lights }) => (
                    <SidebarRow key={view} size="sm" icon={<Icon size={16} className={className} />} label={t(label)} title={t(label)}
                      active={here && (lights as readonly string[]).includes(activeView)}
                      onClick={() => onOpenList(view, vision.id)} />
                  ))}
                </Nested>
              )}
            </div>
          );
        })}
        {error && (
          <p role="alert" className="px-2 py-1 text-[12px] text-[var(--status-danger)]">{t('Could not load. Reload the page to try again.')}</p>
        )}
        {!loading && !error && visions.length === 0 && (
          <SidebarRow size="sm" icon={<Plus size={14} />} label={t('Add a Vision')} onClick={onCreateVision} />
        )}
      </div>
    </SidebarFold>
  );
}

/** The Space's archived Objects, folded away at the foot of the sidebar. */
export function ArchivedObjects({ openObjectId, onOpenObject }: {
  openObjectId: string | null;
  onOpenObject: (id: string) => void;
}) {
  const { t } = useI18n();
  const archived = useArchivedObjects(useActiveSpaceId()).objects;
  if (archived.length === 0) return null;
  return (
    <SidebarFold id="activity-archived" label={t('Archived')} defaultOpen={false}>
      {archived.map((o) => (
        <SidebarRow key={o.id} size="sm" active={openObjectId === o.id} icon={<ObjectIcon size={16} />}
          label={o.name} title={o.name} onClick={() => onOpenObject(o.id)} />
      ))}
    </SidebarFold>
  );
}

/** Rows under a row: one step in, on a hairline from the parent's icon. */
function Nested({ children }: { children: ReactNode }) {
  return <div className="mt-0.5 ml-[15px] space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">{children}</div>;
}

function VisionMenu({ vision, role }: { vision: Vision; role: string | undefined }) {
  const { t } = useI18n();
  const items = useVisionActions(vision, role);
  return <ActionsButton onRow items={items} label={t('{name} settings', { name: vision.name })} />;
}
