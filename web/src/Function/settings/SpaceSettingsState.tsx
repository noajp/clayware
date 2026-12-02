'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';

/** What a page of Space settings says when there is nothing to show yet, or
 *  when the viewer may not change it. */
export function SpaceSettingsState({ loading, error, canEdit }: {
  loading: boolean;
  error: Error | null;
  canEdit: boolean;
}) {
  const { t } = useI18n();
  if (error) {
    return (
      <p role="alert" className="text-[12px] text-[var(--status-danger)]">
        {t('This Space’s settings could not be loaded. Reload the page to try again.')}
      </p>
    );
  }
  if (loading) return <p className="text-[13px] text-muted-foreground">{t('Loading…')}</p>;
  if (canEdit) return null;
  return <p className="text-[12px] text-muted-foreground">{t('Only owners of this Space can change these.')}</p>;
}
