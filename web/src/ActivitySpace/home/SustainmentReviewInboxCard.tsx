'use client';

import { useEffect, useMemo } from 'react';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { readDefinition } from '@/Function/sustainment/definition';
import { claimViews } from '@/Function/sustainment/ledger';
import { useSustainmentFunctions } from '@/hooks/useSustainmentFunctions';
import { useSustainmentRecordHome, useSustainmentRecords } from '@/hooks/useSustainmentRecords';
import { awaitsJudgment, RecordPanel, type RecordView } from '@/ActivitySpace/sustainment/FunctionRecords';
import { getActiveSpaceId, setActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { markNotificationRead } from '@/hooks/notificationData';
import { refreshInbox } from './useInbox';

// A Sustainment record waiting on the person's step of its approval, opened
// from the Inbox (kind sustainment_review): the claim itself — its values,
// where it came from, its approval — with the same confirm and cancel as
// the function's own page, so the person decides here without hunting for
// it. The notification is only the knock: the ledger marks it read once the
// step is confirmed or the claim cancelled.

export function SustainmentReviewInboxCard({ notificationId, isRead, recordId, title, onOpenFunction }: {
  notificationId: string;
  isRead: boolean;
  recordId: string;
  title: string;
  onOpenFunction: (sustainmentId: string, functionId: string, recordId: string) => void;
}) {
  const { t } = useI18n();
  const { home, loading, error } = useSustainmentRecordHome(recordId);
  const functions = useSustainmentFunctions(home?.sustainment_id ?? null);
  const fn = home ? functions.data.find((f) => f.id === home.function_id) ?? null : null;
  const records = useSustainmentRecords(fn?.id ?? null, fn?.status === 'published');
  const view = useMemo(
    () => (claimViews(records.rows) as RecordView[]).find((v) => v.id === recordId) ?? null,
    [records.rows, recordId],
  );
  const def = fn ? readDefinition(fn.definition) : null;
  // Nothing is left to do on a claim already confirmed, cancelled or
  // restated (one the ledger's own marking misses, such as a draft over a
  // row someone then corrected): it stops waiting on the person.
  const settled = !!view && !awaitsJudgment(view);
  useEffect(() => {
    if (!settled || isRead) return;
    void markNotificationRead(notificationId, true).then(refreshInbox).catch((e) => console.error(e));
  }, [settled, isRead, notificationId]);
  const after = (work: Promise<void>) => work.then(() => { refreshInbox(); });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-[12px] text-muted-foreground">{t('Record to confirm')}{fn ? ` · ${fn.name}` : ''}</p>
        <h1 className="mt-1 text-xl font-semibold text-foreground">{title}</h1>
      </div>
      {view && def && fn ? (
        <>
          <RecordPanel view={view} rows={records.rows} def={def} busy={records.busy}
            onConfirm={() => after(records.confirm(view.id))} onCancel={(note) => after(records.cancel(view.id, note))} />
          <div>
            <Button type="button" variant="secondary" size="sm" onClick={() => {
              // The function lives in its own Space: open that Space first,
              // as the Inbox holds notices from every Space.
              if (home && home.activity_space_id !== getActiveSpaceId()) setActiveSpaceId(home.activity_space_id);
              onOpenFunction(fn.sustainment_id, fn.id, view.id);
            }}>
              {t('Open {name}', { name: fn.name })}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {loading || records.loading || functions.loading ? t('Opening…')
            : error || records.error ? t('Could not load the records. Try again.')
            : t('This record is no longer available.')}
        </p>
      )}
    </div>
  );
}
