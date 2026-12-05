'use client';

import { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { fetchExistingDeletionIds, restoreElement } from '@/hooks/elementData';
import type { DeletedBatch } from './useClaywareCopilot';

/**
 * Undo card rendered beside CreatedEntityCard for delete-family tool calls (G2).
 *
 * Checks `element_deletions` live on mount so already-restored batches show
 * "Restored". Clicking Undo restores each remaining `deletionId` in parent-first
 * order without invoking AI.
 */
export function DeletedUndoCard({ batch }: { batch: DeletedBatch }) {
  const { t } = useI18n();
  const key = useMemo(() => batch.deletionIds.join(','), [batch.deletionIds]);
  const [remainingIds, setRemainingIds] = useState<string[] | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchExistingDeletionIds(batch.deletionIds)
      .then((existing) => {
        if (!alive) return;
        setRemainingIds(batch.deletionIds.filter((id) => existing.has(id)));
      })
      .catch(() => {
        if (alive) setRemainingIds(batch.deletionIds);
      });
    return () => { alive = false; };
  }, [key, batch.deletionIds]);

  const isRestored = remainingIds !== null && remainingIds.length === 0;

  const handleUndo = async () => {
    const ids = remainingIds ?? batch.deletionIds;
    if (!ids.length || restoring) return;
    setRestoring(true);
    setError(null);
    const failed: string[] = [];
    for (const id of ids) {
      try {
        await restoreElement(id);
      } catch (e) {
        failed.push(id);
        setError(e instanceof Error ? e.message : String(e));
      }
    }
    setRemainingIds(failed);
    setRestoring(false);
  };

  const titlePreview = batch.titles?.length
    ? batch.titles.slice(0, 2).join(', ') + (batch.count > 2 ? ` +${batch.count - 2}` : '')
    : null;

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-[12px]">
      <div className="min-w-0">
        <p className="truncate font-medium text-foreground">
          {isRestored
            ? (batch.asPersonal ? t('Restored as personal Elements') : t('Restored'))
            : t('Deleted ({n})', { n: batch.count })}
        </p>
        {titlePreview && (
          <p className="truncate text-[11px] text-muted-foreground">{titlePreview}</p>
        )}
        {batch.asPersonal && !isRestored && (
          <p className="text-[11px] text-muted-foreground">
            {t('Restoring brings these back as personal Elements.')}
          </p>
        )}
        {error && <p className="text-[11px] text-[var(--status-danger)]">{error}</p>}
      </div>
      {!isRestored && (
        <Button
          size="xs"
          variant="secondary"
          type="button"
          disabled={restoring || remainingIds === null}
          onClick={() => void handleUndo()}
          className="shrink-0"
        >
          <RotateCcw size={12} />
          <span>{restoring ? t('Restoring…') : t('Undo')}</span>
        </Button>
      )}
    </div>
  );
}
