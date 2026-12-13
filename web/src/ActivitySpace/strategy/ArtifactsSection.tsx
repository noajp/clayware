'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { formatError } from '@/Function/shared/formatError';
import { formatDateOnly } from '@/Function/shared/dateUtils';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { openDeck } from '@/ActivitySpace/artifacts/slides/artifactDecks';
import { attachFile, ownerOf, useAttachment, useAttachments, useImagePreviewUrl, type AttachmentOwner } from '@/hooks/attachmentData';
import { AttachmentPreview } from '@/Function/shared/attachments/AttachmentList';
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog';
import { getQueryClient } from '@/lib/queryClient';
import { DropdownMenuItem } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useWorkers } from '@/hooks/teamData';
import {
  artifactKey, placeArtifacts, takeArtifactOff, useArtifactChoices, useArtifactLinks,
  type ArtifactKind, type ArtifactSubject,
} from '@/hooks/artifactLinkData';
import { AddPanel, type AddPanelItem } from './AddPanel';
import { ArtifactIcon } from './ArtifactIcon';
import { useOptimisticMembers } from './initiative/optimisticMembers';

/** Opens a Note or a deck where it lives: a notebook in Notes, a deck in
 *  Slides. A file is previewed on the page (FileDialog). */
function openElsewhere(a: { kind: ArtifactKind; id: string }) {
  if (a.kind === 'notebook') openInApp('note', { noteFolderId: a.id, noteSectionId: null, noteId: null });
  else if (a.kind === 'deck') { openInApp('slides'); void openDeck(a.id); }
}

/** A file opened from its card: its latest version, previewed over the page
 *  with its tools, rather than sending the reader to the Space's file list. */
function FileDialog({ fileId, onClose }: { fileId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { data: file, isPending } = useAttachment(fileId);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="w-[min(960px,calc(100vw-2rem))] max-w-none sm:max-w-none">
        <DialogTitle className="truncate pr-8">{file?.name ?? t('File')}</DialogTitle>
        {file ? <AttachmentPreview file={file} owner={ownerOf(file)} height={560} />
          : <p className="text-[13px] text-muted-foreground">{isPending ? t('Reading…') : t('This file is no longer available.')}</p>}
      </DialogContent>
    </Dialog>
  );
}

/** Asks a page's Artifacts to add something related, from its "…": a file
 *  from this computer, or a Note. The section listens for its own subject. */
const ADD_EVENT = 'clayware:add-related';
type AddWhat = 'upload' | 'note';
const subjectKey = (s: ArtifactSubject) => `${s.kind}:${s.id}`;
function requestAddRelated(subject: ArtifactSubject, what: AddWhat) {
  window.dispatchEvent(new CustomEvent(ADD_EVENT, { detail: { key: subjectKey(subject), what } }));
}

/** Where a subject's own files are kept: a Vision keeps none. */
function ownerOfSubject(subject: ArtifactSubject): AttachmentOwner | null {
  if (subject.kind === 'vision') return null;
  return { kind: subject.kind, id: subject.id };
}

/** The page "…"'s ways to add something related: upload a file from this
 *  computer (where the subject keeps files), or add a Note. */
export function AddRelatedMenuItems({ subject }: { subject: ArtifactSubject }) {
  const { t } = useI18n();
  return (
    <>
      {ownerOfSubject(subject) && (
        <DropdownMenuItem onSelect={() => requestAddRelated(subject, 'upload')}>
          <MenuIcon name="upload" />
          {t('Upload from this computer')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => setTimeout(() => requestAddRelated(subject, 'note'), 0)}>
        <MenuIcon name="notebook" />
        {t('Add a Note')}
      </DropdownMenuItem>
    </>
  );
}

type Card = { key: string; kind: ArtifactKind; id: string; name: string; mime: string | null; addedBy: string | null; addedAt: string; linkKey: string | null };

/** A page's related documents — files uploaded to it, and the documents,
 *  Notes and decks placed on it — as cards: a preview of it, its name, who
 *  added it and when, the way a team site shows its documents. There is no
 *  heading: the cards are the section, added to from the page's "…"
 *  (`AddRelatedMenuItems`). With nothing in it, it takes no room. */
export function ArtifactsSection({ subject, canAdd, withFiles = true }: {
  subject: ArtifactSubject;
  canAdd: boolean;
  /** Show the subject's own uploaded files as cards (an Element lists them
   *  under its action row instead, with their import actions). */
  withFiles?: boolean;
}) {
  const { t, locale } = useI18n();
  const { artifacts } = useArtifactLinks(subject);
  const placedKeys = useMemo(() => artifacts.map(artifactKey), [artifacts]);
  const members = useOptimisticMembers(subject.id, placedKeys);
  const [error, setError] = useState<string | null>(null);
  const { data: workers } = useWorkers();
  const byUser = useMemo(() => new Map(workers.filter((w) => w.user_id).map((w) => [w.user_id as string, w])), [workers]);
  const [picking, setPicking] = useState<null | 'all' | 'notes'>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const owner = ownerOfSubject(subject);
  const { data: files } = useAttachments(withFiles ? owner : null);
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onAdd = (e: Event) => {
      const { key, what } = (e as CustomEvent<{ key: string; what: AddWhat }>).detail;
      if (key !== subjectKey(subject)) return;
      if (what === 'upload') uploadRef.current?.click();
      else setPicking('notes');
    };
    window.addEventListener(ADD_EVENT, onAdd);
    return () => window.removeEventListener(ADD_EVENT, onAdd);
  }, [subject]);

  const upload = async (list: FileList | null) => {
    if (!owner || !list?.length) return;
    try {
      for (const f of Array.from(list)) await attachFile(owner, f);
    } catch (e) {
      void appDialog.alert(formatError(e));
    } finally {
      void getQueryClient().invalidateQueries({ queryKey: ['attachments'] });
    }
  };

  // Taken off at once; one just ticked shows when it is read back. Files
  // uploaded to the subject first, then what was placed on it.
  const placed = artifacts.filter((a) => members.ids.includes(artifactKey(a)));
  const placedFileIds = new Set(placed.filter((a) => a.kind === 'file').map((a) => a.id));
  const cards: Card[] = [
    ...(withFiles ? files : []).filter((f) => !placedFileIds.has(f.id)).map((f) => ({
      key: `upload:${f.id}`, kind: 'file' as const, id: f.id, name: f.name, mime: f.mime_type,
      addedBy: f.uploaded_by, addedAt: f.created_at, linkKey: null,
    })),
    ...placed.map((a) => ({ key: a.linkId, kind: a.kind, id: a.id, name: a.name, mime: a.mime, addedBy: a.addedBy, addedAt: a.addedAt, linkKey: artifactKey(a) })),
  ];

  const change = async (k: string, want: boolean) => {
    setError(null);
    try {
      await members.change(k, want, () => (want ? placeArtifacts(subject, [k]) : takeArtifactOff(subject, k)));
    } catch (e) {
      if (picking) setError(formatError(e));
      else void appDialog.alert(formatError(e));
    }
  };

  const panel = picking && <ArtifactsPanel only={picking === 'notes' ? 'notebook' : null}
    placed={artifacts.map((a) => ({ ...a, id: artifactKey(a) }))} selectedIds={new Set(members.ids)} error={error}
    onToggle={(k) => void change(k, !members.ids.includes(k))} onClose={() => { setPicking(null); setError(null); }} />;
  const input = owner && canAdd && (
    <input ref={uploadRef} type="file" multiple hidden aria-hidden="true" tabIndex={-1}
      onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
  );

  if (cards.length === 0) return <>{panel}{input}</>;
  return (
    <section aria-label={t('Artifacts')}>
      {panel}
      {input}
      {previewing && <FileDialog fileId={previewing} onClose={() => setPreviewing(null)} />}
      <div className={GRID}>
        {cards.map((a) => {
          const by = a.addedBy ? byUser.get(a.addedBy) : undefined;
          return (
            <div key={a.key} className="group/card relative min-w-0">
              <button type="button" onClick={() => (a.kind === 'file' ? setPreviewing(a.id) : openElsewhere(a))} className="block w-full min-w-0 text-left">
                <ArtifactThumb artifact={a} />
                <span className="mt-2 line-clamp-2 text-[13px] font-medium leading-5 text-foreground">{a.name}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  {by && <WorkerAvatar worker={by} size={14} title={by.name} />}
                  {formatDateOnly(a.addedAt.slice(0, 10), locale)}
                </span>
              </button>
              {canAdd && a.linkKey && (
                <button type="button" aria-label={t('Remove {name}', { name: a.name })} title={t('Remove {name}', { name: a.name })}
                  onClick={() => void change(a.linkKey!, false)}
                  className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-md bg-[var(--surface-overlay)] text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/card:opacity-100">
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-6';
const LINES = [92, 78, 86, 64, 80];

/** A card's thumbnail as a page: a sheet with its mark and lines of text,
 *  standing on the card's ground. */
function SheetPreview({ icon }: { icon: React.ReactNode }) {
  return (
    <span className="relative block aspect-[16/10] overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-muted)] transition-colors group-hover/card:bg-[var(--surface-strong)]">
      <span className="absolute inset-x-[16%] bottom-0 top-[14%] rounded-t-md bg-[var(--surface-raised)] px-3 pt-3 shadow-[var(--shadow-1)]">
        <span className="mb-2.5 flex items-center gap-1.5">
          {icon}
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
function ArtifactsPanel({ placed, only, ...panel }: {
  placed: { id: string; kind: ArtifactKind; name: string; mime: string | null }[];
  /** Only this kind (Notes, from the page's "Add a Note"). */
  only: ArtifactKind | null;
  selectedIds: ReadonlySet<string>;
  error: string | null;
  onToggle: (key: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { data: choices = [], isPending } = useArtifactChoices(useActiveSpaceId(), true);
  const listed = new Map<string, AddPanelItem>();
  for (const a of [...placed, ...choices.map((c) => ({ ...c, id: artifactKey(c) }))]) {
    if (only && a.kind !== only) continue;
    listed.set(a.id, { id: a.id, name: a.name, icon: <ArtifactIcon kind={a.kind} name={a.name} mime={a.mime} /> });
  }
  return <AddPanel title={only === 'notebook' ? t('Add a Note') : t('Add Artifacts')} searchLabel={t('Search Artifacts…')} emptyLabel={isPending ? t('Reading…') : t('No Artifacts match.')}
    items={[...listed.values()]} {...panel} />;
}
