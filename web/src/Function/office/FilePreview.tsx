'use client';

import { formatError } from '@/Function/shared/formatError';
import { MarkdownLite } from '@/Function/shared/MarkdownLite';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CodeXml, Download, ExternalLink, Eye, Loader2, Maximize2, Minimize2, Minus, Plus } from '@/ui/icons';
import { Button } from '@/ui/button';
import { translate, useI18n } from '@/Function/i18n/I18nProvider';
import { officeKindOf, readOffice, type OfficePreview } from './officePreview';
import { readDeck, type Deck } from './deckLayout';
import { readWorkbook, type WorkSheet } from './sheetLayout';
import { readDocLayout, type DocLayout } from './docLayout';
import { DeckView } from './DeckView';
import { DocView } from './DocView';
import { SheetView } from './SheetView';
import { OfficeTextView } from './OfficeTextView';
import { withEdit, type EditSession, type OfficeEdit } from './officeEdits';
import { diffDecks, diffDocs, diffWorkbooks } from './officeDiff';
import { appDialog } from '@/Function/shared/appDialogStore';
import { useEscapeLayer } from '@/Function/shared/keyboard';

// A stored file, previewed in place: images and PDFs as themselves, a page
// as itself (sandboxed), text, audio and video in their players,
// and Word / Excel / PowerPoint laid out as their apps lay them out — read
// here, never handed to a viewer service. Anything else offers to open it.
// Where the file lives is the caller's: a FileSource hands over a short-
// lived signed link (and downloads / opens it), so an Element attachment,
// a widget's file or any other stored file previews the same way.

/** What the preview needs to know of a file. */
export interface StoredFile { id: string; name: string; mime_type: string | null }
/** Where a file's bytes come from. */
export interface FileSource {
  signedUrl(file: StoredFile): Promise<string>;
  download(file: StoredFile): Promise<void>;
  open(file: StoredFile): Promise<void>;
}

export type PreviewKind = 'image' | 'pdf' | 'html' | 'text' | 'video' | 'audio' | 'office' | 'other';

/** Pure. How a file is previewed, from its type and name. */
function previewKindOf(file: StoredFile): PreviewKind {
  const mime = file.mime_type ?? '';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (officeKindOf(file.name)) return 'office';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime === 'text/html' || ext === 'html' || ext === 'htm') return 'html';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('text/') || ['md', 'markdown', 'txt', 'csv', 'json', 'log', 'yaml', 'yml'].includes(ext)) return 'text';
  return 'other';
}

/** What a file reads to, for the kinds that are read rather than shown by
 *  the browser itself. */
/** A Markdown file, read formatted or as its source. The switch sits at
 *  the top left on a band of its own, always in view as the document's own
 *  control — clear of the preview's tools, which float at the top right. */
function MarkdownFile({ text }: { text: string }) {
  const { t } = useI18n();
  const [source, setSource] = useState(false);
  return (
    <div>
      <div className="sticky top-0 z-20 flex h-10 items-center bg-background px-2">
        <div role="group" aria-label={t('Show as')} className="flex gap-0.5 rounded-md border border-border/60 p-0.5">
          <Button type="button" shape="tab" size="icon-xs" variant={source ? 'ghost' : 'secondary'} aria-pressed={!source} aria-label={t('Preview')} title={t('Preview')} onClick={() => setSource(false)}><Eye size={14} /></Button>
          <Button type="button" shape="tab" size="icon-xs" variant={source ? 'secondary' : 'ghost'} aria-pressed={source} aria-label={t('Code')} title={t('Code')} onClick={() => setSource(true)}><CodeXml size={14} /></Button>
        </div>
      </div>
      {source
        ? <pre className="whitespace-pre-wrap break-words px-6 pb-6 pt-2 font-mono text-[12.5px] leading-relaxed text-foreground">{text}</pre>
        : <div className="mx-auto max-w-3xl px-6 pb-6 pt-2"><MarkdownLite text={text} className="space-y-3 text-[14px] leading-[1.7]" /></div>}
    </div>
  );
}

/** A Markdown file, by its name or its type. */
function isMarkdown(file: { name: string; mime_type?: string | null }): boolean {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return ['md', 'markdown', 'mdx'].includes(ext) || file.mime_type === 'text/markdown';
}

export interface Loaded { text?: string; office?: OfficePreview; workbook?: WorkSheet[]; doc?: DocLayout; deck?: Deck }

// A file's bytes never change (each upload gets a new path), so what it
// read to is kept for the session: reopening a preview is instant. Only the
// few most recent are kept, so memory stays bounded.
const READ_CACHE = new Map<string, Promise<Loaded>>();
const READ_CACHE_SIZE = 8;

/** Fetches a file through a signed link and reads it — text as text, a
 *  workbook, document or deck into its layout (with the text-only reading
 *  as the fallback where a layout will not read). */
export function readStoredFile(file: StoredFile, source: FileSource, kind: PreviewKind = previewKindOf(file)): Promise<Loaded> {
  const hit = READ_CACHE.get(file.id);
  if (hit) { READ_CACHE.delete(file.id); READ_CACHE.set(file.id, hit); return hit; }
  const officeKind = officeKindOf(file.name);
  const read = (async (): Promise<Loaded> => {
    const signed = await source.signedUrl(file);
    if (kind === 'text' || kind === 'html') return { text: (await (await fetch(signed)).text()).slice(0, 2_000_000) };
    const bytes = await (await fetch(signed)).arrayBuffer();
    // An encrypted Office file is not a zip but a compound file (the old
    // binary container): say so plainly instead of a zip error.
    const head = new Uint8Array(bytes.slice(0, 4));
    if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
      throw new Error(translate('This file is password-protected, so it cannot be previewed. Download it to open it.'));
    }
    if (!(head[0] === 0x50 && head[1] === 0x4b)) throw new Error(translate('This file could not be read. It may be damaged.'));
    if (officeKind === 'xlsx') return { workbook: await readWorkbook(bytes) };
    if (officeKind === 'docx') {
      const doc = await readDocLayout(bytes).catch(() => null);
      return doc ? { doc } : { office: await readOffice('docx', bytes) };
    }
    const deck = await readDeck(bytes).catch(() => null);
    return deck?.slides.length ? { deck } : { office: await readOffice('pptx', bytes) };
  })().catch((e: unknown) => {
    // A zip that will not open is a damaged file, whatever JSZip calls it.
    const message = formatError(e);
    throw new Error(/zip|central directory|end of data/i.test(message) ? translate('This file could not be read. It may be damaged.') : message);
  });
  read.catch(() => READ_CACHE.delete(file.id));
  READ_CACHE.set(file.id, read);
  while (READ_CACHE.size > READ_CACHE_SIZE) READ_CACHE.delete(READ_CACHE.keys().next().value!);
  return read;
}

/** Saving a preview's edits: what the caller tells back about the save. */
export interface FileEditor {
  save(edits: OfficeEdit[]): Promise<{ conflicts: number; skipped: number; newer: boolean }>;
}

export function FilePreview({ file, source, height = 480, actions, presence, editor, compareTo = null }: {
  file: StoredFile; source: FileSource; height?: number;
  /** The caller's own tools for this file (import it, …), shown first. */
  actions?: React.ReactNode;
  /** Who else has the file open. Always in view (the tools show only on
   *  hover, which a PDF's own viewer takes), at the preview's foot. */
  presence?: React.ReactNode;
  /** Given, a workbook's cells and a Word document's paragraphs can be
   *  edited in the preview and saved through it. */
  editor?: FileEditor;
  /** Another version of the file: what differs from it is marked. */
  compareTo?: StoredFile | null;
}) {
  const { t } = useI18n();
  const kind = previewKindOf(file);
  const officeKind = officeKindOf(file.name);
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { text = null, office = null, workbook = null, doc: docLayout = null, deck = null } = loaded ?? {};
  // The version compared against, read like this one; and what differs.
  const [baseline, setBaseline] = useState<{ id: string; loaded: Loaded } | null>(null);
  useEffect(() => {
    if (!compareTo) return;
    let live = true;
    readStoredFile(compareTo, source).then((l) => { if (live) setBaseline({ id: compareTo.id, loaded: l }); }).catch(() => {});
    return () => { live = false; };
  }, [compareTo, source]);
  const base = compareTo && baseline?.id === compareTo.id ? baseline.loaded : null;
  const sheetChanges = useMemo(() => (base?.workbook && workbook ? diffWorkbooks(base.workbook, workbook) : null), [base, workbook]);
  const docChanges = useMemo(() => (base?.doc && docLayout ? diffDocs(base.doc, docLayout) : null), [base, docLayout]);
  const deckChanges = useMemo(() => (base?.deck && deck ? diffDecks(base.deck, deck) : null), [base, deck]);
  const changeCount = sheetChanges?.count ?? docChanges?.count ?? deckChanges?.count ?? null;
  const removedParas = docChanges?.removed ?? deckChanges?.removed ?? 0;
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState(1);
  // Editing, as in a spreadsheet or a document: there is no mode — a
  // workbook's cells and a document's paragraphs can be typed into whenever
  // the file can be saved. What is typed waits as edits until it is saved
  // (or discarded); they belong to the version they were made on, so
  // another version (this one saved, or a newer one listed) starts clean.
  const editable = !!editor && (officeKind === 'xlsx' || officeKind === 'docx' || officeKind === 'pptx');
  const [editState, setEditState] = useState<{ fileId: string; pending: ReadonlyMap<string, OfficeEdit> } | null>(null);
  const pending = useMemo<ReadonlyMap<string, OfficeEdit>>(() => (editState?.fileId === file.id ? editState.pending : new Map()), [editState, file.id]);
  const dirty = pending.size > 0;
  const [saving, setSaving] = useState(false);
  const fileId = file.id;
  const session = useMemo<EditSession | null>(() => (editable
    ? { id: fileId, pending, set: (e) => setEditState((s) => ({ fileId, pending: withEdit(s?.fileId === fileId ? s.pending : new Map(), e) })) }
    : null), [editable, fileId, pending]);
  const discard = async () => {
    if (dirty && !(await appDialog.confirm(t('Discard the changes you have not saved?')))) return;
    setEditState(null);
  };
  const save = async () => {
    if (!editor || !pending.size) return;
    setSaving(true);
    try {
      const out = await editor.save([...pending.values()]);
      setEditState(null);
      const notes = [
        out.newer && t('Someone saved a newer version while you were editing; your changes were added to theirs.'),
        out.conflicts > 0 && t('{n} of your changes replaced a change someone else had just made to the same place.', { n: out.conflicts }),
        out.skipped > 0 && t('{n} of your changes could not be applied: the paragraph is no longer there.', { n: out.skipped }),
      ].filter(Boolean);
      if (notes.length) await appDialog.alert(notes.join('\n'));
    } catch (e) {
      await appDialog.alert(formatError(e));
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    let live = true;
    const fail = (e: unknown) => { if (live) setError(formatError(e)); };
    if (kind === 'text' || kind === 'html' || kind === 'office') {
      readStoredFile(file, source, kind).then((l) => { if (live) setLoaded(l); }).catch(fail);
    } else {
      // Shown by the browser itself (image, PDF, media) — only a link is needed.
      source.signedUrl(file).then((signed) => { if (live) setUrl(signed); }).catch(fail);
    }
    return () => { live = false; };
  }, [file, kind, source]);

  // Full screen is the app's own layer over the whole window, not the
  // browser's Fullscreen API — that is refused inside embedded browsers
  // (the desktop app's pane among them). Esc leaves it, and only it (the
  // page under it, which closes on Esc, never sees the key). With unsaved
  // edits, Esc asks to discard them rather than closing the page under them.
  useEscapeLayer(fullscreen, () => setFullscreen(false));
  useEscapeLayer(dirty, () => { void discard(); });
  const toggleFullscreen = () => setFullscreen((f) => !f);
  const spinner = <div className="flex h-full items-center justify-center text-muted-foreground"><Loader2 size={16} className="animate-spin" /></div>;
  const zoomable = kind === 'html';

  const frame = (
    <div
      className={fullscreen
        ? 'group/preview fixed inset-0 z-[100] flex flex-col overflow-hidden bg-background'
        : 'group/preview relative mt-1 flex flex-col overflow-hidden rounded-lg border border-border/60 bg-background'}
      style={fullscreen ? undefined : { height }}>
      {/* Once something is typed, a bar above the file says so and offers to
          save it (as the file's next version) or let it go. */}
      {dirty && (
        <div className="z-30 flex shrink-0 items-center gap-2 border-b border-border/60 bg-[var(--surface-overlay)] px-3 py-1.5">
          <span className="text-[12.5px] tabular-nums text-foreground">{t('Unsaved changes: {n}', { n: pending.size })}</span>
          <span className="flex-1" />
          <Button type="button" variant="ghost" size="xs" disabled={saving} onClick={() => void discard()}>{t('Discard')}</Button>
          <Button type="button" variant="primary" size="xs" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}{t('Save as new version')}
          </Button>
        </div>
      )}
      {presence && (
        <div className="absolute bottom-2.5 right-2 z-30 rounded-full border border-border/60 bg-[var(--surface-overlay)] p-0.5 shadow-sm">{presence}</div>
      )}
      {/* Tools float over the preview's corner and show on hover: zoom for
          a page, full screen for everything. */}
      <div className={`absolute right-2 z-30 flex items-center gap-0.5 rounded-md border border-border/60 bg-[var(--surface-overlay)] p-0.5 shadow-sm transition-opacity ${dirty ? 'top-12' : 'top-2.5'} ${fullscreen ? '' : 'opacity-0 group-hover/preview:opacity-100 focus-within:opacity-100'}`}>
        {compareTo && (
          <span className="px-1.5 text-[11.5px] tabular-nums text-muted-foreground">
            {changeCount === null ? <Loader2 size={12} className="inline animate-spin" />
              : changeCount === 0 ? t('No changes from the version before')
              : removedParas ? t('{n} changes ({removed} paragraphs removed)', { n: changeCount, removed: removedParas })
              : t('{n} changes', { n: changeCount })}
          </span>
        )}
        {actions}
        {(actions || compareTo) && <span className="mx-0.5 h-4 w-px bg-border/60" />}
        {zoomable && <>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Zoom out')} title={t('Zoom out')} disabled={zoom <= 0.25}
            onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}><Minus size={13} /></Button>
          <button type="button" onClick={() => setZoom(1)} title={t('Reset zoom')} aria-label={t('Reset zoom')}
            className="h-6 min-w-11 rounded px-1 text-[11.5px] tabular-nums text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
            {Math.round(zoom * 100)}%
          </button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Zoom in')} title={t('Zoom in')} disabled={zoom >= 3}
            onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 100) / 100))}><Plus size={13} /></Button>
          <span className="mx-0.5 h-4 w-px bg-border/60" />
        </>}
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Download')} title={t('Download')}
          onClick={() => { void source.download(file).catch((e) => setError(formatError(e))); }}>
          <Download size={13} />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" onClick={toggleFullscreen}
          aria-label={t(fullscreen ? 'Exit full screen' : 'Full screen')} title={t(fullscreen ? 'Exit full screen' : 'Full screen')}>
          {fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {error ? (
          <p className="p-6 text-[13px] text-[var(--status-danger)]">{error}</p>
        ) : !url && !loaded ? spinner : kind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url ?? undefined} alt={file.name} className="mx-auto max-h-full max-w-full object-contain p-4" />
        ) : kind === 'pdf' ? (
          <iframe src={url ?? undefined} title={file.name} className="h-full w-full border-0" />
        ) : kind === 'html' ? (
          // The page as it is, scripts and all, in a sandbox with no origin of
          // its own: it can run, but cannot reach this app, its storage or
          // the person's session. (Storage serves HTML as text, so the page
          // is handed over as srcdoc rather than by its link.) Zoom scales
          // the frame and gives it the room the scale takes away, so the page
          // lays itself out for a wider or narrower window.
          text === null ? spinner : (
            <iframe srcDoc={text} sandbox="allow-scripts" title={file.name}
              style={{ width: `${100 / zoom}%`, height: `${100 / zoom}%`, transform: `scale(${zoom})`, transformOrigin: '0 0' }}
              className="border-0 bg-[var(--sheet-paper)]" />
          )
        ) : kind === 'video' ? (
          <video src={url ?? undefined} controls className="mx-auto max-h-full max-w-full p-4" />
        ) : kind === 'audio' ? (
          <div className="flex h-full items-center justify-center"><audio src={url ?? undefined} controls /></div>
        ) : kind === 'office' ? (
          officeKind === 'xlsx' ? (workbook ? <SheetView sheets={workbook} edit={session} changes={sheetChanges} /> : spinner)
          : docLayout ? <DocView doc={docLayout} edit={session} changes={docChanges} />
          : deck ? <DeckView deck={deck} present={fullscreen} edit={session} changes={deckChanges} />
            : office === null ? spinner : <OfficeTextView preview={office} />
        ) : kind === 'text' ? (
          text === null ? spinner
            // Markdown reads formatted — headings, lists, tables, code, diagrams; other text as written.
            : isMarkdown(file) ? <MarkdownFile text={text} />
            : <pre className="whitespace-pre-wrap break-words p-6 font-mono text-[12.5px] leading-relaxed text-foreground">{text}</pre>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground">
            <p>{t('This file cannot be previewed here.')}</p>
            <Button variant="secondary" size="sm" onClick={() => { void source.open(file); }}>
              <ExternalLink size={13} />{t('Open in new tab')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
  // In full screen the frame is portalled to <body>, so no ancestor's
  // transform or overflow can clip the fixed layer; a quiet placeholder
  // keeps the row's place meanwhile.
  return fullscreen
    ? <><div className="mt-1 rounded-lg border border-dashed border-border/60" style={{ height }} />{createPortal(frame, document.body)}</>
    : frame;
}
