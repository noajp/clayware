'use client';

import { appDialog } from '@/Function/shared/appDialogStore';
import { translate } from '@/Function/i18n/I18nProvider';
import { linkObjectToPortfolio } from './portfolioData';
import { placeArtifacts } from './artifactLinkData';

/** What a create card adds to the thing it just made. The thing exists by
 *  now, so a failure is told, not thrown: trying the card again would make a
 *  second one. */
export async function addToNew(...writes: Promise<unknown>[]): Promise<void> {
  const failed = (await Promise.allSettled(writes)).filter((r) => r.status === 'rejected');
  if (failed.length === 0) return;
  console.error('Created, with parts missing:', ...failed.map((r) => r.reason));
  void appDialog.alert(translate('It was created, but not everything picked could be added to it.'));
}

/** A new Object's Portfolios and Artifacts. */
export function placeNewObject(objectId: string, input: { portfolioIds?: string[]; artifactKeys?: string[] }): Promise<void> {
  return addToNew(
    ...(input.portfolioIds ?? []).map((id) => linkObjectToPortfolio(id, objectId)),
    placeArtifacts({ kind: 'object', id: objectId }, input.artifactKeys ?? []),
  );
}
