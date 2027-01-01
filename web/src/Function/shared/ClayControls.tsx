'use client';
import { ChevronDown } from '@/ui/icons';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { MENU_SEPARATOR, MenuSectionLabel, MenuShell } from '@/Function/shared/menu';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { CLAY_EFFORTS, CLAY_MODELS, setClaySettings, useClaySettings } from './claySettings';

/** Under a request box: who answers (the Agent) and how hard it thinks. Which
 *  model runs is chosen in the menu, and is not written beside the name. */
export function ClayControls({ disabled }: { disabled?: boolean }) {
  const { t } = useI18n();
  const settings = useClaySettings();
  const effort = CLAY_EFFORTS.find((e) => e.id === settings.effort) ?? CLAY_EFFORTS[1];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={disabled} aria-label={t('The Agent settings')}
          className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground disabled:opacity-50">
          <span className="font-medium text-foreground">Agent</span>
          <span>{t(effort.label)}</span>
          <ChevronDown size={12} />
        </button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="start">
        <MenuSectionLabel>{t('Model')}</MenuSectionLabel>
        {CLAY_MODELS.map((m) => (
          <DropdownMenuItem key={m.id} onSelect={() => setClaySettings({ model: m.id })}>
            <span className="flex-1">{t(m.label)}</span>{m.id === settings.model && <MenuCheck />}
          </DropdownMenuItem>
        ))}
        <div className={MENU_SEPARATOR} />
        <MenuSectionLabel>{t('Effort')}</MenuSectionLabel>
        {CLAY_EFFORTS.map((e) => (
          <DropdownMenuItem key={e.id} onSelect={() => setClaySettings({ effort: e.id })}>
            <span className="flex-1">{t(e.label)}</span>{e.id === settings.effort && <MenuCheck />}
          </DropdownMenuItem>
        ))}
      </MenuShell>
    </DropdownMenu>
  );
}
