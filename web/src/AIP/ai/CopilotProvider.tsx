'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clayWorkOf } from './clayWork';
import { copilotTitleOf, toKeptMessages, useClaywareCopilot, type CopilotMessage } from './useClaywareCopilot';
import { forkKeptMessages } from './copilotQueue';
import { shouldOpenMainOnArrival, type CopilotArrivalTransition } from './copilotArrival';
import { useAiConversations } from '@/hooks/useAiConversations';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { notifySuccess } from '@/Function/shared/toastStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { translate } from '@/Function/i18n/I18nProvider';
import { setSessionAi } from './aiCreatorData';

// One conversation with the AI across the app: the pop-up and the AI screen
// are two windows onto it, so expanding the pop-up carries the talk along.
// Each conversation is kept as a session in the person's folders for the
// Space (the AI screen's sidebar lists them): a first send makes its row,
// the engine (Clay) writes its messages as its turns run, and this
// provider only files it — a title once it has one, and the folder it was
// started in.
type Conversation = ReturnType<typeof useClaywareCopilot> & {
  library: ReturnType<typeof useAiConversations>;
  /** The kept session on screen; null for one not yet answered. */
  sessionId: string | null;
  /** Folder a fresh unsaved conversation will be filed into; null for Recent. */
  draftFolderId: string | null;
  setDraftFolderId: (folderId: string | null) => void;
  /** The AI picked for a conversation not yet kept; its first send
   *  writes the pick onto the row it makes, before the engine runs. */
  draftAiId: string | null;
  setDraftAiId: (id: string | null) => void;
  openSession: (id: string) => Promise<void>;
  /** The person's Main chat in this Space, when one has been made. */
  mainId: string | null;
  /** Opens the Main chat, making it on its first open. */
  openMain: () => Promise<void>;
  /** Open this kept conversation on the next arrival at an AI surface. */
  openOnArrival: (id: string) => void;
  /** Enter an AI's chat: its kept conversation when given, else a
   *  fresh one already picked as that AI. Off the AI screen it waits
   *  for the arrival, so the Main chat never overwrites the pick. */
  openAiChat: (aiId: string, sessionId: string | null) => void;
  /** A fresh conversation, kept in this folder once answered (none: loose). */
  newConversation: (folderId?: string | null) => void;
  /** CUX-09: Fork the current conversation up through message index `upToIndex`. */
  forkFrom: (upToIndex: number) => Promise<void>;
  /**
   * An arrival at an AI surface (page.tsx reports the visibility
   * transition): opens the Main chat, unless the arrival decision
   * exempts it — a carry between the two windows, a live turn
   * streaming, or the Main chat already shown.
   */
  arriveAtAi: (transition: CopilotArrivalTransition) => void;
};

const CopilotContext = createContext<Conversation | null>(null);

export function CopilotProvider({ children }: { children: ReactNode }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  // The hook reads the session through refs: it is created before the
  // library exists, and its callbacks must see the current session, not
  // the one from the render that created them.
  const sessionIdRef = useRef<string | null>(null);
  const loadRef = useRef<((kept: CopilotMessage[]) => void) | null>(null);
  const loadMessagesRef = useRef<((id: string) => Promise<unknown[] | null>) | null>(null);
  const saveSessionRef = useRef<((id: string | null, patch: { title?: string; folder_id?: string | null; messages: unknown[] }) => Promise<string | null>) | null>(null);
  const noteSessionAiRef = useRef<((id: string, definitionId: string) => void) | null>(null);
  const folderForNew = useRef<string | null>(null);
  const [draftFolderId, setDraftFolderIdState] = useState<string | null>(null);
  const [draftAiId, setDraftAiIdState] = useState<string | null>(null);
  const draftAiRef = useRef<string | null>(null);
  const setDraftAiId = useCallback((id: string | null) => {
    draftAiRef.current = id;
    setDraftAiIdState(id);
  }, []);
  const setDraftFolderId = useCallback((folderId: string | null) => {
    folderForNew.current = folderId;
    setDraftFolderIdState(folderId);
  }, []);
  const adoptSession = useCallback((id: string | null) => {
    sessionIdRef.current = id;
    setSessionId(id);
  }, []);
  const conversation = useClaywareCopilot({
    getSessionId: () => sessionIdRef.current,
    // A first send makes the kept conversation's row through the
    // library's insert — in the folder the conversation was started
    // in — and adopts it; the engine writes its messages from there.
    ensureSession: async () => {
      const existing = sessionIdRef.current;
      if (existing) return existing;
      const save = saveSessionRef.current;
      if (!save) return null;
      const id = await save(null, { title: '', folder_id: folderForNew.current, messages: [] });
      // The AI picked on the empty screen goes onto the row before
      // the first turn runs, so the turn is that AI's from the start —
      // and onto the list too, whose insert read the row back without
      // the AI column: unnoted, the new conversation stands under
      // Clay while the picked AI is the one answering.
      const pickedAi = draftAiRef.current;
      if (id && pickedAi) {
        await setSessionAi(id, pickedAi)
          .then(() => noteSessionAiRef.current?.(id, pickedAi))
          .catch(() => undefined);
      }
      if (id) adoptSession(id);
      return id;
    },
    onSessionId: adoptSession,
    reloadSession: async () => {
      const id = sessionIdRef.current;
      if (!id || !loadMessagesRef.current || !loadRef.current) return false;
      const kept = await loadMessagesRef.current(id);
      if (!kept) return false;
      loadRef.current(kept as CopilotMessage[]);
      return true;
    },
    // A cut-back (an edited question, a retry) is the person's own
    // write of the kept conversation: what remains of it, in its kept
    // shape, re-filed under its title. The turns themselves are the
    // engine's to write.
    onTruncate: async (kept) => {
      const id = sessionIdRef.current;
      const save = saveSessionRef.current;
      if (!id || !save) return;
      await save(id, { title: copilotTitleOf(kept), messages: toKeptMessages(kept) });
    },
    // An annotation patch (a person's chart colors on one answer):
    // the messages only, in kept shape — no title is passed, so the
    // save never re-titles or re-files the conversation.
    onPatchMessages: async (messages) => {
      const id = sessionIdRef.current;
      const save = saveSessionRef.current;
      if (!id || !save) return;
      await save(id, { messages: toKeptMessages(messages) });
    },
  });
  const spaceId = useActiveSpaceId();
  const library = useAiConversations(spaceId);
  const { messages, streaming, reset, load, attach, detach } = conversation;
  const { saveSession, loadMessages, fileSession, noteSessionAi } = library;
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => { loadMessagesRef.current = loadMessages; }, [loadMessages]);
  useEffect(() => { saveSessionRef.current = saveSession; }, [saveSession]);
  useEffect(() => { noteSessionAiRef.current = noteSessionAi; }, [noteSessionAi]);
  useEffect(() => () => detach(), [detach]);

  const newConversation = useCallback((folderId: string | null = null) => {
    detach();
    reset();
    setDraftFolderId(folderId);
    setDraftAiId(null);
    adoptSession(null);
  }, [detach, reset, setDraftFolderId, setDraftAiId, adoptSession]);

  const openSession = useCallback(async (id: string) => {
    detach();
    const kept = await loadMessages(id);
    if (!kept) return;
    load(kept as CopilotMessage[]);
    // A kept conversation is already filed; its saves never move it.
    setDraftFolderId(null);
    setDraftAiId(null);
    adoptSession(id);
    void attach(id);
  }, [detach, loadMessages, load, attach, setDraftFolderId, setDraftAiId, adoptSession]);

  // The Main chat: one per person and Space, fixed at the top of the list.
  const mainId = library.sessions.find((s) => s.is_main)?.id ?? null;
  const { ensureMain } = library;
  const openMain = useCallback(async () => {
    const id = await ensureMain();
    if (id) await openSession(id);
  }, [ensureMain, openSession]);
  // Whether an AI surface is showing (from the arrivals), and the latest
  // openMain for the Space change below.
  const aiVisibleRef = useRef(false);
  const openMainRef = useRef(openMain);
  useEffect(() => { openMainRef.current = openMain; }, [openMain]);

  // A conversation another screen asked to open (the Inbox's "Open in
  // Agent"): the next arrival opens it instead of starting afresh.
  const pendingOpen = useRef<string | null>(null);
  const pendingAi = useRef<{ aiId: string; sessionId: string | null } | null>(null);
  const enterAi = useCallback(({ aiId, sessionId: kept }: { aiId: string; sessionId: string | null }) => {
    if (kept) { void openSession(kept); return; }
    newConversation();
    setDraftAiId(aiId);
  }, [openSession, newConversation, setDraftAiId]);
  const openAiChat = useCallback((aiId: string, kept: string | null) => {
    if (aiVisibleRef.current) enterAi({ aiId, sessionId: kept });
    else pendingAi.current = { aiId, sessionId: kept };
  }, [enterAi]);
  const openOnArrival = useCallback((id: string) => { pendingOpen.current = id; }, []);

  // Coming to the AI chat lands on the Main chat (copilotArrival.ts);
  // the other conversations wait in the sidebar list. Leaving one is
  // display-only: its row, its run and any pending approvals persist
  // server-side, untouched.
  const arriveAtAi = useCallback((transition: CopilotArrivalTransition) => {
    aiVisibleRef.current = transition.visible;
    const askedAi = pendingAi.current;
    if (askedAi && transition.visible && !transition.wasVisible) {
      pendingAi.current = null;
      enterAi(askedAi);
      return;
    }
    const asked = pendingOpen.current;
    if (asked && transition.visible && !transition.wasVisible) {
      pendingOpen.current = null;
      void openSession(asked);
      return;
    }
    const onMain = mainId !== null && sessionId === mainId;
    if (!shouldOpenMainOnArrival({ ...transition, streaming, onMain })) return;
    void openMain();
  }, [sessionId, mainId, streaming, openMain, openSession, enterAi]);


  // Another Space has its own conversations: with an AI surface showing,
  // its Main chat (also when the Space resolves just after opening the app).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the Space is an outside store; its change starts afresh
    newConversation();
    if (spaceId && aiVisibleRef.current) void openMainRef.current();
  }, [spaceId, newConversation]);

  // File the conversation each time an answer finishes: its title
  // (only while it is still untitled) and the folder it was started
  // in, once. The messages themselves are the engine's record now.
  const wasStreaming = useRef(false);
  useEffect(() => {
    const finished = wasStreaming.current && !streaming;
    wasStreaming.current = streaming;
    if (!finished || messages.length === 0 || !sessionId) return;
    const folderId = folderForNew.current;
    setDraftFolderId(null);
    const title = copilotTitleOf(messages);
    void fileSession(sessionId, { title, folder_id: folderId });
    // CUX-15: when a turn finishes while the Agent screen and pop-up are both
    // closed, surface a quiet toast with an action to open that conversation.
    const last = messages[messages.length - 1];
    if (!aiVisibleRef.current && last?.role === 'assistant' && !last.stopped) {
      const sessionObj = library.sessions.find((s) => s.id === sessionId);
      const label = sessionObj?.is_main ? translate('Main chat') : (sessionObj?.title || title || null);
      notifySuccess(translate('Clay replied'), label, {
        action: {
          label: translate('Open'),
          run: () => {
            openOnArrival(sessionId);
            openInApp('ai');
          },
        },
      });
    }
  }, [streaming, messages, sessionId, fileSession, setDraftFolderId, library.sessions, openOnArrival]);

  const forkFrom = useCallback(async (upToIndex: number) => {
    const forked = forkKeptMessages(messages, upToIndex);
    if (!forked.length) return;
    const title = copilotTitleOf(forked);
    const id = await saveSession(null, { title, folder_id: folderForNew.current, messages: toKeptMessages(forked) });
    if (!id) return;
    detach();
    adoptSession(id);
    load(forked);
    notifySuccess(translate('Forked conversation'), null);
  }, [messages, saveSession, detach, adoptSession, load]);

  return (
    <CopilotContext.Provider value={{ ...conversation, library, sessionId, draftFolderId, setDraftFolderId, draftAiId, setDraftAiId, openSession, mainId, openMain, openOnArrival, openAiChat, newConversation, forkFrom, arriveAtAi }}>
      {children}
    </CopilotContext.Provider>
  );
}

/** Have the next arrival at the Agent screen open this kept conversation;
 *  null outside a CopilotProvider (the Inbox offers no link then). */
export function useOpenCopilotSession(): ((id: string) => void) | null {
  return useContext(CopilotContext)?.openOnArrival ?? null;
}

export function useCopilotConversation(): Conversation {
  const conversation = useContext(CopilotContext);
  if (!conversation) throw new Error('useCopilotConversation needs a CopilotProvider');
  return conversation;
}

/** Whether Clay is at work and on how many things at once, for its mark;
 *  at rest outside a CopilotProvider. */
export function useClayWork(): { working: boolean; cells: number } {
  const conversation = useContext(CopilotContext);
  const messages = conversation?.messages;
  const streaming = conversation?.streaming ?? false;
  return useMemo(() => clayWorkOf(messages ?? [], streaming), [messages, streaming]);
}
