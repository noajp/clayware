'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, List as ListIcon, ScrollRow, X } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { appDialog } from '@/Function/shared/appDialogStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { formatError } from '@/Function/shared/formatError';
import { formatDateOnly } from '@/Function/shared/dateUtils';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { openDeck } from '@/ActivitySpace/work/artifacts/slides/artifactDecks';
import { attachFile, ownerOf, useAttachment, useAttachmentActions, useAttachments, useImagePreviewUrl, type Attachment, type AttachmentOwner } from '@/hooks/attachmentData';
import { AttachmentPreview } from '@/Function/shared/attachments/AttachmentList';
import { createPortal } from 'react-dom';
import { useEscapeLayer } from '@/Function/shared/keyboard';
import { PageSection } from '@/Function/shared/PageHead';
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
import { useOptimisticMembers } from '@/ActivitySpace/work/portfolio/optimisticMembers';

/** Opens a Note or a deck where it lives: a notebook in Notes, a deck in
 *  Slides. A file is previewed on the page (FileDialog). */
function openElsewhere(a: { kind: ArtifactKind; id: string }) {
  if (a.kind === 'notebook') openInApp('note', { noteFolderId: a.id, noteSectionId: null, noteId: null });
  else if (a.kind === 'deck') { openInApp('slides'); void openDeck(a.id); }
}

/** A file opened from its card: its latest version, previewed over the page
 *  with its tools, rather than sending the reader to the Space's file list.
 *  The page's own layer rather than a modal dialog, so the preview's full
 *  screen (a layer of its own over the window) still scrolls and takes clicks. */
function FileDialog({ fileId, onClose }: { fileId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { data: file, isPending } = useAttachment(fileId);
  useEscapeLayer(true, onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={file?.name ?? t('File')}
        className="flex max-h-[calc(100vh-2rem)] w-[min(960px,100%)] flex-col gap-3 overflow-auto rounded-xl border border-[var(--border-default)] bg-[var(--surface-dialog)] p-5 shadow-[var(--shadow-dialog)]">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">{file?.name ?? t('File')}</h2>
          <button type="button" onClick={onClose} aria-label={t('Close')} title={t('Close')}
            className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-[var(--surface-strong)] hover:text-foreground">
            <X size={14} />
          </button>
        </div>
        {file ? <AttachmentPreview file={file} owner={ownerOf(file)} height={560} />
          : <p className="text-[13px] text-muted-foreground">{isPending ? t('Reading…') : t('This file is no longer available.')}</p>}
      </div>
    </div>,
    document.body,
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

/** No owner (a Vision): the file actions are wired to nothing. */
const NO_OWNER: AttachmentOwner = { kind: 'strategy', id: '' };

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

type Card = { key: string; kind: ArtifactKind; id: string; name: string; mime: string | null; addedBy: string | null; addedAt: string; linkKey: string | null; upload: Attachment | null };

/** A page's related documents — files uploaded to it, and the documents,
 *  Notes and decks placed on it — under "Related": as cards (a preview of it,
 *  its name, who added it and when, the way a team site shows its documents)
 *  in one row that scrolls sideways, or all as tiles, or as a list — the
 *  person's choice, kept in this browser. Added to from the page's paperclip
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
  const [layout, setLayout] = useState<RelatedLayout>(readLayout);
  const changeLayout = (next: RelatedLayout) => {
    setLayout(next);
    try { window.localStorage.setItem(LAYOUT_KEY, next); } catch { /* private window: this visit only */ }
  };
  const owner = ownerOfSubject(subject);
  const { data: files } = useAttachments(withFiles ? owner : null);
  // Taking off an uploaded file moves it to the trash (kept 30 days).
  const fileActions = useAttachmentActions(owner ?? NO_OWNER);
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
      addedBy: f.uploaded_by, addedAt: f.created_at, linkKey: null, upload: f,
    })),
    ...placed.map((a) => ({ key: a.linkId, kind: a.kind, id: a.id, name: a.name, mime: a.mime, addedBy: a.addedBy, addedAt: a.addedAt, linkKey: artifactKey(a), upload: null })),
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
  const openCard = (a: Card) => (a.kind === 'file' ? setPreviewing(a.id) : openElsewhere(a));
  const takeOff = (a: Card) => {
    if (a.linkKey) { void change(a.linkKey, false); return; }
    if (a.upload && owner) {
      fileActions.remove.mutate(a.upload, { onError: (e) => void appDialog.alert(formatError(e)) });
    }
  };
  const remove = (a: Card) => canAdd && (a.linkKey || (a.upload && owner)) && (
    <button type="button" aria-label={t('Remove {name}', { name: a.name })} title={t('Remove {name}', { name: a.name })}
      onClick={() => takeOff(a)}
      className={layout === 'list'
        ? 'grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/card:opacity-100'
        : 'absolute right-2 top-2 grid size-7 place-items-center rounded-full border border-[var(--border-default)] bg-[var(--surface-overlay)] text-foreground opacity-0 shadow-[var(--shadow-1)] transition-opacity focus-visible:opacity-100 group-hover/card:opacity-100'}>
      <X size={layout === 'list' ? 12 : 14} />
    </button>
  );
  const meta = (a: Card) => {
    const by = a.addedBy ? byUser.get(a.addedBy) : undefined;
    return <>
      {by && <WorkerAvatar worker={by} size={14} title={by.name} />}
      {formatDateOnly(a.addedAt.slice(0, 10), locale)}
    </>;
  };
  // A card: the thumbnail above, and under it a band with the name and when it
  // was added. Its × sits on the corner, on hover.
  const card = (a: Card, className: string) => (
    <div key={a.key} className={`group/card relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-raised)] transition-colors hover:border-[var(--border-default)] ${className}`}>
      <button type="button" onClick={() => openCard(a)} className="block w-full min-w-0 text-left">
        <ArtifactThumb artifact={a} />
        <span className="flex items-center gap-3 border-t border-[var(--border-subtle)] px-3 py-2.5">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{a.name}</span>
          <span className="shrink-0 text-[12px] text-muted-foreground">{formatDateOnly(a.addedAt.slice(0, 10), locale)}</span>
        </span>
      </button>
      {remove(a)}
    </div>
  );
  return (
    <PageSection title={t('Related')} action={<LayoutSwitch value={layout} onChange={changeLayout} />}>
      {panel}
      {input}
      {previewing && <FileDialog fileId={previewing} onClose={() => setPreviewing(null)} />}
      {layout === 'row' ? (
        // One row that scrolls sideways: each card its own width, the row
        // never taller than one card.
        <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
          {cards.map((a) => card(a, 'w-60 shrink-0 snap-start'))}
        </div>
      ) : layout === 'tiles' ? (
        // Every card at once, as many to a line as fit.
        <div className="grid grid-cols-[repeat(auto-fill,minmax(208px,1fr))] gap-4">
          {cards.map((a) => card(a, 'min-w-0'))}
        </div>
      ) : (
        // A line each: its mark, its name, who added it and when.
        <div className="-mx-2 flex flex-col">
          {cards.map((a) => (
            <div key={a.key} className="group/card flex min-h-[46px] items-center gap-2 rounded-lg px-2 hover:bg-[var(--surface-strong)]/60">
              <button type="button" onClick={() => openCard(a)} className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 text-left">
                <span className="grid w-4 shrink-0 place-items-center"><ArtifactIcon kind={a.kind} name={a.name} mime={a.mime} /></span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{a.name}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground">{meta(a)}</span>
              </button>
              {remove(a)}
            </div>
          ))}
        </div>
      )}
    </PageSection>
  );
}

type RelatedLayout = 'row' | 'tiles' | 'list';
const LAYOUT_KEY = 'clayware.related.layout';
const LAYOUTS: { id: RelatedLayout; label: string; icon: React.ReactNode }[] = [
  { id: 'row', label: 'One row', icon: <ScrollRow size={14} /> },
  { id: 'tiles', label: 'Tiles', icon: <LayoutGrid size={14} /> },
  { id: 'list', label: 'List', icon: <ListIcon size={14} /> },
];
function readLayout(): RelatedLayout {
  if (typeof window === 'undefined') return 'row';
  const saved = window.localStorage.getItem(LAYOUT_KEY);
  return LAYOUTS.some((l) => l.id === saved) ? (saved as RelatedLayout) : 'row';
}

/** How Related lays its documents out — one row that scrolls, every one as
 *  tiles, or a list — as three small buttons at the heading's right. */
function LayoutSwitch({ value, onChange }: { value: RelatedLayout; onChange: (next: RelatedLayout) => void }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t('Layout')} className="flex items-center gap-0.5">
      {LAYOUTS.map((l) => (
        <button key={l.id} type="button" role="radio" aria-checked={value === l.id} aria-label={t(l.label)} title={t(l.label)}
          onClick={() => onChange(l.id)}
          className={`grid size-7 place-items-center rounded-md transition-colors ${value === l.id ? 'bg-[var(--surface-strong)] text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
          {l.icon}
        </button>
      ))}
    </div>
  );
}

const LINES = [92, 78, 86, 64, 80];

/** A card's thumbnail as a page: a sheet with its mark and lines of text,
 *  over another, standing on the card's ground. */
function SheetPreview({ icon }: { icon: React.ReactNode }) {
  return (
    <span className="relative block aspect-[16/9] overflow-hidden bg-[var(--surface-muted)] transition-colors group-hover/card:bg-[var(--surface-strong)]">
      <span className="absolute inset-x-[13%] bottom-0 top-[10%] rotate-[2deg] rounded-t-md border border-[var(--border-subtle)] bg-[var(--surface-raised)]" />
      <span className="absolute inset-x-[12%] bottom-0 top-[15%] rounded-t-md border border-[var(--border-subtle)] bg-[var(--surface-raised)] px-3 pt-3 shadow-[var(--shadow-1)]">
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
      <span className="block aspect-[16/9] overflow-hidden bg-[var(--surface-muted)]">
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
