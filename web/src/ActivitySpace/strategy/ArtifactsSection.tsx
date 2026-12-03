'use client';

import { useMemo, useState } from 'react';
import { X } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ConceptSection } from '@/Function/shared/ConceptSection';
import { ContentRow, ContentRowAction } from '@/Function/shared/ContentRow';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { formatError } from '@/Function/shared/formatError';
import { formatDateOnly } from '@/Function/shared/dateUtils';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { openDeck } from '@/ActivitySpace/artifacts/slides/artifactDecks';
import { latestVersionOf } from '@/hooks/attachmentData';
import { useWorkers } from '@/hooks/teamData';
import {
  artifactKey, placeArtifacts, takeArtifactOff, useArtifactChoices, useArtifactLinks,
  type ArtifactKind, type ArtifactSubject,
} from '@/hooks/artifactLinkData';
import { AddPanel, type AddPanelItem } from './AddPanel';
import { ArtifactIcon } from './ArtifactIcon';
import { useOptimisticMembers } from './initiative/optimisticMembers';

/** Opens an artifact where it lives: a file in Files (its latest version), a
 *  notebook in Notes, a deck in Slides. */
async function openArtifact(a: { kind: ArtifactKind; id: string }) {
  if (a.kind === 'notebook') { openInApp('note', { noteFolderId: a.id, noteSectionId: null, noteId: null }); return; }
  if (a.kind === 'deck') { openInApp('slides'); void openDeck(a.id); return; }
  const latest = await latestVersionOf(a.id);
  if (latest) openInApp('files', { files: { fileId: latest.id } });
  else void appDialog.alert('This file is no longer available.');
}

/** The page a subject's Artifacts section is on, for hiding it. */
const ARTIFACT_PAGE = { vision: 'vision', strategy: 'portfolio', object: 'object', element: 'element' } as const;

/** A page's Artifacts: files, notebooks and decks from
 *  Artifacts placed on it, with who placed them and when. */
export function ArtifactsSection({ subject, canAdd }: { subject: ArtifactSubject; canAdd: boolean }) {
  const { t, locale } = useI18n();
  const { artifacts } = useArtifactLinks(subject);
  const placedKeys = useMemo(() => artifacts.map(artifactKey), [artifacts]);
  const members = useOptimisticMembers(subject.id, placedKeys);
  const [error, setError] = useState<string | null>(null);
  const { data: workers } = useWorkers();
  const byUser = useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.user_id as string, w])), [workers]);
  const [picking, setPicking] = useState(false);

  // Taken off at once; one just ticked shows when it is read back.
  const shown = artifacts.filter((a) => members.ids.includes(artifactKey(a)));

  const change = async (k: string, want: boolean) => {
    setError(null);
    try {
      await members.change(k, want, () => (want ? placeArtifacts(subject, [k]) : takeArtifactOff(subject, k)));
    } catch (e) {
      if (picking) setError(formatError(e));
      else void appDialog.alert(formatError(e));
    }
  };

  return (
    <>
    {picking && <ArtifactsPanel placed={artifacts.map((a) => ({ ...a, id: artifactKey(a) }))} selectedIds={new Set(members.ids)} error={error}
      onToggle={(k) => void change(k, !members.ids.includes(k))} onClose={() => { setPicking(false); setError(null); }} />}
    <ConceptSection page={ARTIFACT_PAGE[subject.kind]} id={`${ARTIFACT_PAGE[subject.kind]}-artifacts`} title={t('Artifacts')} count={shown.length}
      columns={[{ key: 'addedBy', label: t('Added by') }, { key: 'added', label: t('Added') }]}
      addLabel={t('Add Artifacts')} onAdd={canAdd ? () => setPicking(true) : undefined}
      empty={shown.length === 0}>
      {(shows) => shown.map((a) => {
        const by = a.addedBy ? byUser.get(a.addedBy) : undefined;
        return (
          <ContentRow key={a.linkId} icon={<ArtifactIcon kind={a.kind} name={a.name} mime={a.mime} />} name={a.name}
            onOpen={() => void openArtifact(a)}
            meta={<>
              {shows('added') && <span className="w-14 text-right">{formatDateOnly(a.addedAt.slice(0, 10), locale)}</span>}
              {shows('addedBy') && <span className="flex w-5 justify-center">{by && <WorkerAvatar worker={by} size={18} title={by.name} />}</span>}
            </>}
            actions={canAdd ? (
              <ContentRowAction label={t('Remove {name}', { name: a.name })} onClick={() => void change(artifactKey(a), false)}><X size={12} /></ContentRowAction>
            ) : undefined} />
        );
      })}
    </ConceptSection>
    </>
  );
}

/** The Space's Artifacts, to tick onto the page. One placed from elsewhere is listed too. */
function ArtifactsPanel({ placed, ...panel }: {
  placed: { id: string; kind: ArtifactKind; name: string; mime: string | null }[];
  selectedIds: ReadonlySet<string>;
  error: string | null;
  onToggle: (key: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data: choices = [], isPending } = useArtifactChoices(useActiveSpaceId(), true);
  const listed = new Map<string, AddPanelItem>();
  for (const a of [...placed, ...choices.map((c) => ({ ...c, id: artifactKey(c) }))]) {
    listed.set(a.id, { id: a.id, name: a.name, icon: <ArtifactIcon kind={a.kind} name={a.name} mime={a.mime} /> });
  }
  return <AddPanel title={t('Add Artifacts')} searchLabel={t('Search Artifacts…')} emptyLabel={isPending ? t('Reading…') : t('No Artifacts match.')}
    items={[...listed.values()]} {...panel} />;
}
