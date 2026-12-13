'use client';

import { useState } from 'react';
import { ActivityFeed } from '@/ActivitySpace/work/execution/element/ActivityFeed';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { AppRuntime } from '@/Function/widget/generated/AppRuntime';
import { useSustainmentApp, useSustainmentAppHistory, useSustainmentViewer } from '@/hooks/useSustainmentApp';
import type { Sustainment } from '@/types/database';
import { Button } from '@/ui/button';
import { Download } from '@/ui/icons';
import { documentTheme, standaloneAppDocument } from '@/Function/widget/generated/runtime';

/** A Sustainment built as a free-standing app from a request: the app
 *  itself, sandboxed, with the state the whole Space shares. Rebuilding it
 *  is a conversation with Clay (updateSustainmentApp), not a settings page. */
export function FreeApp({ sustainment, screen }: { sustainment: Sustainment; screen: string | null }) {
  const { t } = useI18n();
  const { app, loading, error, saveState, reportRuntimeError, rebuild } = useSustainmentApp(sustainment.id);
  const [, setReady] = useState(false);
  const viewer = useSustainmentViewer(sustainment.activity_space_id);
  const history = useSustainmentAppHistory(sustainment.id, app?.revision, app?.state);
  if (loading) return <p className="px-8 py-8 text-[14px] text-muted-foreground">{t('Loading…')}</p>;
  if (error || !app) {
    return <p className="px-8 py-8 text-[14px] text-muted-foreground">{t('Could not load this Sustainment. Try again.')}</p>;
  }
  if (!app.source) {
    const stopped = Boolean(app.buildError) || app.buildStuck;
    return (
      <div className="px-8 py-8">
        <p className="text-[14px] text-muted-foreground">
          {app.buildError ?? (app.buildStuck ? t('Building this app stopped. Ask Clay to build it again.') : t('Building this app… it will appear here when it is ready.'))}
        </p>
        {stopped && <Button type="button" variant="primary" size="sm" className="mt-4" onClick={() => void rebuild()}>{t('Try again')}</Button>}
      </div>
    );
  }
  const isStatic = app.kind === 'static';
  const downloadHtml = () => {
    const url = URL.createObjectURL(new Blob([standaloneAppDocument(app.source!, sustainment.name, documentTheme())], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sustainment.name.replace(/[\\/:*?"<>|]/g, '_') || 'page'}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="px-4 py-3 max-md:px-2">
      {isStatic && (
        <div className="mb-1 flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={downloadHtml}><Download size={14} />{t('Download as HTML')}</Button>
        </div>
      )}
      <AppRuntime key={app.revision} source={app.source} state={app.state}
        objectId={sustainment.id} objectName={sustainment.name}
        viewer={viewer.data ?? null} screen={app.screens.some((s) => s.id === screen) ? screen : app.screens[0]?.id ?? null} preview={false} readOnly={isStatic} hideStatus={isStatic} onSave={saveState} onReady={setReady} onRuntimeError={reportRuntimeError} />
      {Boolean(history.data?.length) && (
        <section className="mt-6 max-w-xl" aria-label={t('History')}>
          <h2 className="mb-2 text-[14px] font-medium text-foreground">{t('History')}</h2>
          <ActivityFeed entries={history.data!} compact />
        </section>
      )}
    </div>
  );
}
