'use client';

import { useMemo, useState, type ReactNode } from 'react';
import type React from 'react';
import { MoreHorizontal, Plus } from '@/ui/icons';
import { NavStrategyIcon, NavStrategyModeIcon } from '@/Frame/sidebar/NavIcons';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { DisclosureTriangle } from '@/Function/shared/DisclosureTriangle';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { SidebarRow, SidebarRowAction } from '@/Function/shared/SidebarRow';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatError } from '@/Function/shared/formatError';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell, MENU_SEPARATOR } from '@/Function/shared/menu';
import { deleteVision, updateVision, useMyVisionRoles, useVisions } from '@/hooks/visionData';
import { placeStrategy, useStrategiesInSpace } from '@/hooks/strategyData';
import { useObjects } from '@/hooks/useSupabase';
import { useArchivedObjects } from '@/hooks/useObjectArchive';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { objectInSpace } from '@/Function/space/objectInSpace';
import {
  buildInitiativeTree, planInitiativeDrop, portfolioOfObject, type InitiativeDropPlace,
} from '@/ActivitySpace/strategy/initiative/initiativeTree';
import type { ClaywareObjectWithChildren, StrategyWithObjects, Vision } from '@/types/database';
import {
  activityTree, litRow, objectRowKey, portfolioRowKey, rowsOf, visionRowKey,
  type OpenItem, type PortfolioBranch,
} from './activityTree';

type Branch = PortfolioBranch<StrategyWithObjects, ClaywareObjectWithChildren>;

// Which rows a person folded or unfolded themselves; a row they never
// touched follows its default (a Vision open, a Portfolio closed).
const FOLD_KEY = 'clayware:activity-tree';
function readFolds(): Record<string, boolean> {
  try { return JSON.parse(window.localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; }
}

// Past this depth the rows stop indenting, so a name stays readable in the
// narrowest sidebar.
const MAX_INDENT_DEPTH = 3;

/** Top quarter of a row: above it. Bottom quarter: below it. Between: inside it. */
function dropPlaceAt(clientY: number, rect: DOMRect): InitiativeDropPlace {
  const y = (clientY - rect.top) / Math.max(rect.height, 1);
  return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
}

/**
 * The Activity sidebar: "Your Activity" (the Space's Visions, each with its
 * Portfolios and the Objects they hold), then the Objects no Portfolio
 * holds and the archived ones. A row's name opens it; its triangle folds
 * what is under it. A Portfolio's row is dragged to reorder it, or onto the
 * middle of another in its Vision to put it inside that one. A Vision's owners
 * and admins rename it from "…", its owners delete it.
 */
export function ActivityList({ open, domainIds, onOpenVision, onOpenPortfolio, onOpenObject, onCreateVision, actions }: {
  /** The thing the open screen shows, to light its row. */
  open: OpenItem;
  /** The Space's Domains and those the viewer was invited to. */
  domainIds: ReadonlySet<string>;
  onOpenVision: (id: string) => void;
  onOpenPortfolio: (id: string, visionId: string | null) => void;
  /** `from`: the Portfolio the row hangs under; null under none. */
  onOpenObject: (id: string, domainId: string | null, from: { strategyId: string; visionId: string | null } | null) => void;
  onCreateVision: () => void;
  /** The heading's own buttons. */
  actions?: ReactNode;
}) {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const { data: visions, loading: visionsLoading, error: visionsError } = useVisions();
  const { data: portfolios, loading: portfoliosLoading, error: portfoliosError } = useStrategiesInSpace();
  const { data: explorer } = useObjects(null);
  const roles = useMyVisionRoles();
  // Portfolios come from the last visit's cache before the Visions do: until
  // both are here the tree would draw one and rearrange itself.
  const failed = !!visionsError || (!!portfoliosError && portfolios.length === 0);
  const ready = !visionsLoading && !portfoliosLoading && !failed;
  const tree = useMemo(() => activityTree(ready ? visions : [], ready ? portfolios : [], ready ? explorer.objects : [],
    (o) => objectInSpace(o, spaceId, domainIds)),
    [ready, visions, portfolios, explorer.objects, spaceId, domainIds]);

  const [folds, setFolds] = useState<Record<string, boolean>>(() => (typeof window === 'undefined' ? {} : readFolds()));
  const [picked, setPicked] = useState<string | null>(null);
  const lit = useMemo(() => {
    // Opened from nowhere in the tree, an Object lights under the Portfolio its page names.
    const from = open?.kind === 'object'
      ? { ...open, portfolioId: portfolioOfObject(portfolios, open.id, open.portfolioId)?.id ?? null } : open;
    return litRow(rowsOf(tree, from), from, picked);
  }, [tree, open, portfolios, picked]);

  // The way to the open row is unfolded when it changes; folding it again
  // after that sticks.
  const litKey = lit?.key ?? null;
  const way = lit ? [lit.key, ...lit.path].join(' ') : null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  if (shownFor !== way) {
    setShownFor(way);
    if (lit) setRevealed(new Set(lit.path));
  }
  const isOpen = (key: string, byDefault: boolean) => revealed.has(key) || (folds[key] ?? byDefault);
  const toggle = (key: string, next: boolean) => {
    if (!next && revealed.has(key)) setRevealed((prev) => { const left = new Set(prev); left.delete(key); return left; });
    const stored = { ...folds, [key]: next };
    setFolds(stored);
    try { window.localStorage.setItem(FOLD_KEY, JSON.stringify(stored)); } catch { /* the choice lasts this visit */ }
  };
  const pick = (key: string, go: () => void) => { setPicked(key); go(); };

  const foldButton = (key: string, name: string, expanded: boolean, has: boolean) => (has ? (
    <SidebarRowAction label={t(expanded ? 'Collapse {name}' : 'Expand {name}', { name })} aria-expanded={expanded} onClick={() => toggle(key, !expanded)}>
      <DisclosureTriangle open={expanded} />
    </SidebarRowAction>
  ) : <span aria-hidden className="size-6 shrink-0" />);

  const objectRow = (o: ClaywareObjectWithChildren, under: Branch | null) => {
    const key = objectRowKey(under?.key ?? null, o.id);
    const domainId = o.domain_id && domainIds.has(o.domain_id) ? o.domain_id : null;
    return (
      <SidebarRow key={key} size="sm" active={litKey === key} icon={<ItemIcon icon={o.icon} size={15} fallback={<ObjectIcon size={15} />} />}
        label={o.name} title={o.name} onClick={() => pick(key, () => onOpenObject(o.id, domainId,
          under ? { strategyId: under.portfolio.id, visionId: under.portfolio.vision_id ?? null } : null))} />
    );
  };

  // The row being dragged, and where it would land.
  const [dragged, setDragged] = useState<{ key: string; group: string | null } | null>(null);
  const [drop, setDrop] = useState<{ key: string; place: InitiativeDropPlace } | null>(null);
  const dropOn = async (to: Branch, place: InitiativeDropPlace) => {
    const from = dragged;
    setDragged(null); setDrop(null);
    if (!from) return;
    // The same tree the rows draw: one Vision's Portfolios, or those whose Vision is not here.
    const here = new Set(visions.map((v) => v.id));
    const level = portfolios.filter((p) => (p.vision_id && here.has(p.vision_id) ? p.vision_id : null) === from.group);
    const plan = planInitiativeDrop(buildInitiativeTree(level), from.key, to.key, place);
    if (!plan) return;
    if (place === 'inside') toggle(portfolioRowKey(to.key), true);
    try {
      await placeStrategy(plan.id, { parentId: plan.fromParentId }, { parentId: plan.toParentId, siblingIds: plan.siblingIds },
        new Map(level.map((p) => [p.id, p.order_index])));
    } catch (e) {
      console.error('Failed to move Portfolio:', e);
      void appDialog.alert(t('Could not move the Portfolio — only its owner can'));
    }
  };
  const dragProps = (b: Branch, group: string | null) => {
    const over = drop?.key === b.key && dragged ? drop.place : null;
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent) => { setDragged({ key: b.key, group }); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.portfolio.id); },
      onDragEnd: () => { setDragged(null); setDrop(null); },
      onDragOver: (e: React.DragEvent) => {
        if (!dragged || dragged.group !== group) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const place = dropPlaceAt(e.clientY, e.currentTarget.getBoundingClientRect());
        if (drop?.key !== b.key || drop.place !== place) setDrop({ key: b.key, place });
      },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop((d) => (d?.key === b.key ? null : d)); },
      onDrop: (e: React.DragEvent) => { e.preventDefault(); void dropOn(b, dropPlaceAt(e.clientY, e.currentTarget.getBoundingClientRect())); },
      className: `${dragged?.key === b.key ? 'opacity-40' : ''} ${over === 'inside' ? 'bg-primary/10' : ''} ${
        over === 'before' ? 'shadow-[inset_0_2px_0_var(--primary)]' : over === 'after' ? 'shadow-[inset_0_-2px_0_var(--primary)]' : ''}`,
    };
  };

  const portfolioRow = (b: Branch, depth: number, group: string | null): ReactNode => {
    const key = portfolioRowKey(b.key);
    const has = b.children.length > 0 || b.objects.length > 0;
    const expanded = has && isOpen(key, false);
    const p = b.portfolio;
    return (
      <div key={key}>
        <SidebarRow {...dragProps(b, group)} size="sm" active={litKey === key} icon={<ItemIcon icon={p.icon} size={15} fallback={<NavStrategyIcon size={15} />} />}
          label={p.name} title={p.name} onClick={() => pick(key, () => onOpenPortfolio(p.id, p.vision_id ?? null))}
          actions={foldButton(key, p.name, expanded, has)} />
        {expanded && <Nested indent={depth < MAX_INDENT_DEPTH}>
          {b.children.map((c) => portfolioRow(c, depth + 1, group))}
          {b.objects.map((o) => objectRow(o, b))}
        </Nested>}
      </div>
    );
  };

  const hasPortfolios = portfolios.length > 0;
  const archived = useArchivedObjects(useMemo(() => [...domainIds], [domainIds])).objects;
  return (
    <>
      <SidebarFold id="activity-tree" label={t('Your Activity')} actions={actions}>
        {tree.visions.map(({ vision, portfolios: held }) => {
          const key = visionRowKey(vision.id);
          const has = held.length > 0;
          const expanded = has && isOpen(key, true);
          return (
            <div key={key}>
              <SidebarRow active={litKey === key} icon={<ItemIcon icon={vision.icon} fallback={<NavStrategyModeIcon size={16} />} />}
                label={vision.name} title={vision.name} onClick={() => pick(key, () => onOpenVision(vision.id))}
                actions={<>
                  <VisionMenu vision={vision} role={roles.get(vision.id)} />
                  {foldButton(key, vision.name, expanded, has)}
                </>} />
              {expanded && <Nested indent>{held.map((b) => portfolioRow(b, 1, vision.id))}</Nested>}
            </div>
          );
        })}
        {tree.loose.map((b) => portfolioRow(b, 1, null))}
        {failed && (
          <p role="alert" className="px-2 py-1 text-[12px] text-[var(--status-danger)]">{t('Could not load. Reload the page to try again.')}</p>
        )}
        {ready && visions.length === 0 && (
          <SidebarRow size="sm" icon={<Plus size={14} />} label={t('Add a Vision')} onClick={onCreateVision} />
        )}
      </SidebarFold>
      {tree.rest.length > 0 && (
        <SidebarFold id="activity-rest" label={t(hasPortfolios ? 'Not in a Portfolio' : 'Objects')}>
          {tree.rest.map((o) => objectRow(o, null))}
        </SidebarFold>
      )}
      {archived.length > 0 && (
        <SidebarFold id="activity-archived" label={t('Archived')} defaultOpen={false}>
          {archived.map((o) => {
            const key = objectRowKey(null, o.id);
            return <SidebarRow key={o.id} size="sm" active={open?.kind === 'object' && open.id === o.id} icon={<ObjectIcon size={15} />}
              label={o.name} title={o.name} onClick={() => pick(key, () => onOpenObject(o.id, o.domain_id, null))} />;
          })}
        </SidebarFold>
      )}
    </>
  );
}

/** Rows under a row: one step in, on a hairline from the parent's icon. */
function Nested({ indent, children }: { indent: boolean; children: ReactNode }) {
  return <div className={`mt-0.5 space-y-0.5 ${indent ? 'ml-[15px] border-l border-[var(--border-subtle)] pl-1.5' : ''}`}>{children}</div>;
}

function VisionMenu({ vision, role }: { vision: Vision; role: string | undefined }) {
  const { t } = useI18n();
  if (role !== 'owner' && role !== 'admin') return null;
  const label = t('{name} settings', { name: vision.name });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={label} title={label}
          className="flex size-6 items-center justify-center rounded-[5px] text-muted-foreground opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/srow:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100">
          <MoreHorizontal size={13} />
        </button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="start">
        <DropdownMenuItem onSelect={async () => {
          const name = (await appDialog.prompt(t('Vision name'), vision.name))?.trim();
          if (name && name !== vision.name) updateVision(vision.id, { name }).catch((e) => void appDialog.alert(formatError(e)));
        }}>{t('Rename')}</DropdownMenuItem>
        {role === 'owner' && <>
          <div className={MENU_SEPARATOR} />
          <DropdownMenuItem onSelect={async () => {
            if (!await appDialog.confirm(t('Delete “{name}”? This can’t be undone.', { name: vision.name }))) return;
            deleteVision(vision.id).catch(() => void appDialog.alert(t('A Vision that still holds Portfolios can’t be deleted. Move or delete them first.')));
          }}>{t('Delete')}</DropdownMenuItem>
        </>}
      </MenuShell>
    </DropdownMenu>
  );
}
