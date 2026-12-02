'use client';

import { Eye } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';

/** Page-header mark for an Object's viewer: they read everything here and change
 *  nothing. The database refuses their writes; this says so up front. */
export function ViewOnlyBadge() {
  const { t } = useI18n();
  return (
    <span
      className="flex items-center gap-1 px-1 text-[11px] text-muted-foreground"
      title={t('Viewers read everything here and change nothing.')}
    >
      <Eye size={12} />
      {t('View only')}
    </span>
  );
}
