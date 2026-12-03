'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchDiscoverable, joinObject, type DiscoverableObject } from '@/hooks/discoverData';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useAuthContext } from '@/providers/AuthProvider';
import { Button } from '@/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/dialog';
import { ObjectIcon } from '@/Frame/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';

// The open Space's Objects this person has not joined yet. Joining writes a
// `role='member'` row, after which the Object drops out of the list.

interface DiscoverModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DiscoverModal({ open, onOpenChange }: DiscoverModalProps) {
  const { t } = useI18n();
  const { user } = useAuthContext();
  const userId = user?.id ?? null;
  const spaceId = useActiveSpaceId();
  const qc = useQueryClient();
  const key = ['discover-objects', userId, spaceId];
  const found = useQuery({
    queryKey: key,
    queryFn: () => fetchDiscoverable(userId!, spaceId!),
    enabled: open && !!userId && !!spaceId,
    staleTime: 0,
  });
  const objects = found.data ?? [];
  const [joining, setJoining] = useState<string | null>(null);
  const [joinFailed, setJoinFailed] = useState(false);

  // A refused join keeps its row and says so.
  const join = async (objectId: string) => {
    if (!userId || joining) return;
    setJoinFailed(false);
    setJoining(objectId);
    try {
      await joinObject(userId, objectId);
      qc.setQueryData<DiscoverableObject[]>(key, (prev) => prev?.filter((o) => o.id !== objectId));
    } catch (e) {
      console.error('Failed to join object', e);
      setJoinFailed(true);
    } finally {
      setJoining(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) setJoinFailed(false); onOpenChange(next); }}>
      <DialogContent className="max-w-md p-0 overflow-hidden">
        <DialogHeader className="px-4 py-3 border-b border-border">
          <DialogTitle className="text-[13px] leading-5 font-semibold">{t('Discover')}</DialogTitle>
        </DialogHeader>
        {joinFailed && <p role="alert" className="px-4 pt-2 text-[12px] text-[var(--status-danger)]">{t('Could not join. You may not have access to it.')}</p>}
        <div className="max-h-[420px] overflow-y-auto py-1">
          {found.isError ? (
            <div role="alert" className="flex items-center justify-center gap-2 p-6 text-[12px] leading-4 text-muted-foreground">
              {t('Could not load what you can join. Try again.')}
              <Button variant="secondary" size="xs" onClick={() => void found.refetch()}>{t('Retry')}</Button>
            </div>
          ) : found.isLoading ? (
            <div role="status" className="p-6 text-center text-[12px] leading-4 text-muted-foreground">{t('Loading…')}</div>
          ) : objects.length === 0 ? (
            <div className="p-6 text-center text-[12px] leading-4 text-muted-foreground">{t('No Objects to join.')}</div>
          ) : (
            objects.map((o) => (
              <div key={o.id} className="flex min-h-9 items-center gap-2.5 px-4 py-1 hover:bg-muted/40">
                <ObjectIcon size={14} className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={o.name}>{o.name}</span>
                <Button variant="secondary" size="xs" disabled={joining !== null} aria-label={t('Join {name}', { name: o.name })}
                  onClick={() => void join(o.id)}>{t('Join')}</Button>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
