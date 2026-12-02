'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';
import type { SettingsReach } from './useSpaceSettingDomains';

/** What a page of Space settings says when there is nothing to show yet, or
 *  when the viewer may change only part of it. */
export function SpaceSettingsState({ loading, error, empty, reach }: {
  loading: boolean;
  error: Error | null;
  empty: boolean;
  reach: SettingsReach;
}) {
  const { t } = useI18n();
  if (error) {
    return (
      <p role="alert" className="text-[12px] text-[var(--status-danger)]">
        {t('This Space’s settings could not be loaded. Reload the page to try again.')}
      </p>
    );
  }
  if (loading) return empty ? <p className="text-[13px] text-muted-foreground">{t('Loading…')}</p> : null;
  if (empty) return <p className="text-[13px] text-muted-foreground">{t('There is nothing to set here until this Space has an Object.')}</p>;
  if (reach === 'all') return null;
  return (
    <p className="text-[12px] text-muted-foreground">
      {reach === 'none'
        ? t('Only people who manage this Space’s Objects can change these.')
        : t('Your changes reach the part of this Space you manage.')}
    </p>
  );
}
