'use client';

import { useCallback, useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { SlidersHorizontal } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MainIsland, type IslandCrumb } from '@/Function/shared/MainIsland';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { ScreenIcon } from '@/Function/sustainment/ScreenIcon';
import { screenOfType, type Screen } from '@/Function/sustainment/screens';
import type { TypeDef } from '@/Function/sustainment/definition';
import { useSustainmentFunctions } from '@/hooks/useSustainmentFunctions';
import { useSustainments } from '@/hooks/useSustainments';
import { useSustainmentApp } from '@/hooks/useSustainmentApp';
import type { Sustainment, SustainmentFunction } from '@/types/database';
import { EMPTY_LIST, listed, ScreenActions, ScreenPage, type ListState } from './app/ScreenPage';
import { RecordForm } from './app/RecordForm';
import { RecordPage } from './app/RecordPage';
import { SustainmentHome } from './app/SustainmentHome';
import { FreeApp } from './app/FreeApp';
import { useFunctionApp, type AppView } from './app/useFunctionApp';
import { ViewPage } from './app/ViewPage';
import { FunctionPage } from './FunctionPage';

// A Sustainment as the application its company uses, opened from its button
// on the ModeRail: its home, the screens of its functions (a list, a board,
// a calendar, a report), a record's own page, and each function's
// definition. Which screens there are and what they show comes from the
// definitions; functions are added in the Sustainment console.

/** A place inside a Sustainment: its home, a function's screen or
 *  definition, or a record. */
export interface SustainmentPlace { functionId: string | null; screen?: string | null; recordId?: string | null }

/** No icon: the name's first letter, sized to the icon's box. */
function Initial({ sustainment, size }: { sustainment: Sustainment; size: number }) {
  return <span className="font-semibold leading-none" style={{ fontSize: Math.round(size * 0.8) }}>{Array.from(sustainment.name.trim())[0] ?? ''}</span>;
}

export function SustainmentView({ sustainmentId, functionId, screen, recordId, onGo, onAddFunction }: {
  sustainmentId: string | null;
  functionId: string | null;
  screen: string | null;
  recordId: string | null;
  onGo: (place: SustainmentPlace) => void;
  /** Open the console on adding a function to this Sustainment. */
  onAddFunction: () => void;
}) {
  const { t } = useI18n();
  const { data: sustainments, loading, error, updateSustainment } = useSustainments();
  const sustainment = sustainmentId ? sustainments.find((s) => s.id === sustainmentId) ?? null : null;
  const functions = useSustainmentFunctions(sustainment?.id ?? null);
  const { app } = useSustainmentApp(sustainment?.id ?? null);

  if (!sustainment) {
    if (loading) return null;
    return (
      <MainIsland crumbs={[{ id: 'sustainment', label: t('Sustainment') }]}>
        <p className="px-8 py-8 text-[14px] text-muted-foreground">
          {error
            ? t('Could not load this Sustainment. Try again.')
            : t('This Sustainment was not found. It may have been deleted, or it belongs to another Space.')}
        </p>
      </MainIsland>
    );
  }

  const fn = functionId ? functions.data.find((f) => f.id === functionId) ?? null : null;
  // Built from a request as one app: the app is the whole page.
  if ((sustainment.app_revision ?? 0) > 0 || sustainment.app_building) {
    const icon = (size: number) => <ItemIcon icon={sustainment.icon} size={size} fallback={<Initial sustainment={sustainment} size={size} />} />;
    return (
      <MainIsland crumbs={[{ id: sustainment.id, label: sustainment.name, icon: icon(14) },
        ...(() => { const open = app?.screens.find((s) => s.id === screen) ?? app?.screens[0]; return open ? [{ id: open.id, label: open.label }] : []; })()]}>
        <div className="flex-1 overflow-auto"><FreeApp sustainment={sustainment} screen={screen} /></div>
      </MainIsland>
    );
  }
  const icon = (size: number) => <ItemIcon icon={sustainment.icon} size={size} fallback={<Initial sustainment={sustainment} size={size} />} />;
  const home: IslandCrumb = { id: sustainment.id, label: sustainment.name, icon: icon(14) };

  if (fn) {
    return (
      <FunctionScreens key={fn.id} fn={fn} screenKey={screen} recordId={recordId}
        crumbs={[{ ...home, onClick: () => onGo({ functionId: null }) }]}
        onGo={(to, record) => onGo({ functionId: fn.id, screen: to, recordId: record })}
        definition={
          <FunctionPage fn={fn} onOpenScreen={(key) => onGo({ functionId: fn.id, screen: key })}
            onUpdate={async (patch) => { await functions.updateFunction({ id: fn.id, patch }); }}
            onRemove={async () => { await functions.removeFunction(fn.id); onGo({ functionId: null }); }} />
        } />
    );
  }

  // The page head shows what a failed save throws; say it in the person's language.
  const save = (patch: Partial<Pick<Sustainment, 'name' | 'description'>>) => updateSustainment({ id: sustainment.id, patch })
    .catch((e) => { throw new Error(t(e instanceof Error ? e.message : "Couldn't save")); });

  return (
    <MainIsland crumbs={[home]}>
      <div className="flex-1 overflow-auto">
        <SustainmentHome sustainment={sustainment} icon={icon(20)} functions={functions.data} loading={functions.loading} error={functions.error}
          onSave={save} onGo={onGo} onAddFunction={onAddFunction} />
      </div>
    </MainIsland>
  );
}

/** One function's pages. What is looked for on each list is kept here, so
 *  going into a record and back leaves the list as it was. */
function FunctionScreens({ fn, screenKey, recordId, crumbs, definition, onGo }: {
  fn: SustainmentFunction;
  screenKey: string | null;
  recordId: string | null;
  crumbs: IslandCrumb[];
  definition: React.ReactNode;
  onGo: (screen: string | null, recordId?: string | null) => void;
}) {
  const { t } = useI18n();
  const app = useFunctionApp(fn);
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const scroll = useRef<Record<string, number>>({});
  const scrollOf = useCallback((key: string) => scroll.current[key] ?? 0, []);
  const onScrolled = useCallback((key: string, top: number) => { scroll.current[key] = top; }, []);
  // A record being written, on the page it was started from: going to
  // another page leaves it there, and coming back finds it as it was.
  const here = `${screenKey ?? ''}|${recordId ?? ''}`;
  const [writing, setWriting] = useState<{ at: string; type: TypeDef; record?: AppView; preset?: Record<string, unknown> } | null>(null);
  const draft = fn.status === 'draft';
  const defined = { id: `${fn.id}:definition`, label: t('Setup'), icon: <SlidersHorizontal size={14} /> };
  const inFunction: IslandCrumb = { id: fn.id, label: fn.name, onClick: () => onGo('definition') };

  const asked = app.screens.find((s) => s.key === screenKey) ?? null;
  // A draft opens on its definition, a published function on its first screen.
  const atDefinition = screenKey === 'definition' || app.screens.length === 0 || (!recordId && !asked && draft);
  const setupButton = <Button type="button" variant="ghost" size="icon-sm" aria-label={t('Setup of {name}', { name: fn.name })} title={t('Setup of {name}', { name: fn.name })} onClick={() => onGo('definition')}><SlidersHorizontal size={14} /></Button>;

  if (writing && writing.at === here && !draft) {
    const back = () => setWriting(null);
    const home = asked ?? screenOfType(app.screens, writing.type.key) ?? app.screens[0];
    return (
      <MainIsland crumbs={[...crumbs, { id: home.key, label: home.label, icon: <ScreenIcon screen={home} size={14} />, onClick: back },
        { id: 'writing', label: writing.record ? t('Edit {type}', { type: writing.type.label || writing.type.key }) : t('New {type}', { type: writing.type.label || writing.type.key }) }]}>
        <RecordForm key={`${writing.type.key}:${writing.record?.id ?? 'new'}`} app={app} type={writing.type} record={writing.record} preset={writing.preset} onClose={back}
          onSaved={(id) => { back(); if (writing.record && id) onGo(screenKey, id); }} />
      </MainIsland>
    );
  }

  if (recordId && screenKey !== 'definition') {
    const record = app.standing(recordId) && app.views.find((v) => v.id === recordId)?.proposes ? app.views.find((v) => v.id === recordId)! : app.standing(recordId);
    const home = asked ?? screenOfType(app.screens, record?.type ?? null);
    const list = home?.type ? lists[home.key] ?? EMPTY_LIST : EMPTY_LIST;
    const siblings = home?.type && record?.type === home.type.key ? listed(app, home as Screen & { type: TypeDef }, list).map((r) => r.id) : [];
    return (
      <MainIsland crumbs={[...crumbs,
        ...(home ? [{ id: home.key, label: home.label, icon: <ScreenIcon screen={home} size={14} />, onClick: () => onGo(home.key) }] : [inFunction]),
        { id: recordId, label: record ? app.nameOf(record) || t('Record') : t('Record') }]}>
        {record
          ? <RecordPage key={record.id} app={app} record={record} siblings={siblings}
              onEdit={() => { const type = app.def.types.find((x) => x.key === record.type); if (type) setWriting({ at: here, type, record }); }}
              onAdd={(type, preset) => setWriting({ at: here, type, preset })}
              onOpen={(id) => {
                // A record of another kind opens under its own list.
                const type = app.views.find((v) => v.id === id)?.type ?? record.type;
                onGo(type === home?.type?.key ? home?.key ?? null : screenOfType(app.screens, type)?.key ?? null, id);
              }} />
          : <p className="px-[30px] py-8 text-[13px] text-muted-foreground max-md:px-4">{app.ledger.loading ? t('Loading…') : t('This record is no longer available.')}</p>}
      </MainIsland>
    );
  }

  if (atDefinition) {
    return (
      <MainIsland crumbs={[...crumbs, { id: fn.id, label: fn.name }, defined]}>
        <div className="flex-1 overflow-auto">{definition}</div>
      </MainIsland>
    );
  }

  const screen = asked ?? app.screens[0];
  const path = [...crumbs, { id: screen.key, label: screen.label, icon: <ScreenIcon screen={screen} size={14} /> }];
  if (screen.view) {
    return (
      <MainIsland crumbs={path} actions={setupButton}>
        <ViewPage key={screen.key} app={app} screen={screen} onOpen={(id) => onGo(screenOfType(app.screens, app.standing(id)?.type ?? null)?.key ?? null, id)} />
      </MainIsland>
    );
  }
  const typed = screen as Screen & { type: TypeDef };
  const write = () => setWriting({ at: here, type: typed.type, preset: Object.fromEntries(screen.filter.filter((f) => f.is.length === 1).map((f) => [f.field, f.is[0]])) });
  return (
    <MainIsland crumbs={path} actions={<>{setupButton}<ScreenActions app={app} type={typed.type} onNew={write} /></>}>
      <ScreenPage key={screen.key} app={app} screen={typed} state={lists[screen.key] ?? EMPTY_LIST} onNew={write} scrollOf={scrollOf} onScrolled={onScrolled}
        onState={(next) => setLists((l) => ({ ...l, [screen.key]: next }))} onOpen={(id) => onGo(screen.key, id)} />
    </MainIsland>
  );
}
