'use client';

import { useQuery } from '@tanstack/react-query';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useExplorerData } from '@/Function/shared/ExplorerDataContext';
import { fetchElementWithDetails } from '@/hooks/elementData';
import { ElementDetailView } from './ElementDetailView';

/** An Element opened by id (⌘K, a link, a note). Loaded Objects give it
 *  live; the read by id covers one that is not in them. */
export function ElementScreen({ elementId, onBack, onOpenObject, onOpenPortfolio, onRefresh }: {
  elementId: string;
  /** Back to where it was opened from; its Object, where it has one. */
  onBack: (objectId: string | null) => void;
  onOpenObject: (objectId: string) => void;
  onOpenPortfolio: (portfolioId: string) => void;
  onRefresh?: () => void;
}) {
  const { t } = useI18n();
  const { objects } = useExplorerData();
  const query = useQuery({
    queryKey: ['element-detail', elementId],
    queryFn: () => fetchElementWithDetails(elementId),
  });
  const listed = objects.flatMap((o) => o.elements ?? []).find((e) => e.id === elementId);
  const element = listed ?? query.data ?? null;
  if (!element) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground" role="status">
        <p>{t(query.isPending || query.isFetching ? 'Opening…' : 'This Element is no longer available.')}</p>
        {!query.isPending && <Button variant="ghost" onClick={() => onBack(null)}>{t('Back')}</Button>}
      </div>
    );
  }
  const back = () => onBack(element.object_id ?? element.objects?.[0]?.id ?? null);
  const home = element.object_id ? objects.find((o) => o.id === element.object_id) : undefined;
  return (
    <ElementDetailView
      key={element.id}
      element={element}
      objectPath={home ? [{ id: home.id, name: home.name }] : element.objects ?? []}
      onBack={back}
      onNavigateRoot={back}
      onRefresh={() => { void query.refetch(); onRefresh?.(); }}
      onNavigateObject={onOpenObject}
      onOpenPortfolio={onOpenPortfolio}
    />
  );
}
