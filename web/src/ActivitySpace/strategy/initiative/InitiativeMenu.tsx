'use client';

import { useMemo, useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { ActionsButton, type ActionItem } from '@/Function/shared/ActionMenus';
import { MenuShell } from '@/Function/shared/menu';
import { Popover, PopoverAnchor } from '@/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/ui/command';
import { NavStrategyIcon } from '@/Frame/sidebar/NavIcons';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { deleteStrategy, moveInitiative, useStrategies } from '@/hooks/strategyData';
import { buildInitiativeTree, flattenInitiativeTree, inSpace } from './initiativeTree';
import { MenuCheck } from '@/ui/dropdown-menu';
import { PortfolioMembersDialog } from './PortfolioMembersDialog';
import { usePortfolioAccess } from './usePortfolioAccess';

/** The Portfolio a menu acts on — where it sits and who made it. */
interface InitiativeRef {
  id: string;
  name: string;
  /** The Portfolios it is nested in. */
  parentIds: string[];
  created_by: string | null;
  activity_space_id?: string | null;
  vision_id?: string | null;
}

/**
 * A Portfolio's actions, wherever it is shown: who is on it, move it to the
 * top or into another Portfolio, and delete it. Moving is for whoever edits
 * it and deleting for its creator and who manages it (the strategies
 * policies). Deleting leaves the linked Objects and their Elements alone; a
 * refusal is said, not swallowed.
 */
function useInitiativeActions(initiative: InitiativeRef, opts: { onDelete?: () => void } = {}) {
  const { t } = useI18n();
  const [moving, setMoving] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const access = usePortfolioAccess(initiative.activity_space_id);
  const canEdit = access.canEdit(initiative);
  const canDelete = access.canDelete(initiative);

  const remove = async () => {
    const ok = await appDialog.confirm(
      `${t('Delete "{name}"?', { name: initiative.name })} ${t("Its Intents, comments, and nesting links are deleted. Linked Objects stay. This can't be undone.")}`,
    );
    if (!ok) return;
    try { await deleteStrategy(initiative.id); }
    catch (e) { await appDialog.alert(e instanceof Error ? e.message : t('Could not delete the Portfolio')); }
  };

  const items: ActionItem[] = [
    { key: 'members', label: t('Members'), icon: 'members', onSelect: () => setMembersOpen(true) },
    ...(canEdit ? [{ key: 'move', label: t('Move to…'), icon: 'move', onSelect: () => setMoving(true) } satisfies ActionItem] : []),
    ...(canDelete ? [{ key: 'delete', label: t('Delete'), icon: 'delete', separatorBefore: true, onSelect: opts.onDelete ?? (() => void remove()) } satisfies ActionItem] : []),
  ];

  const picker = (
    <>
      {moving && <InitiativeMovePicker initiative={initiative} onClose={() => setMoving(false)} />}
      {membersOpen && <PortfolioMembersDialog portfolio={initiative} onClose={() => setMembersOpen(false)} />}
    </>
  );
  return { items, picker };
}

/** The "…" for a Portfolio — on its row, or beside its name on its page.
 *  `onDelete` replaces the plain confirm (the page asks in its own dialog). */
export function InitiativeActionsButton({ initiative, onDelete, extraItems = [] }: {
  initiative: InitiativeRef;
  onDelete?: () => void;
  /** After its own actions (its page's sections to show or hide). */
  extraItems?: ActionItem[];
}) {
  const { t } = useI18n();
  const { items, picker } = useInitiativeActions(initiative, { onDelete });
  return (
    <>
      <ActionsButton items={[...items, ...extraItems]} label={t('Portfolio actions')} />
      {picker}
    </>
  );
}

// Where a Portfolio can go: to the top, or into any other Portfolio of the
// Space that is not inside it, listed as the tree. The current place is
// checked.
function InitiativeMovePicker({ initiative, onClose }: { initiative: InitiativeRef; onClose: () => void }) {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const { data: strategies } = useStrategies();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const targets = useMemo(() => {
    const inside = new Set<string>([initiative.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const s of strategies) if (!inside.has(s.id) && s.parentIds.some((p) => inside.has(p))) { inside.add(s.id); grew = true; }
    }
    const rows = flattenInitiativeTree(buildInitiativeTree(strategies.filter((s) => inSpace(s, spaceId, () => true))), () => true);
    const seen = new Set<string>();
    return rows.filter(({ initiative: s }) => {
      if (inside.has(s.id) || seen.has(s.id)) return false;
      seen.add(s.id);
      return !q || s.name.toLowerCase().includes(q);
    });
  }, [strategies, spaceId, initiative.id, q]);

  const go = async (to: { parentId: string | null }) => {
    onClose();
    try { await moveInitiative(initiative.id, to, initiative.parentIds); }
    catch (e) {
      // 23514: the target sits inside this Portfolio.
      const code = (e as { code?: string } | null)?.code;
      await appDialog.alert(code === '23514' ? t("A Portfolio can't go inside one of its own.") : e instanceof Error ? e.message : t("Couldn't save"));
    }
  };
  const atTop = initiative.parentIds.length === 0;

  return (
    <Popover open onOpenChange={(v) => { if (!v) onClose(); }}>
      <PopoverAnchor className="h-0" />
      {/* Opened from a right-click menu, it appears as that menu closes and
          hands focus back — a focus move that is not the person leaving it.
          A click elsewhere or Escape still closes it. */}
      <MenuShell width="wide" align="start" onFocusOutside={(e) => e.preventDefault()}>
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t('Move to…')} autoFocus />
          <CommandList>
            <CommandEmpty>{t('No matches.')}</CommandEmpty>
            {!q && (
              <CommandItem value="__top" onSelect={() => void go({ parentId: null })}>
                <span className="flex-1 text-muted-foreground">{t('Top level')}</span>
                {atTop && <MenuCheck />}
              </CommandItem>
            )}
            {targets.map(({ initiative: p, depth, key }) => (
              <CommandItem key={key} value={`strategy ${p.id}`} onSelect={() => void go({ parentId: p.id })}>
                <span style={{ width: q ? 0 : depth * 12 }} className="shrink-0" /><NavStrategyIcon size={12} /><span className="flex-1 truncate">{p.name}</span>
                {initiative.parentIds.includes(p.id) && <MenuCheck />}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </MenuShell>
    </Popover>
  );
}
