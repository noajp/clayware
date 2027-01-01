'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';
import { ThinkingTrace } from '@/Function/shared/ThinkingTrace';
import { FileText, Globe, Plus } from '@/ui/icons';

/** A sample exchange with the Agent, drawn with the app's own parts: a picture of
 *  the product, not a control. On the sign-in pages and in the onboarding. */
export function ClayConversationSample() {
  const { t } = useI18n();
  return (
    <div aria-hidden="true" inert className="space-y-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-5 text-[13px] leading-[1.6] shadow-[var(--shadow-overlay)]">
      <div className="flex justify-end">
        <p className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[var(--surface-muted)] px-4 py-2 text-foreground">{t('What is holding up the store opening?')}</p>
      </div>
      <ThinkingTrace working={false} defaultOpen seconds={6} steps={[
        { key: 'read', primary: t('Read the Elements'), secondary: t('Store opening'), count: t('{n} rows', { n: 24 }), icon: <FileText strokeWidth={1.6} />, status: 'success' },
        { key: 'web', primary: t('Searched the web'), secondary: t('health inspection booking'), icon: <Globe strokeWidth={1.6} />, status: 'success' },
        { key: 'add', primary: t('Added an Element'), secondary: t('Book the inspection'), icon: <Plus strokeWidth={1.6} />, status: 'success' },
      ]} />
      <p className="text-foreground/95">{t('Two things are waiting: the health inspection is not booked, and the kitchen quote needs your approval. I added the booking and will prepare the form.')}</p>
    </div>
  );
}
