'use client';

import { useMemo } from 'react';
import { Box, Home, MoreHorizontal } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { SidebarFold } from '@/Function/shared/SidebarFold';
import { appDialog } from '@/Function/shared/appDialogStore';
import { SidebarRow, SidebarRowAction, SidebarTitle } from '@/Function/shared/SidebarRow';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { readDefinition } from '@/Function/sustainment/definition';
import { claimViews } from '@/Function/sustainment/ledger';
import { ScreenIcon } from '@/Function/sustainment/ScreenIcon';
import { screensOf, type Screen } from '@/Function/sustainment/screens';
import { useSustainmentFunctions } from '@/hooks/useSustainmentFunctions';
import { useSustainmentRecords } from '@/hooks/useSustainmentRecords';
import { useSustainmentApp } from '@/hooks/useSustainmentApp';
import { HAS_RECORDS, NOT_ALLOWED, useSustainments } from '@/hooks/useSustainments';
import type { SustainmentFunction } from '@/types/database';

type Go = (place: { functionId: string | null; screen?: string | null }) => void;

/** More screens than this, and a function's master data and reports fold
 *  under headings of their own. */
const FLAT_SCREENS = 7;

/**
 * The sidebar while a Sustainment is open, the application's own menu: its
 * home, each published function's screens with how many records wait to be
 * confirmed, then the functions' setup, where a draft says so. Functions are
 * added on the Sustainment's home. The title's menu deletes the Sustainment.
 */
export function SustainmentList({ sustainmentId, functionId, screen, onGo, onDeleted }: {
  sustainmentId: string | null;
  /** The open function, or null on the Sustainment's home. */
  functionId: string | null;
  /** Its open screen's key, 'definition', or null for its first. */
  screen: string | null;
  onGo: Go;
  /** The Sustainment is gone: leave its page. */
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const { data: sustainments, deleteSustainment } = useSustainments();
  const sustainment = sustainments.find((s) => s.id === sustainmentId) ?? null;
  const { data: functions, loading } = useSustainmentFunctions(sustainment?.id ?? null);
  const { app } = useSustainmentApp(sustainment?.id ?? null);
  if (!sustainment) return null;
  const published = functions.filter((f) => f.status === 'published');
  // One app built from a request has no functions and no setup. Its
  // places are declared with the app and drawn here, in Clayware's own
  // sidebar; the island holds only the open screen.
  const freeApp = (sustainment.app_revision ?? 0) > 0 || sustainment.app_building;
  const remove = async () => {
    const message = functions.length > 0
      ? t('Delete “{name}” and its functions? This can’t be undone.', { name: sustainment.name })
      : t('Delete “{name}”? This can’t be undone.', { name: sustainment.name });
    if (!await appDialog.confirm(message)) return;
    try {
      await deleteSustainment(sustainment.id);
      onDeleted();
    } catch (e) {
      const reason = e instanceof Error && (e.message === HAS_RECORDS || e.message === NOT_ALLOWED) ? e.message : 'The Sustainment could not be deleted. Please try again.';
      void appDialog.alert(t(reason));
    }
  };
  return (
    <>
      <SidebarTitle title={<span title={sustainment.name}>{sustainment.name}</span>} actions={(
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarRowAction label={t('Sustainment actions')} onClick={() => {}} className="size-6 justify-center text-muted-foreground hover:text-foreground">
              <MoreHorizontal size={14} />
            </SidebarRowAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuItem onSelect={() => void remove()}><MenuIcon name="delete" />{t('Delete Sustainment')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )} />
      {freeApp && app && app.screens.length > 0
        ? <AppScreens sustainmentId={sustainment.id} screens={app.screens} screen={screen} onGo={onGo} />
        : <SidebarRow active={functionId === null} label={t('Home')} icon={<Home size={16} />} onClick={() => onGo({ functionId: null })} />}
      {!freeApp && published.map((f) => (
        <FunctionMenu key={f.id} fn={f} named={published.length > 1} open={functionId === f.id} screen={screen} onGo={onGo} />
      ))}
      {!freeApp && <SidebarFold key={loading ? 'loading' : 'read'} id={`sustainment-setup:${sustainment.id}`} label={t('Setup')} defaultOpen={published.length === 0}>
        {functions.length === 0
          ? <p className="px-2.5 text-[12px] leading-[18px] text-muted-foreground/80">{t('No functions yet')}</p>
          : functions.map((f) => (
            <SidebarRow key={f.id} size="sm" active={functionId === f.id && (screen === 'definition' || (screen === null && f.status === 'draft'))} label={f.name}
              icon={<ItemIcon icon={f.icon} size={16} fallback={<Box size={16} />} />} meta={f.status === 'draft' ? t('Draft') : undefined}
              onClick={() => onGo({ functionId: f.id, screen: 'definition' })} />
          ))}
      </SidebarFold>}
    </>
  );
}

/** A free app's declared places, in the sidebar's own grammar: quiet
 *  icon-and-label rows, folded under their headings where the app
 *  declared sections. The app draws no navigation of its own. */
function AppScreens({ sustainmentId, screens, screen, onGo }: {
  sustainmentId: string;
  screens: { id: string; label: string; icon?: string; group?: string }[];
  screen: string | null;
  onGo: Go;
}) {
  const row = (s: typeof screens[number]) => (
    <SidebarRow key={s.id} size="sm" label={s.label}
      icon={<ItemIcon icon={s.icon ? `lucide:${s.icon}` : null} size={16} fallback={<Box size={16} />} />}
      active={screen === s.id || (!screens.some((x) => x.id === screen) && s.id === screens[0].id)}
      onClick={() => onGo({ functionId: null, screen: s.id })} />
  );
  const groups = [...new Set(screens.map((s) => s.group).filter(Boolean))] as string[];
  return (
    <>
      <div className="space-y-0.5">{screens.filter((s) => !s.group).map(row)}</div>
      {groups.map((g) => (
        <SidebarFold key={g} id={`sustainment-app:${sustainmentId}:${g}`} label={g}>
          {screens.filter((s) => s.group === g).map(row)}
        </SidebarFold>
      ))}
    </>
  );
}

function FunctionMenu({ fn, named, open, screen, onGo }: {
  fn: SustainmentFunction;
  /** Its name heads its screens: the Sustainment has other functions. */
  named: boolean;
  open: boolean;
  screen: string | null;
  onGo: Go;
}) {
  const { t } = useI18n();
  const { rows } = useSustainmentRecords(fn.id);
  const screens = useMemo(() => screensOf(readDefinition(fn.definition)), [fn.definition]);
  const waiting = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of claimViews(rows)) if (v.stage === 'claim' && (v.current || v.proposes) && v.type) counts.set(v.type, (counts.get(v.type) ?? 0) + 1);
    return counts;
  }, [rows]);
  // A type with several screens counts its waiting records on the first.
  const firsts = new Set(screens.filter((s, i) => screens.findIndex((x) => x.type?.key === s.type?.key) === i).map((s) => s.key));
  const row = (s: Screen) => (
    <SidebarRow key={s.key} size="sm" label={s.label} icon={<ScreenIcon screen={s} size={16} />}
      active={open && (screen === s.key || (screen === null && s.key === screens[0]?.key))}
      meta={(s.type && firsts.has(s.key) && waiting.get(s.type.key)) || undefined}
      onClick={() => onGo({ functionId: fn.id, screen: s.key })} />
  );
  const flat = screens.length <= FLAT_SCREENS;
  const main = flat ? screens : screens.filter((s) => s.group === 'work');
  const folds = flat ? [] : ([['masters', t('Master data')], ['reports', t('Reports')]] as const).map(([group, label]) => ({ group, label, screens: screens.filter((s) => s.group === group) })).filter((f) => f.screens.length > 0);
  const list = <div className="space-y-0.5">{main.map(row)}</div>;
  return (
    <>
      {named ? <SidebarFold id={`sustainment-fn:${fn.id}`} label={fn.name}>{list}</SidebarFold> : <div className="mt-1">{list}</div>}
      {folds.map((f) => (
        <SidebarFold key={f.group} id={`sustainment-fn:${fn.id}:${f.group}`} label={f.label}>{f.screens.map(row)}</SidebarFold>
      ))}
    </>
  );
}
