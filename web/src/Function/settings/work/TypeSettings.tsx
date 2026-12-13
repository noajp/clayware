'use client';

import { useMemo, useState } from 'react';
import { MoreHorizontal, Plus } from '@/ui/icons';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { ItemIconButton } from '@/Function/shared/itemIcon/IconPicker';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { typeFallbackIcon } from '@/Function/shared/elementTypeIcon';
import { changeSpaceTypes, mergeSpaceSetting, useSpaceSettings } from '@/hooks/spaceSettingsData';
import { SettingsIsland } from '@/Function/settings/SettingsControls';
import { SpaceSettingsState } from '@/Function/settings/SpaceSettingsState';
import { settingsErrorMessage, spaceTypes, typeIconNames, type SpaceType, type TypeKind } from '@/Function/settings/spaceCatalog';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// Settings › Elements › Types and Settings › Objects › Types: the types the
// Space adds, each with its icon, as one list. The plain Element and Object
// are always there and are not types, so they are not listed. Deleting a type
// removes it from the list; rows that already carry it keep their value.

export function TypeSettings({ kind }: { kind: TypeKind }) {
  const { t } = useI18n();
  const { spaceId, settings, canEdit, loading, error: loadError } = useSpaceSettings();
  const types = useMemo(() => spaceTypes(settings, kind), [settings, kind]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (write: (spaceId: string) => Promise<void>) => {
    if (!spaceId) return;
    setError(null);
    setBusy(true);
    try { await write(spaceId); } catch (e) { setError(settingsErrorMessage(e)); }
    setBusy(false);
  };
  const create = () => {
    const name = draft.trim();
    setCreating(false); setDraft('');
    if (name) void run((id) => changeSpaceTypes(id, kind, { add: name }));
  };
  // One icon a type, under the name the list shows.
  const setIcon = (type: SpaceType, icon: string | null) => run((id) => mergeSpaceSetting(
    id, kind === 'object' ? 'object_type_icons' : 'element_type_icons',
    { set: icon ? { [type.name]: icon } : {}, remove: typeIconNames(settings, kind, type.name).filter((name) => !icon || name !== type.name) }));
  const remove = async (type: SpaceType) => {
    if (!(await appDialog.confirm(t('Delete the type "{name}"? Existing items keep their value.', { name: type.name })))) return;
    await run((id) => changeSpaceTypes(id, kind, { remove: type.name }));
  };
  const ROW = 'flex h-10 items-center gap-2.5 border-b border-[var(--border-subtle)] last:border-b-0';
  const MARK = 'flex size-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-muted)]';

  return (
    <div className="space-y-6">
      <p className="-mt-2 text-[12px] text-muted-foreground">
        {kind === 'object'
          ? t('A type is a name and an icon an Object can wear. An Object works the same without one.')
          : t('A type is a name and an icon an Element can wear. An Element works the same without one.')}
      </p>
      <SpaceSettingsState loading={loading} error={loadError} canEdit={canEdit} />
      {!loading && !loadError && (
        <SettingsIsland>
          <div className="px-5 py-1">
            <div className={ROW}>
              <span className={`${MARK} text-muted-foreground`}>{typeFallbackIcon(kind, 14)}</span>
              <span className="text-[13px] font-medium text-foreground">{kind === 'object' ? t('Object') : t('Element')}</span>
              <span className="rounded-sm bg-[var(--surface-muted)] px-1.5 py-0.5 text-[11px] text-muted-foreground">{t('(default)')}</span>
            </div>
            {types.map((type) => (
              <div key={type.name} className={ROW}>
                <span className={MARK}>
                  {canEdit ? (
                    <ItemIconButton size={14} label={t('Change icon')}
                      value={{ icon: type.icon, color: null }}
                      onChange={(next) => void setIcon(type, next.icon)}
                      defaultIcon={typeFallbackIcon(kind, 14)} />
                  ) : (
                    <ItemIcon icon={type.icon} color={null} size={14} fallback={typeFallbackIcon(kind, 14)} />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{type.name}</span>
                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" disabled={busy} aria-label={t('Actions for {name}', { name: type.name })}><MoreHorizontal size={14} /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void remove(type)}>
                        <MenuIcon name="delete" />
                        {t('Delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            ))}
            {canEdit && (creating ? (
              <div className="flex h-12 items-center">
                <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
                  placeholder={t('New type…')} aria-label={t('New type…')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); create(); }
                    else if (e.key === 'Escape') { setCreating(false); setDraft(''); }
                  }}
                  onBlur={create}
                  className="h-8 w-full rounded-md bg-muted/50 px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/70" />
              </div>
            ) : (
              <div className="flex h-11 items-center">
                <ButtonAppearanceProvider appearance="inline">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setCreating(true)}>
                    <Plus size={14} />
                    {t('Create type')}
                  </Button>
                </ButtonAppearanceProvider>
              </div>
            ))}
            {error && <p role="alert" className="pb-2 text-[12px] text-[var(--status-danger)]">{error}</p>}
          </div>
        </SettingsIsland>
      )}
    </div>
  );
}
