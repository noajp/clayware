'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useBrowserLiveView } from '@/hooks/browserLiveViewData';
import { useNow } from '@/Function/shared/useNow';

/** The latest frame from a runner started with --live-view. RLS returns it
 *  only to the person who accepted that runner and only for ten minutes.
 *  Taking control is exclusive in the relay: agent calls wait while the
 *  person clicks and types here. */
export function BrowserLiveView({ runId }: { runId: string }) {
  const { t } = useI18n();
  const now = useNow();
  const { session, uid, error, act } = useBrowserLiveView(runId);
  const [text, setText] = useState('');

  if (!session?.frame_jpeg) return null;
  const controlling = session.control_by === uid
    && !!session.control_until && new Date(session.control_until).getTime() > now;

  const input = (kind: string, payload: Record<string, unknown>) =>
    act('queue_browser_live_input', { p_asset_id: session.asset_id, p_kind: kind, p_payload: payload });

  return (
    <section className="mt-2 overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex min-w-0 items-center gap-2 px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-foreground">{t('Live browser')}{session.title ? ` · ${session.title}` : ''}</p>
          <p className="truncate text-[11px] text-muted-foreground">{controlling ? t('You are controlling this browser. Clay is waiting.') : session.url}</p>
        </div>
        <Button size="xs" variant={controlling ? 'primary' : 'secondary'}
          onClick={() => void act('set_browser_live_control', { p_asset_id: session.asset_id, p_control: !controlling })}>
          {t(controlling ? 'Give control back' : 'Take control')}
        </Button>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`data:image/jpeg;base64,${session.frame_jpeg}`}
        alt={session.title ?? t('Live browser')}
        className={`block h-auto w-full ${controlling ? 'cursor-crosshair' : ''}`}
        onClick={(e) => {
          if (!controlling) return;
          const r = e.currentTarget.getBoundingClientRect();
          void input('click', {
            x: Math.round((e.clientX - r.left) / r.width * session.width),
            y: Math.round((e.clientY - r.top) / r.height * session.height),
          });
        }}
        onWheel={(e) => { if (controlling) void input('scroll', { deltaY: Math.round(e.deltaY) }); }}
      />
      {controlling && (
        <div className="flex gap-2 p-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              const value = text;
              setText('');
              void (async () => {
                if (/^https?:\/\//.test(value)) await input('navigate', { url: value });
                else { if (value) await input('type', { text: value }); await input('key', { key: 'Enter' }); }
              })();
            }}
            placeholder={t('Type text or a URL, then press Enter')}
            className="min-w-0 flex-1 rounded-md border border-border bg-input px-2 py-1.5 text-[12px] text-foreground"
          />
        </div>
      )}
      {error && <p role="alert" className="px-2.5 pb-2 text-[11px] text-[var(--status-danger)]">{error}</p>}
    </section>
  );
}
