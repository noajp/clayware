'use client';

import { appDialog } from '@/Function/shared/appDialogStore';

import { useState } from 'react';
import { Plus, Trash2, ChevronsUpDown, ArrowLeft } from '@/ui/icons';
import { Popover, PopoverTrigger, PopoverContent } from '@/ui/popover';
import {
  useActivitySpaces,
  createActivitySpace,
  deleteActivitySpace,
} from '@/hooks/useSupabase';
import { useAuthContext } from '@/providers/AuthProvider';
import { useActiveSpaceId, setActiveSpaceId } from './activeSpaceStore';
import { countSpaceDomains } from './data';
import { MenuCheck } from '@/ui/dropdown-menu';
import { useI18n } from '@/Function/i18n/I18nProvider';

type Panel = 'spaces' | 'create';

/** The Space in use, and the switch to another, at the top of Settings:
 *  what the Settings below it set up belongs to this Space. The list also
 *  creates a Space and deletes the one in use. */
export function SpaceSwitcher() {
  const { t } = useI18n();
  const { user } = useAuthContext();
  const { data: spaces } = useActivitySpaces();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel>('spaces');
  const [draft, setDraft] = useState('');
  const activeId = useActiveSpaceId();

  const active = spaces.find((s) => s.id === activeId) ?? spaces[0];

  const reset = () => { setPanel('spaces'); setDraft(''); };

  const switchTo = (id: string) => {
    setActiveSpaceId(id);
    setOpen(false);
    reset();
  };

  const submitCreate = async () => {
    const next = draft.trim();
    if (!next || !user) return;
    try {
      const space = await createActivitySpace({ name: next, user_id: user.id });
      setActiveSpaceId(space.id);
      window.location.reload();
    } catch (e) {
      console.error('Create failed', e);
    }
  };

  const remove = async () => {
    if (!active) return;
    let domainCount: number;
    try {
      domainCount = await countSpaceDomains(active.id);
    } catch (e) {
      await appDialog.alert(e instanceof Error && e.message ? e.message : t('Could not check the Space for Domains. Try again.'));
      return;
    }
    if (domainCount > 0) {
      await appDialog.alert(t('"{name}" still has Domains. Move or delete them before deleting the Space.', { name: active.name }));
      return;
    }
    if (!await appDialog.confirm(t('Delete Space "{name}"? This can\'t be undone.', { name: active.name }))) return;
    try {
      await deleteActivitySpace(active.id);
      window.location.reload();
    } catch (e) {
      console.error('Delete Space failed', e);
      if (e instanceof Error && e.message) await appDialog.alert(e.message);
    }
  };

  const menuItem = 'w-full flex items-center gap-2.5 px-2 py-1.5 rounded-[5px] text-[13px] text-left transition-colors';

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('Switch Space')}
          className="group/space flex h-9 w-full items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-well)] px-2 text-left transition-colors hover:border-[var(--border-default)]"
        >
          <SpaceMark space={active} size={20} />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
            {active?.name ?? t('Space')}
          </span>
          <ChevronsUpDown size={13} className="shrink-0 text-muted-foreground/70 transition-colors group-hover/space:text-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={t('Switch Space')} className="w-[var(--radix-popover-trigger-width)] min-w-56 p-1">

        {panel === 'spaces' && (
          <>
            {spaces.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => switchTo(s.id)}
                className={`${menuItem} hover:bg-[var(--surface-strong)]`}
              >
                <SpaceMark space={s} size={20} />
                <span className="flex-1 truncate text-foreground">{s.name}</span>
                {s.id === active?.id && <MenuCheck />}
              </button>
            ))}
            <div className="my-0.5 border-t border-border/60" />
            <button
              type="button"
              onClick={() => { setPanel('create'); setDraft(''); }}
              className={`${menuItem} text-muted-foreground hover:bg-[var(--surface-strong)]`}
            >
              <Plus size={14} /> {t('Create Space')}
            </button>
            {active && (
              <button
                type="button"
                onClick={() => void remove()}
                className={`${menuItem} text-destructive hover:bg-destructive/10`}
              >
                <Trash2 size={14} /> {t('Delete Space')}
              </button>
            )}
          </>
        )}

        {panel === 'create' && (
          <>
            <button
              type="button"
              onClick={() => setPanel('spaces')}
              className={`${menuItem} text-muted-foreground hover:bg-[var(--surface-strong)] mb-0.5`}
            >
              <ArrowLeft size={14} />
              <span className="text-[12px] font-medium">{t('Back')}</span>
            </button>
            <div className="my-0.5 border-t border-border/60" />
            <input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void submitCreate(); }
                else if (e.key === 'Escape') setPanel('spaces');
              }}
              placeholder={t('Space name…')}
              aria-label={t('Space name')}
              className="w-full px-2 py-1.5 text-[13px] bg-muted/40 rounded-md text-foreground placeholder:text-muted-foreground/50 outline-none border-none"
            />
          </>
        )}

      </PopoverContent>
    </Popover>
  );
}

/** A Space's mark — its logo (an emoji or an image) where it has one, else
 *  its initial — drawn the same at every size, so the switcher's button and
 *  its list agree. */
function SpaceMark({ space, size }: { space: { name: string; logo?: string | null } | null | undefined; size: number }) {
  const logo = space?.logo ?? null;
  const box = { width: size, height: size };
  const radius = size >= 22 ? 'rounded-md' : 'rounded';
  if (logo && /^\p{Emoji}/u.test(logo) && logo.length <= 4) {
    return <span style={{ ...box, fontSize: Math.round(size * 0.58) }} className={`${radius} flex shrink-0 items-center justify-center bg-muted/60`}>{logo}</span>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  if (logo) return <img src={logo} alt="" style={box} className={`${radius} shrink-0 object-cover`} />;
  return (
    <span style={{ ...box, fontSize: Math.round(size * 0.5) }} className={`${radius} flex shrink-0 items-center justify-center bg-primary/15 font-bold text-primary`}>
      {(space?.name ?? '?').charAt(0).toUpperCase()}
    </span>
  );
}

