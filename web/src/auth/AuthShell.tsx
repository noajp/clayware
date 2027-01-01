'use client';

import type { ReactNode } from 'react';
import { LanguageSelect } from '@/Function/i18n/LanguageSelect';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ClayConversationSample } from '@/Function/shared/ClayConversationSample';

/** The frame of the sign-in pages: the form at the left, and at the right —
 *  where there is room for it — a conversation with the Agent, drawn with the
 *  app's own parts. */
export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid min-h-dvh bg-[var(--surface-raised)] lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-6 py-5 sm:px-10">
        <header className="flex items-center justify-between gap-4">
          <a href="/homepage" className="flex items-center gap-2 rounded-md text-[18px] font-semibold tracking-[-0.01em] text-foreground">
            <img src="/clayware-logo.png" alt="" width={28} height={24} />
            Clayware
          </a>
          <LanguageSelect />
        </header>
        <main className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-[360px]">
            {children}
          </div>
        </main>
      </div>
      <aside aria-label={t('What the Agent does')} className="hidden min-w-0 p-3 pl-0 lg:block">
        <div className="flex h-full flex-col items-center justify-center overflow-hidden rounded-[14px] border border-[var(--border-subtle)] bg-[var(--surface-rail)] px-10 py-12">
          <div className="w-full max-w-[460px]">
            <h2 className="text-[24px] font-semibold leading-8 text-foreground">{t('Ask the Agent to do the work.')}</h2>
            <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t('The Agent plans it and does it. Your team judges and approves.')}</p>
            <div className="mt-7"><ClayConversationSample /></div>
          </div>
        </div>
      </aside>
    </div>
  );
}
