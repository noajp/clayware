'use client';

import { useState } from 'react';
import { ActivityFeed } from '@/ActivitySpace/execution/element/ActivityFeed';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { AppRuntime } from '@/Function/widget/generated/AppRuntime';
import { useSustainmentApp, useSustainmentAppHistory, useSustainmentViewer } from '@/hooks/useSustainmentApp';
import type { Sustainment } from '@/types/database';

/** A Sustainment built as a free-standing app from a request: the app
 *  itself, sandboxed, with the state the whole Space shares. Rebuilding it
 *  is a conversation with Clay (updateSustainmentApp), not a settings page. */
export function FreeApp({ sustainment, screen }: { sustainment: Sustainment; screen: string | null }) {
  const { t } = useI18n();
  const { app, loading, error, saveState, reportRuntimeError } = useSustainmentApp(sustainment.id);
  const [, setReady] = useState(false);
  const viewer = useSustainmentViewer(sustainment.activity_space_id);
  const history = useSustainmentAppHistory(sustainment.id, app?.revision, app?.state);
  if (loading) return <p className="px-8 py-8 text-[14px] text-muted-foreground">{t('Loading…')}</p>;
  if (error || !app) {
    return <p className="px-8 py-8 text-[14px] text-muted-foreground">{t('Could not load this Sustainment. Try again.')}</p>;
  }
  if (!app.source) {
    return <p className="px-8 py-8 text-[14px] text-muted-foreground">
      {app.buildError ?? (app.buildStuck ? t('Building this app stopped. Ask Clay to build it again.') : t('Building this app… it will appear here when it is ready.'))}
    </p>;
  }
  return (
    <div className="px-4 py-3 max-md:px-2">
      <AppRuntime key={app.revision} source={app.source} state={app.state}
        objectId={sustainment.id} objectName={sustainment.name}
        viewer={viewer.data ?? null} screen={app.screens.some((s) => s.id === screen) ? screen : app.screens[0]?.id ?? null} preview={false} readOnly={false} onSave={saveState} onReady={setReady} onRuntimeError={reportRuntimeError} />
      {Boolean(history.data?.length) && (
        <section className="mt-6 max-w-xl" aria-label={t('History')}>
          <h2 className="mb-2 text-[14px] font-medium text-foreground">{t('History')}</h2>
          <ActivityFeed entries={history.data!} compact />
        </section>
      )}
    </div>
  );
}
