'use client';

import { useMemo, useState } from 'react';
import { MoreHorizontal, Plus } from '@/ui/icons';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { ItemIconButton } from '@/Function/shared/itemIcon/IconPicker';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { typeFallbackIcon, type TypeKind } from '@/Function/shared/elementTypeIcon';
import { notifyDomainsChanged } from '@/Function/space/domainsStore';
import { addDomainObjectType, changeDomainElementTypes, removeDomainObjectType, setDomainTypeIcon } from '@/hooks/domainData';
import type { Domain } from '@/types/database';
import { SettingsIsland } from './SettingsControls';
import { SpaceSettingsState } from './SpaceSettingsState';
import { mergeTypes, typeIconNames, typesOf, writeEach, writeProblem, type SpaceType } from './spaceCatalog';
import { useSpaceSettingDomains } from './useSpaceSettingDomains';

// Settings › Elements › Types and Settings › Objects › Types: the types the
// Space adds, each with its icon, as one list. The plain Element and Object
// are always there and are not types, so they are not listed. Deleting a type
// removes it from the list; rows that already carry it keep their value.

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Writes one row's icon for a type, under one spelling of its name. */
async function writeIcon(domain: Domain, kind: TypeKind, name: string, icon: string | null): Promise<void> {
  for (const stored of typeIconNames(domain, kind, name)) {
    if (stored !== name || !icon) await setDomainTypeIcon(domain.id, kind, stored, null);
  }
  if (icon) await setDomainTypeIcon(domain.id, kind, name, icon);
}

async function addType(domain: Domain, kind: TypeKind, name: string): Promise<void> {
  if (kind === 'object') { await addDomainObjectType(domain.id, name); return; }
  // Element types are stored with an uppercase first letter.
  const stored = name.charAt(0).toUpperCase() + name.slice(1);
  await changeDomainElementTypes(domain.id, (now) => (now.some((n) => sameName(n, stored)) ? now : [...now, stored]));
}

async function removeType(domain: Domain, kind: TypeKind, name: string): Promise<void> {
  if (kind === 'object') await removeDomainObjectType(domain.id, name);
  else await changeDomainElementTypes(domain.id, (now) => now.filter((n) => !sameName(n, name)));
  await writeIcon(domain, kind, name, null);
}

export function TypeSettings({ kind }: { kind: TypeKind }) {
  const { t } = useI18n();
  const { domains, writable, reach, loading, error: loadError } = useSpaceSettingDomains();
  const types = useMemo(() => mergeTypes(domains, kind), [domains, kind]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = reach !== 'none';

  const run = async (targets: readonly Domain[], write: (domain: Domain) => Promise<void>) => {
    setError(null);
    setBusy(true);
    const result = await writeEach(targets, write);
    // Read back what is stored, so the list shows what landed and nothing else.
    notifyDomainsChanged();
    setBusy(false);
    setError(writeProblem(result));
  };
  const create = () => {
    const name = draft.trim();
    setCreating(false); setDraft('');
    if (name) void run(writable, (d) => addType(d, kind, name));
  };
  const stores = (d: Domain, type: SpaceType) => typesOf(d, kind).some((n) => sameName(n, type.name));
  const remove = async (type: SpaceType) => {
    if (!(await appDialog.confirm(t('Delete the type "{name}"? Existing items keep their value.', { name: type.name })))) return;
    await run(
      writable.filter((d) => stores(d, type) || typeIconNames(d, kind, type.name).length > 0),
      (d) => removeType(d, kind, type.name),
    );
  };
  const ROW = 'flex h-10 items-center gap-2.5 border-b border-[var(--border-subtle)] last:border-b-0';
  const MARK = 'flex size-7 shrink-0 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-muted)]';

  return (
    <div className="space-y-6">
      <p className="-mt-2 text-[12px] text-muted-foreground">
        {kind === 'object'
          ? t('A type is a name and an icon an Object can wear. An Object works the same without one.')
          : t('A type is a name and an icon an Element can wear. An Element works the same without one.')}
      </p>
      <SpaceSettingsState loading={loading} error={loadError} empty={domains.length === 0} reach={reach} />
      {domains.length > 0 && (
        <SettingsIsland>
          <div className="px-5 py-1">
            <div className={ROW}>
              <span className={`${MARK} text-muted-foreground`}>{typeFallbackIcon(kind, 14)}</span>
              <span className="text-[13px] font-medium text-foreground">{kind === 'object' ? t('Object') : t('Element')}</span>
              <span className="rounded-[4px] bg-[var(--surface-muted)] px-1.5 py-0.5 text-[11px] text-muted-foreground">{t('(default)')}</span>
            </div>
            {types.map((type) => (
              <div key={type.name} className={ROW}>
                <span className={MARK}>
                  {canEdit ? (
                    <ItemIconButton size={14} label={t('Change icon')}
                      value={{ icon: type.icon, color: null }}
                      onChange={(next) => void run(writable, (d) => writeIcon(d, kind, type.name, next.icon))}
                      defaultIcon={typeFallbackIcon(kind, 14)} />
                  ) : (
                    <ItemIcon icon={type.icon} color={null} size={14} fallback={typeFallbackIcon(kind, 14)} />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{type.name}</span>
                {/* A type stored only where the viewer may not write has nothing for them to delete. */}
                {writable.some((d) => stores(d, type)) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" disabled={busy} aria-label={t('Actions for {name}', { name: type.name })}><MoreHorizontal size={14} /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[160px]">
                      <DropdownMenuItem className="text-[13px] text-[var(--status-danger)]" onSelect={() => void remove(type)}>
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
                  className="h-8 w-full rounded-md bg-muted/50 px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/60" />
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
