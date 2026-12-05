'use client';
import { formatError } from '@/Function/shared/formatError';
import dynamic from 'next/dynamic';
import { Button } from '@/ui/button';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Calendar,
  Clock,
  Compass,
  Folder as FolderIcon,
  ListChecks,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  RotateCcw,
  Square,
  X,
} from '@/ui/icons';
import { ClayAvatar } from './ClayAvatar';
import { SidebarReveal } from '@/Function/shared/SidebarReveal';
import { buildCopilotContext, type ChatPlanStep, type CopilotAttachment, type CopilotContext, type CopilotSubject } from './useClaywareCopilot';
import { CopilotMessageView, AttachmentChips } from './CopilotMessages';
import { ChatPlan } from './ChatPlan';
import { ATTACH_ACCEPT, AttachError, MAX_FILES, MAX_IMAGE_BYTES, MAX_PDF_BYTES, readAttachment } from './copilotFiles';
import { ClaywareFilePicker } from './ClaywareFilePicker';
import { CopilotFolderPicker } from './CopilotFolderPicker';
import { useClayMood, useCopilotConversation } from './CopilotProvider';
import { CredentialChatHint } from '@/AIP/connectors/CredentialChatHint';
import { getActiveSpaceId, useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { useIsSpaceOwner } from '@/AIP/connectors/data';
import { toDateOnlyString } from '@/Function/shared/dateUtils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useSpacePlan } from '@/hooks/spacePlanData';
import { planHasClay } from '@/Function/space/spacePlan';
import { openPlanSettings } from '@/Function/settings/settingsNav';

const SlidesAssistant = dynamic(() => import('@/ActivitySpace/artifacts/slides/SlidesAssistant').then((m) => m.SlidesAssistant), { ssr: false });

/** Single curated set of starters shown beneath the composer while the conversation is empty. */
const QUICK_STARTERS = [
  {
    icon: ListChecks,
    label: 'Review priorities',
    prompt: 'Summarize my highest-priority and overdue Elements right now.',
  },
  {
    icon: Compass,
    label: 'Check Portfolio progress',
    prompt: 'Summarize current progress and blockers across our Portfolios.',
  },
  {
    icon: Calendar,
    label: 'Plan today',
    prompt: 'Suggest a focused plan for what I should tackle today.',
  },
  {
    icon: Clock,
    label: 'Find stalled Elements',
    prompt: 'Find Elements that have stalled',
  },
] as const;

/**
 * Clay's size on the Agent screen, by the stage's height (cqh): minimum, default and
 * maximum in one clamp. Empty, Clay is the subject; in a conversation Clay steps back
 * so the messages get the room, but stays in view the whole time.
 */
const CLAY_SIZE = {
  page: { empty: 'clamp(112px, 26cqh, 176px)', chat: 'clamp(72px, 14cqh, 120px)' },
  floating: { empty: 'clamp(64px, 20cqh, 112px)', chat: 'clamp(44px, 10cqh, 64px)' },
} as const;

/**
 * The glide between the empty and the chatting layout: a move within the screen. Under
 * reduced motion the app's global rule makes it instant; Clay still stays on screen.
 */
const GLIDE_EASE = 'duration-[380ms] ease-[cubic-bezier(0.645,0.045,0.355,1)]';
const GLIDE = `transition-[flex-grow,width,height] ${GLIDE_EASE}`;

const FLOAT_KEY = 'clayware.copilot.float';
const FLOAT_MIN_W = 320;
const FLOAT_MIN_H = 280;

/** The pop-up's place, measured from the bottom-right corner of the page so
 *  it stays in that corner when the window changes size. */
interface FloatRect { right: number; bottom: number; width: number; height: number }
type Edge = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

const EDGE_CLASS: Record<Edge, string> = {
  n: 'left-3 right-3 top-0 h-2 cursor-ns-resize',
  s: 'left-3 right-3 bottom-0 h-2 cursor-ns-resize',
  w: 'top-3 bottom-3 left-0 w-2 cursor-ew-resize',
  e: 'top-3 bottom-3 right-0 w-2 cursor-ew-resize',
  nw: 'left-0 top-0 h-4 w-4 cursor-nwse-resize',
  se: 'right-0 bottom-0 h-4 w-4 cursor-nwse-resize',
  ne: 'right-0 top-0 h-4 w-4 cursor-nesw-resize',
  sw: 'left-0 bottom-0 h-4 w-4 cursor-nesw-resize',
};

function readFloatRect(): FloatRect | null {
  try {
    const v = JSON.parse(localStorage.getItem(FLOAT_KEY) ?? 'null');
    if (v && [v.right, v.bottom, v.width, v.height].every((n: unknown) => typeof n === 'number' && Number.isFinite(n))) return v;
  } catch { /* private mode */ }
  return null;
}

export interface ClaywareCopilotPanelProps {
  /** Open state is owned by the page so the corner button, ⌘L and the
   *  panel's own close all flip the same boolean. Ignored on the AI screen. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the screen is about, when the panel should speak to it rather
   *  than to Clayware at large: slides makes it the open deck's assistant; a
   *  strategy is context for the next send only — the panel's entry and
   *  its bounds do not change with the subject. The copilot is one
   *  conversation by design: switching the open Portfolio mid-conversation
   *  changes the next send's context, never resets the conversation. */
  subject?: CopilotSubject;
  /** floating: a pop-up above the corner button, moved by its title bar and
   *  sized from any edge. page: the AI screen, the whole island. */
  variant?: 'floating' | 'page';
  /** The pop-up's expand button: open the AI screen. */
  onExpand?: () => void;
  /** The AI screen's shrink button: back to the pop-up. */
  onMinimize?: () => void;
}

/**
 * The AI. One conversation (CopilotProvider) shown as a pop-up or a screen
 * of its own; on Slides the pop-up is the open deck's assistant. Its tools
 * are the catalog's panel entry, run under the caller's own JWT — RLS
 * bounds what they may see and change, and deletes are confirmed in the
 * chat, tied to no screen.
 */
export function ClaywareCopilotPanel({ open, onOpenChange, subject = null, variant = 'floating', onExpand, onMinimize }: ClaywareCopilotPanelProps) {
  const { t } = useI18n();
  const floating = variant === 'floating';
  const page = variant === 'page';
  const shown = page || open;
  const [rect, setRect] = useState<FloatRect | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [input, setInput] = useState('');
  const [files, setFiles] = useState<CopilotAttachment[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [clayHover, setClayHover] = useState(false);
  const [clayCheer, setClayCheer] = useState(false);
  const clayCheerTimer = useRef<number | null>(null);
  const baseClayMood = useClayMood();
  const clayMood = clayCheer ? 'cheer' : clayHover && baseClayMood === 'idle' ? 'wave' : baseClayMood;
  const triggerClayCheer = () => {
    setClayCheer(true);
    if (clayCheerTimer.current) window.clearTimeout(clayCheerTimer.current);
    clayCheerTimer.current = window.setTimeout(() => setClayCheer(false), 1800);
  };
  useEffect(() => () => { if (clayCheerTimer.current) window.clearTimeout(clayCheerTimer.current); }, []);
  const {
    messages,
    streaming,
    stopping,
    queuedMessage,
    pendingApproval,
    activeRunId,
    error,
    stop,
    send,
    cancel,
    clearQueued,
    stopAndSend,
    newConversation,
    retry,
    truncate,
    decideApproval,
    setChartColors,
    attach,
    library,
    sessionId,
    draftFolderId,
  } = useCopilotConversation();
  const activeSession = sessionId ? library.sessions.find((s) => s.id === sessionId) ?? null : null;
  // The Main chat is called that whatever its first question was.
  const isMainChat = Boolean(activeSession?.is_main);
  const activeSessionTitle = isMainChat ? t('Main chat') : activeSession?.title || null;
  const activeFolderId = activeSession ? activeSession.folder_id : draftFolderId;
  const activeFolder = activeFolderId ? library.folders.find((f) => f.id === activeFolderId) ?? null : null;
  // A standing approval on an approval card is the Space owner's to give.
  const canRememberApproval = useIsSpaceOwner(useActiveSpaceId()) === true;
  // A Space whose plan has no Clay: the screen says so instead of letting a message fail.
  const { plan } = useSpacePlan(useActiveSpaceId());
  const noClay = !!plan && !planHasClay(plan);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const boxRef = useRef<HTMLElement>(null);

  // Hydrate the pop-up's kept place once.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of stored prefs after mount
    setRect(readFloatRect());
    setHydrated(true);
  }, []);


  // Cmd/Ctrl+L toggles the panel; Esc closes the pop-up. The AI screen is
  // left by the rail, so it listens to neither. Cmd+L collides with Chrome's
  // address-bar focus; that's acceptable inside a SPA.
  useEffect(() => {
    if (page) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'l' || e.key === 'L')) {
        e.preventDefault();
        onOpenChange(!open);
      } else if (floating && open && e.key === 'Escape' && !e.defaultPrevented) {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange, floating, page]);

  // Auto-scroll to bottom on new content while streaming.
  useEffect(() => {
    if (!listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, streaming, shown]);

  // Auto-focus the input when the panel opens.
  useEffect(() => {
    if (shown) setTimeout(() => inputRef.current?.focus(), 60);
  }, [shown]);

  // ── Floating: move by the title bar, size from any edge ────────────────
  // Both work in the page's coordinates (the pop-up's offset parent) and
  // keep the whole pop-up inside it.
  const startFloat = (e: React.PointerEvent, edge: Edge | 'move') => {
    const box = boxRef.current;
    const parent = box?.offsetParent as HTMLElement | null;
    if (!box || !parent || e.button !== 0) return;
    e.preventDefault();
    const pw = parent.clientWidth;
    const ph = parent.clientHeight;
    const start: FloatRect = {
      right: pw - box.offsetLeft - box.offsetWidth,
      bottom: ph - box.offsetTop - box.offsetHeight,
      width: box.offsetWidth,
      height: box.offsetHeight,
    };
    const sx = e.clientX;
    const sy = e.clientY;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    let last = start;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      const next = { ...start };
      if (edge === 'move') {
        next.right = clamp(start.right - dx, 0, pw - start.width);
        next.bottom = clamp(start.bottom - dy, 0, ph - start.height);
      } else {
        if (edge.includes('w')) next.width = clamp(start.width - dx, FLOAT_MIN_W, pw - start.right);
        if (edge.includes('e')) {
          next.width = clamp(start.width + dx, FLOAT_MIN_W, start.width + start.right);
          next.right = start.right - (next.width - start.width);
        }
        if (edge.includes('n')) next.height = clamp(start.height - dy, FLOAT_MIN_H, ph - start.bottom);
        if (edge.includes('s')) {
          next.height = clamp(start.height + dy, FLOAT_MIN_H, start.height + start.bottom);
          next.bottom = start.bottom - (next.height - start.height);
        }
      }
      last = next;
      setRect(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      try { localStorage.setItem(FLOAT_KEY, JSON.stringify(last)); } catch { /* ignore */ }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startEdge = (e: React.PointerEvent<HTMLDivElement>) => startFloat(e, e.currentTarget.dataset.edge as Edge);

  const contextNow = (): CopilotContext => buildCopilotContext({
    spaceId: getActiveSpaceId(),
    today: toDateOnlyString(new Date()),
  });

  const addFiles = async (list: FileList | File[]) => {
    setFileError(null);
    const picked = Array.from(list);
    if (files.length + picked.length > MAX_FILES) { setFileError(t('Up to {n} files at a time.', { n: MAX_FILES })); return; }
    const read: CopilotAttachment[] = [];
    for (const file of picked) {
      try { read.push(await readAttachment(file)); }
      catch (e) {
        if (e instanceof AttachError) {
          setFileError(e.reason === 'type'
            ? t('{name}: this kind of file cannot be read. PDF, images, Word, Excel, PowerPoint, CSV and text can.', { name: e.fileName })
            : t('{name} is too large (PDF up to {mb} MB, images up to {img} MB).', { name: e.fileName, mb: MAX_PDF_BYTES / 1024 / 1024, img: Math.round(MAX_IMAGE_BYTES / 1024 / 1024 * 10) / 10 }));
        } else setFileError(formatError(e));
      }
    }
    if (read.length) setFiles((prev) => [...prev, ...read]);
  };

  const submit = () => {
    const text = input.trim();
    if ((!text && files.length === 0) || stopping || noClay) return;
    if (streaming && !text) return;
    setInput('');
    const attachments = streaming ? [] : files;
    if (inputRef.current) { inputRef.current.style.height = ''; inputRef.current.style.overflowY = ''; }
    if (!streaming) setFiles([]);
    setFileError(null);
    send(text, { context: contextNow(), attachments });
  };

  // The capture asks this conversation carries: while one stands,
  // the composer says the password belongs in its card (PR4).
  const credentialRequestIds = messages.flatMap((m) => (m.credentials ?? []).map((c) => c.requestId));
  // Live plan bar pinned above the composer while streaming (CUX-06).
  const livePlan: ChatPlanStep[] | null = streaming
    ? (messages[messages.length - 1]?.role === 'assistant' ? messages[messages.length - 1]?.plan ?? null : null)
    : null;

  // Editing the latest question puts it back in the composer and starts over
  // from it.
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const editLast = () => {
    const q = messages[lastUser];
    if (!q) return;
    setInput(q.content);
    setFiles((q.attachments ?? []).filter((a) => a.data));
    truncate(lastUser);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  // Render nothing until hydration finishes so the initial CSR matches the
  // SSR'd HTML.
  if (!hydrated || !shown) return null;

  const boxClass = page
    ? 'flex flex-1 flex-col overflow-hidden bg-card'
    : `absolute z-40 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl ${rect ? '' : 'bottom-4 right-4 h-[min(600px,calc(100%-2rem))] w-[400px] max-w-[calc(100%-2rem)]'}`;
  const boxStyle = page ? undefined : (rect ?? undefined);
  const isEmpty = messages.length === 0 && !error;
  // Readable measure for the conversation stream and composer.
  const column = page ? 'mx-auto w-full max-w-[720px]' : 'w-full';
  const canSend = !noClay && !stopping && (input.trim().length > 0 || files.length > 0);
  const claySize = CLAY_SIZE[page ? 'page' : 'floating'][isEmpty ? 'empty' : 'chat'];
  const starters = page ? QUICK_STARTERS : QUICK_STARTERS.slice(0, 3);

  const composerForm = (
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDragging(false); void addFiles(e.dataTransfer.files); } }}
      className={`flex flex-col ${page ? 'rounded-[22px] bg-[var(--surface-muted)] p-1.5 dark:bg-[var(--surface-rail)]' : ''} ${column}`}
    >
      {/* The page's composer says which folder the conversation is kept in;
          the Main chat is in none. */}
      {page && !isMainChat && (
        <div className="flex min-w-0 items-center px-0.5 pb-1.5">
          <CopilotFolderPicker />
        </div>
      )}
      {/* G13: Queued next message chip above the composer while a turn runs. */}
      {queuedMessage && (
        <div className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-[12px]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              {t('Queued')}
            </span>
            <span className="truncate text-foreground">{queuedMessage.text}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {streaming && !stopping && (
              <Button
                size="xs"
                type="button"
                variant="secondary"
                onClick={() => { void stopAndSend(queuedMessage.text, { context: contextNow() }); }}
                title={t('Stop the current turn and send this now (starts a fresh run)')}
              >
                {t('Stop and send')}
              </Button>
            )}
            <button
              type="button"
              onClick={clearQueued}
              aria-label={t('Clear queued message')}
              title={t('Clear queued message')}
              className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}
      <div className={`flex flex-col border transition-colors focus-within:border-[var(--accent-default)]/55 ${page ? 'rounded-[17px]' : 'rounded-[16px]'} ${
        dragging
          ? 'border-[var(--accent-default)] bg-[var(--accent-subtle)]'
          : page
            ? 'border-[var(--border-subtle)] bg-card'
            : 'border-[var(--border-default)] bg-[var(--surface-muted)]/65 focus-within:bg-[var(--surface-raised)] dark:bg-[var(--surface-rail)] dark:focus-within:bg-[var(--surface-rail)]'
      }`}>
      {files.length > 0 && (
        <div className="flex px-3.5 pt-3">
          <AttachmentChips files={files} align="start" onRemove={(i) => setFiles((prev) => prev.filter((_, k) => k !== i))} />
        </div>
      )}
      <textarea
        ref={inputRef}
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          // Grows with what is written, up to the cap.
          e.target.style.height = 'auto';
          e.target.style.height = `${Math.min(e.target.scrollHeight, 192)}px`;
          // No scrollbar until the text outgrows the cap.
          e.target.style.overflowY = e.target.scrollHeight > 192 ? 'auto' : 'hidden';
        }}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void addFiles(e.clipboardData.files); } }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        rows={1}
        disabled={noClay || stopping}
        placeholder={
          pendingApproval
            ? t('Approve on the card, or type here to decline and say what to change')
            : streaming
              ? t('Type to queue your next message…')
              : t('Ask Clay anything')
        }
        aria-label={t('Message AI')}
        className={`max-h-48 w-full resize-none overflow-hidden bg-transparent px-4 pt-3.5 pb-1.5 text-[14px] leading-[1.55] text-foreground placeholder:text-muted-foreground/60 disabled:opacity-60 ${
          page ? 'min-h-[52px]' : 'min-h-[44px]'
        }`}
        style={{ fontWeight: 400 }}
      />
      <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
        <div className="flex items-center gap-0.5">
          <input ref={fileInputRef} type="file" accept={ATTACH_ACCEPT} multiple hidden
            onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
          <Button size="icon-xs" type="button" variant="ghost" onClick={() => fileInputRef.current?.click()} disabled={streaming}
            title={t('Attach a file (PDF, image, Office, CSV, text)')} aria-label={t('Attach a file (PDF, image, Office, CSV, text)')}
            className="rounded-full text-muted-foreground hover:text-foreground">
            <Paperclip size={14} />
          </Button>
          <ClaywareFilePicker disabled={streaming || files.length >= MAX_FILES} onPick={(f) => { setFileError(null); setFiles((prev) => [...prev, f]); }} />
        </div>
        <div className="flex items-center gap-2">
          {page && !streaming && input.trim().length > 0 && (
            <span className="hidden items-center gap-1 text-[11px] text-muted-foreground/70 sm:inline-flex">
              <kbd className="kbd-key">↵</kbd>
              <span>{t('Send')}</span>
            </span>
          )}
          {streaming || stopping ? (
            <>
              {streaming && !stopping && input.trim().length > 0 && (
                <button
                  type="submit"
                  title={t('Queue message')}
                  aria-label={t('Queue message')}
                  className={`flex ${page ? 'size-8' : 'size-7'} items-center justify-center rounded-full bg-[var(--accent-default)] text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]`}
                >
                  <ArrowUp size={page ? 16 : 15} />
                </button>
              )}
              <Button
                size="xs"
                type="button"
                onClick={cancel}
                disabled={stopping}
                title={stopping ? t('Stopping…') : t('Stop')}
                aria-label={stopping ? t('Stopping…') : t('Stop')}
                variant="secondary"
                shape="tab"
                className="px-2.5"
              >
                <Square size={12} />
                <span>{stopping ? t('Stopping…') : t('Stop')}</span>
              </Button>
            </>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              title={t('Send (Enter)')}
              aria-label={t('Send')}
              className={`flex ${page ? 'size-8' : 'size-7'} items-center justify-center rounded-full transition-colors ${
                canSend
                  ? 'bg-[var(--accent-default)] text-primary-foreground hover:bg-[var(--accent-hover)]'
                  : 'bg-[var(--surface-strong)] text-muted-foreground/70 cursor-not-allowed'
              }`}
            >
              <ArrowUp size={page ? 16 : 15} />
            </button>
          )}
        </div>
      </div>
      {fileError && <span role="alert" className="truncate px-4 pb-2.5 text-[12px] text-[var(--status-danger)]" title={fileError}>{fileError}</span>}
      </div>
    </form>
  );

  return (
    <aside ref={boxRef} style={boxStyle} className={boxClass}>
      {floating && (Object.keys(EDGE_CLASS) as Edge[]).map((edge) => (
        <div key={edge} data-edge={edge} onPointerDown={startEdge} className={`absolute z-10 ${EDGE_CLASS[edge]}`} aria-hidden />
      ))}

      {/* Header: the pop-up's is its title bar; the page's shows the folder and
          conversation title once a chat is underway. */}
      <div
        onPointerDown={floating ? (e) => { if (!(e.target as HTMLElement).closest('button')) startFloat(e, 'move'); } : undefined}
        className={`flex h-12 flex-shrink-0 items-center gap-2 bg-card ${
          floating ? 'gloss-bar cursor-grab pl-3.5 pr-2 active:cursor-grabbing' : 'px-4'
        }`}
      >
        {page && <SidebarReveal />}
        {floating ? (
          <span className="text-[13px] font-semibold text-foreground">{t('Clay')}</span>
        ) : !isEmpty || isMainChat ? (
          <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
            {activeFolder && (
              <>
                <span className="inline-flex max-w-36 shrink-0 items-center gap-1 truncate text-muted-foreground">
                  <FolderIcon size={14} className="shrink-0" />
                  <span className="truncate">{activeFolder.name}</span>
                </span>
                <span aria-hidden className="text-muted-foreground/50">/</span>
              </>
            )}
            <span className="truncate font-medium text-foreground">{activeSessionTitle || t('New conversation')}</span>
          </div>
        ) : null}
        {subject?.kind === 'slides' && (
          <span className="inline-flex h-5 items-center rounded-md bg-[var(--surface-muted)] px-1.5 text-[11px] font-medium text-muted-foreground">
            {t('Slides')}
          </span>
        )}
        {/* The controls hold the right edge; the title keeps one gap to them
            even when it runs long (a spacer would add a second). */}
        <div className="ml-auto flex shrink-0 items-center gap-2">
        {subject?.kind !== 'slides' && messages.length > 0 && (
          <Button size="xs" type="button" variant="ghost" onClick={() => newConversation()} title={t('Start a new conversation')}
            aria-label={t('New conversation')} className="max-md:size-7 max-md:px-0">
            <Plus size={14} />
            {/* On a phone the title needs the room: the button keeps its + only. */}
            <span className="max-md:hidden">{t('New conversation')}</span>
          </Button>
        )}
        {floating && onExpand && (
          <Button size="icon-sm" type="button" variant="ghost" onClick={onExpand}
            title={t('Open the Agent screen')} aria-label={t('Open the Agent screen')} className="text-muted-foreground">
            <Maximize2 size={14} />
          </Button>
        )}
        {page && onMinimize && (
          <Button size="icon-sm" type="button" variant="ghost" onClick={onMinimize}
            title={t('Shrink to a pop-up')} aria-label={t('Shrink to a pop-up')} className="text-muted-foreground">
            <Minimize2 size={14} />
          </Button>
        )}
        {!page && (
          <Button size="icon-sm" type="button" variant="ghost" onClick={() => onOpenChange(false)}
            title={`${t('Hide Agent')} (⌘L)`} aria-label={t('Hide Agent')} className="text-muted-foreground">
            <X size={14} />
          </Button>
        )}
        </div>
      </div>

      {/* One AI panel across the app: on Slides it is the open deck's
          assistant (its conversation and composer), elsewhere Clayware's. */}
      {subject?.kind === 'slides' ? <SlidesAssistant /> : (
        /* One layout for the whole conversation. Clay stays on screen: empty, the
           spacers centre Clay and the composer together; once a message is sent the
           spacers fold and the conversation opens between them, so Clay glides up and
           the composer down instead of the screen switching. Sizes follow the stage
           height (container units). */
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto [container-type:size]">
          <div aria-hidden className={GLIDE} style={{ flexGrow: isEmpty ? 1 : 0 }} />

          <div className={`flex flex-none flex-col items-center ${page ? 'px-6' : 'px-3.5'} pt-2`}>
            <div
              onMouseEnter={() => setClayHover(true)}
              onMouseLeave={() => setClayHover(false)}
              className={GLIDE}
              style={{ width: claySize, height: claySize }}
            >
              <ClayAvatar size="stage" mood={clayMood} orbitable onTap={triggerClayCheer} />
            </div>
            <Reveal open={isEmpty} className="w-full">
              <div className="flex flex-col items-center pt-3 text-center">
                <h2 className={`font-semibold tracking-[-0.02em] text-foreground ${page ? 'text-[21px]' : 'text-[15px]'}`}>
                  {t('How can I help?')}
                </h2>
                <p className={`mt-1 max-w-md leading-relaxed text-muted-foreground ${page ? 'text-[13px]' : 'text-[12px]'}`}>
                  {t('Ask about your Elements, Portfolios, or schedule — or delegate work directly.')}
                </p>
              </div>
            </Reveal>
          </div>

          <div
            ref={listRef}
            className={`${GLIDE} min-h-0 overflow-y-auto text-[13.5px] leading-[1.65] ${page ? 'px-8' : 'px-3.5'}`}
            style={{ flexGrow: isEmpty ? 0 : 1, flexBasis: 0 }}
          >
            {!isEmpty && (
              <div role="log" aria-label={t('Conversation')} className={`space-y-6 pb-6 pt-4 ${column}`}>
                {messages.map((m, i) => (
                  <CopilotMessageView key={i} message={m} streaming={streaming && i === messages.length - 1 && !m.done}
                    onRetry={!streaming && m.role === 'assistant' && i === messages.length - 1 ? () => retry({ context: contextNow() }) : undefined}
                    onEdit={!streaming && i === lastUser ? editLast : undefined}
                    canRememberApproval={canRememberApproval}
                    spaceId={getActiveSpaceId()}
                    runId={i === messages.length - 1 ? activeRunId : null}
                    onContinueConnection={!streaming && m.role === 'assistant' ? (c) => send(t('Please continue "{work}" (connected {names}).', { work: c.waitingFor, names: c.names.join(', ') }), { context: contextNow() }) : undefined}
                    onContinueCredential={!streaming && m.role === 'assistant' ? (c) => send(t('Please continue "{work}" (entered credentials for {label}).', { work: c.waitingFor || t('the pending work'), label: c.label }), { context: contextNow() }) : undefined}
                    onQuestionAnswered={sessionId ? () => { void attach(sessionId); } : undefined}
                    onSavePlanAsElements={!streaming && m.role === 'assistant' ? (steps) => send(t('Please save these plan steps as Elements: {steps}', { steps: steps.map((s) => s.title).join(', ') }), { context: contextNow() }) : undefined}
                    onPickChoice={!streaming && !noClay && m.role === 'assistant' && i === messages.length - 1 ? (label) => send(label, { context: contextNow() }) : undefined}
                    onChartColors={m.role === 'assistant' ? (chartIndex, colors) => setChartColors(i, chartIndex, colors) : undefined}
                    onDecideApproval={!streaming && m.role === 'assistant' ? (a, approve, opts) => void decideApproval(a, approve, opts) : undefined} />
                ))}
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[var(--status-danger)]/25 bg-[var(--status-danger-subtle)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger)]">
                    <AlertCircle size={14} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1">{error}</span>
                  </div>
                )}
                {stop && !streaming && (
                  <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[var(--status-danger)]/25 bg-[var(--status-danger-subtle)] px-3.5 py-2.5 text-[13px] leading-5">
                    <AlertCircle size={14} aria-hidden="true" className="mt-[3px] shrink-0 text-[var(--status-danger)]" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-[var(--status-danger)]">{t(stop.title)}</p>
                      <p className="break-words text-foreground/85">{t(stop.body)}</p>
                    </div>
                    <Button type="button" variant="secondary" size="xs" className="shrink-0" onClick={() => retry({ context: contextNow() })}>
                      <RotateCcw size={12} aria-hidden="true" />{t('Try again')}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className={`flex-none pt-3 ${page ? 'bg-gradient-to-t from-card via-card to-transparent px-8 pb-5' : 'px-3.5 pb-3.5'}`}>
            <div className={column}>
              {livePlan && livePlan.length > 0 && <ChatPlan steps={livePlan} pinned />}
              <CredentialChatHint requestIds={credentialRequestIds} />
            </div>
            {noClay && (
              <div role="status" className={`mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-foreground/[0.04] px-4 py-3 ${column}`}>
                <p className="text-[13px] text-foreground">{t('Clay is available from the Team plan. This Space is on Free.')}</p>
                <Button type="button" variant="secondary" size="sm" onClick={openPlanSettings}>{t('See plans')}</Button>
              </div>
            )}
            {composerForm}
            {!noClay && (
              <Reveal open={isEmpty}>
                <div className="flex flex-wrap items-center justify-center gap-1.5 pt-3">
                  {starters.map(({ icon: StarterIcon, label, prompt }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => send(t(prompt), { context: contextNow() })}
                      title={t(prompt)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-well)] px-3 text-[13px] font-normal text-foreground/85 transition-colors hover:border-[var(--border-default)] hover:bg-[var(--surface-muted)] hover:text-foreground"
                    >
                      <StarterIcon size={14} className="shrink-0 text-muted-foreground" />
                      <span>{t(label)}</span>
                    </button>
                  ))}
                </div>
              </Reveal>
            )}
          </div>

          <div aria-hidden className={GLIDE} style={{ flexGrow: isEmpty ? 1 : 0 }} />
        </div>
      )}
    </aside>
  );
}

/** Folds its content away (height and opacity) instead of removing it at once. */
function Reveal({ open, className = '', children }: { open: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] ${GLIDE_EASE} ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'} ${className}`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
