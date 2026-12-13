'use client';

import { useMemo, useState } from 'react';
import { X } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { formatError } from '@/Function/shared/formatError';
import { formatDateOnly } from '@/Function/shared/dateUtils';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { openDeck } from '@/ActivitySpace/artifacts/slides/artifactDecks';
import { latestVersionOf, useImagePreviewUrl } from '@/hooks/attachmentData';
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

/** A page's Artifacts — the documents, Notes and decks that belong to it —
 *  as cards: a preview of it, its name, who placed it and when, the way a
 *  team site shows its documents. There is no heading: the cards are the
 *  section. With nothing placed it keeps a card's room and shows a faint
 *  card there while the pointer is on it (or a key reaches it); with cards,
 *  the same faint card waits at the end of the grid. */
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

  if (shown.length === 0 && !canAdd) return null;
  const panel = picking && <ArtifactsPanel placed={artifacts.map((a) => ({ ...a, id: artifactKey(a) }))} selectedIds={new Set(members.ids)} error={error}
    onToggle={(k) => void change(k, !members.ids.includes(k))} onClose={() => { setPicking(false); setError(null); }} />;
  // The card a placed one would make, drawn faint — a page, a grey title, a
  // grey mark — and nothing written on it: the card itself asks to be
  // clicked. It shows while the pointer is on the section (or a key reaches
  // it); its name is for assistive tech.
  const add = (
    <button type="button" onClick={() => setPicking(true)} aria-label={t('Add Artifacts')}
      className="group/add block w-full min-w-0 text-left opacity-0 transition-opacity focus-visible:opacity-100 group-hover/artifacts:opacity-100">
      <SheetPreview faint />
      <span className="mt-2.5 block h-2.5 w-3/4 rounded-full bg-[var(--surface-strong)] opacity-60" />
      <span className="mt-2 flex items-center gap-1.5 opacity-60">
        <span className="size-3.5 rounded-full bg-[var(--surface-strong)]" />
        <span className="h-2 w-12 rounded-full bg-[var(--surface-strong)]" />
      </span>
    </button>
  );

  if (shown.length === 0) {
    // Nothing placed: the faint card's room, empty until the pointer is on
    // it (or a key reaches it).
    return (
      <section aria-label={t('Artifacts')} className={`group/artifacts ${GRID}`}>
        {panel}
        {add}
      </section>
    );
  }
  return (
    <section aria-label={t('Artifacts')} className="group/artifacts">
      {panel}
      <div className={GRID}>
        {shown.map((a) => {
          const by = a.addedBy ? byUser.get(a.addedBy) : undefined;
          return (
            <div key={a.linkId} className="group/card relative min-w-0">
              <button type="button" onClick={() => void openArtifact(a)} className="block w-full min-w-0 text-left">
                <ArtifactThumb artifact={a} />
                <span className="mt-2 line-clamp-2 text-[13px] font-medium leading-5 text-foreground">{a.name}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  {by && <WorkerAvatar worker={by} size={14} title={by.name} />}
                  {formatDateOnly(a.addedAt.slice(0, 10), locale)}
                </span>
              </button>
              {canAdd && (
                <button type="button" aria-label={t('Remove {name}', { name: a.name })} title={t('Remove {name}', { name: a.name })}
                  onClick={() => void change(artifactKey(a), false)}
                  className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md bg-[var(--surface-overlay)] text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/card:opacity-100">
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
        {canAdd && add}
      </div>
    </section>
  );
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-6';
const LINES = [92, 78, 86, 64, 80];

/** A card's thumbnail as a page: a sheet with its mark and lines of text,
 *  standing on the card's ground. Faint, it is the empty card's. */
function SheetPreview({ icon, faint = false }: { icon?: React.ReactNode; faint?: boolean }) {
  return (
    <span className={`relative block aspect-[16/10] overflow-hidden rounded-lg border bg-[var(--surface-muted)] ${faint ? 'border-dashed border-[var(--border-default)]' : 'border-[var(--border-subtle)] transition-colors group-hover/card:bg-[var(--surface-strong)]'}`}>
      <span className={`absolute inset-x-[16%] bottom-0 top-[14%] rounded-t-md bg-[var(--surface-raised)] px-3 pt-3 ${faint ? 'opacity-40' : 'shadow-[var(--shadow-1)]'}`}>
        <span className="mb-2.5 flex items-center gap-1.5">
          {icon ?? <span className="size-3.5 rounded-sm bg-[var(--surface-strong)]" />}
          <span className="h-1.5 w-2/5 rounded-full bg-[var(--surface-strong)]" />
        </span>
        {LINES.map((w) => <span key={w} className="mb-1.5 block h-1 rounded-full bg-[var(--surface-strong)]" style={{ width: `${w}%` }} />)}
      </span>
    </span>
  );
}

/** What a placed artifact shows on its card: an image its own picture; a
 *  document, Note or deck a page with its mark. */
function ArtifactThumb({ artifact: a }: { artifact: { kind: ArtifactKind; id: string; name: string; mime: string | null } }) {
  const { data: url } = useImagePreviewUrl(a.kind === 'file' ? a.id : null, a.mime);
  if (url) {
    return (
      <span className="block aspect-[16/10] overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-muted)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed link, not a static asset */}
        <img src={url} alt="" className="size-full object-cover transition-transform duration-300 group-hover/card:scale-[1.02]" />
      </span>
    );
  }
  return <SheetPreview icon={<ArtifactIcon kind={a.kind} name={a.name} mime={a.mime} size={14} />} />;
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
