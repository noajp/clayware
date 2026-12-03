'use client';

import type { ReactNode } from 'react';
import { ClayAvatar } from '@/AIP/ai/ClayAvatar';
import { LanguageSelect } from '@/Function/i18n/LanguageSelect';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ThinkingTrace } from '@/Function/shared/ThinkingTrace';
import { FileText, Globe, Plus } from '@/ui/icons';

/** The frame of the sign-in pages: the form at the left, and at the right —
 *  where there is room for it — Clay and a conversation with her, drawn with
 *  the app's own parts. */
export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid min-h-dvh bg-[var(--surface-raised)] lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-6 py-5 sm:px-10">
        <header className="flex items-center justify-between gap-4">
          <a href="/homepage" className="rounded-md text-[18px] font-semibold tracking-[-0.01em] text-foreground">Clayware</a>
          <LanguageSelect />
        </header>
        <main className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[360px]">
            <div className="mb-6 lg:hidden"><ClayAvatar size="md" /></div>
            {children}
          </div>
        </main>
      </div>
      <aside aria-label={t('What Clay does')} className="hidden min-w-0 p-3 pl-0 lg:block">
        <div className="flex h-full flex-col items-center justify-center overflow-hidden rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-rail)] px-10 py-12">
          <div className="w-full max-w-[460px]">
            <div className="-ml-5 size-[148px]"><ClayAvatar size="stage" /></div>
            <h2 className="mt-3 text-[24px] font-semibold leading-8 text-foreground">{t('Ask Clay to do the work.')}</h2>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t('Clay plans it and does it. Your team judges and approves.')}</p>
            <Conversation />
          </div>
        </div>
      </aside>
    </div>
  );
}

/** A sample exchange: a picture of the product, not a control. */
function Conversation() {
  const { t } = useI18n();
  return (
    <div aria-hidden="true" inert className="mt-7 space-y-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-raised)] p-5 text-[13px] leading-[1.6] shadow-[var(--shadow-overlay)]">
      <div className="flex justify-end">
        <p className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[var(--surface-muted)] px-4 py-2 text-foreground">{t('What is holding up the store opening?')}</p>
      </div>
      <div className="flex items-center gap-2 text-[12px] font-medium text-foreground/85">
        <ClayAvatar size="xs" /><span>{t('Clay')}</span>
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
