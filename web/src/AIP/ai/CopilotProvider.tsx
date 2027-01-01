'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clayWorkOf } from './clayWork';
import { copilotTitleOf, toKeptMessages, useClaywareCopilot, type CopilotMessage } from './useClaywareCopilot';
import { shouldOpenMainOnArrival, type CopilotArrivalTransition } from './copilotArrival';
import { useAiConversations, workOfChat, type ChatWork } from '@/hooks/useAiConversations';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { notifySuccess } from '@/Function/shared/toastStore';
import { openInApp } from '@/Function/shared/appNavigation';
import { translate } from '@/Function/i18n/I18nProvider';
import { setSessionAi, setSessionAis, useAiDefinitions } from './aiCreatorData';
import { DEFAULT_AI_NAME, agentsOfChat, aiIdForSession, mainAi } from './aiCreatorModel';

// One conversation with the AI across the app: the pop-up and the AI screen
// are two windows onto it, so expanding the pop-up carries the talk along.
// A person has as many conversations as they start, each with one Agent or
// several, and each kept as a session: a first send makes its row, the engine writes its messages as
// its turns run, and this provider only gives it a title, which is what
// a search of earlier conversations shows.
type Conversation = ReturnType<typeof useClaywareCopilot> & {
  library: ReturnType<typeof useAiConversations>;
  /** The kept session on screen; null for one not yet answered. */
  sessionId: string | null;
  /** The Agents picked for a conversation not yet kept, the one who leads
   *  first; its first send writes them onto the row it makes, before the
   *  engine runs. Empty when nobody was picked. */
  draftAis: readonly string[];
  /** The Portfolio or Object the chat on screen is about. */
  work: ChatWork | null;
  /** Picks it. The Main chat is about everything, so a pick there starts a
   *  new chat with the same Agents. */
  pickWork: (work: ChatWork | null) => void;
  openSession: (id: string) => Promise<void>;
  /** The person's Main chat in this Space, when one has been made. */
  mainId: string | null;
  /** Opens the Main chat, making it on its first open. */
  openMain: () => Promise<void>;
  /** Open this kept conversation on the next arrival at an AI surface. */
  openOnArrival: (id: string) => void;
  /** Starts a new conversation with these Agents. Off the AI screen it
   *  waits for the arrival, so the Main chat never overwrites the pick. */
  newAiChat: (aiIds: readonly string[], work?: ChatWork | null) => void;
  /**
   * An arrival at an AI surface (page.tsx reports the visibility
   * transition): opens the Main chat, unless the arrival decision
   * exempts it — a carry between the two windows, a live turn
   * streaming, or the Main chat already shown.
   */
  arriveAtAi: (transition: CopilotArrivalTransition) => void;
};

const NOBODY: readonly string[] = [];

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
  const noteSessionAiRef = useRef<((id: string, definitionId: string, team?: readonly string[]) => void) | null>(null);
  const [draftAis, setDraftAisState] = useState<readonly string[]>(NOBODY);
  const draftAisRef = useRef<readonly string[]>(NOBODY);
  const [draftWork, setDraftWorkState] = useState<ChatWork | null>(null);
  const draftWorkRef = useRef<ChatWork | null>(null);
  const setDraftWork = useCallback((work: ChatWork | null) => {
    draftWorkRef.current = work;
    setDraftWorkState(work);
  }, []);
  const setSessionWorkRef = useRef<((id: string, work: ChatWork | null) => Promise<void>) | null>(null);
  const setDraftAis = useCallback((ids: readonly string[]) => {
    draftAisRef.current = ids;
    setDraftAisState(ids);
  }, []);
  const adoptSession = useCallback((id: string | null) => {
    sessionIdRef.current = id;
    setSessionId(id);
  }, []);
  const conversation = useClaywareCopilot({
    getSessionId: () => sessionIdRef.current,
    // A first send makes the kept conversation's row through the
    // library's insert and adopts it; the engine writes its messages
    // from there.
    ensureSession: async () => {
      const existing = sessionIdRef.current;
      if (existing) return existing;
      const save = saveSessionRef.current;
      if (!save) return null;
      const id = await save(null, { title: '', messages: [] });
      // The AI picked on the empty screen goes onto the row before
      // the first turn runs, so the turn is that AI's from the start —
      // and onto the list too, whose insert read the row back without
      // the AI column: unnoted, the new conversation stands under
      // The Agent while the picked AI is the one answering.
      const picked = draftAisRef.current;
      if (id && picked.length) {
        await setSessionAis(id, picked)
          .then(() => noteSessionAiRef.current?.(id, picked[0], picked))
          .catch(() => undefined);
      }
      if (id && draftWorkRef.current) await setSessionWorkRef.current?.(id, draftWorkRef.current);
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
    // save never re-titles the conversation.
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
  const { saveSession, loadMessages, fileSession, noteSessionAi, setSessionWork } = library;
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => { loadMessagesRef.current = loadMessages; }, [loadMessages]);
  useEffect(() => { saveSessionRef.current = saveSession; }, [saveSession]);
  useEffect(() => { noteSessionAiRef.current = noteSessionAi; }, [noteSessionAi]);
  useEffect(() => { setSessionWorkRef.current = setSessionWork; }, [setSessionWork]);
  useEffect(() => () => detach(), [detach]);

  const newConversation = useCallback(() => {
    detach();
    reset();
    setDraftAis(NOBODY);
    setDraftWork(null);
    adoptSession(null);
  }, [detach, reset, setDraftAis, setDraftWork, adoptSession]);

  const openSession = useCallback(async (id: string) => {
    detach();
    const kept = await loadMessages(id);
    if (!kept) return;
    load(kept as CopilotMessage[]);
    setDraftAis(NOBODY);
    adoptSession(id);
    void attach(id);
  }, [detach, loadMessages, load, attach, setDraftAis, adoptSession]);

  // The Main chat: one per person and Space, fixed at the top of the list.
  const mainId = library.sessions.find((s) => s.is_main)?.id ?? null;
  const { ensureMain } = library;
  const { ais } = useAiDefinitions();
  const openMain = useCallback(async () => {
    const id = await ensureMain();
    if (!id) return;
    // The Main chat is the Agent's: one handed to another AI comes back.
    const agent = mainAi(ais);
    const held = library.sessions.find((s) => s.id === id)?.current_ai_definition_id;
    if (agent && held && aiIdForSession(held, ais) !== agent.id) {
      await setSessionAi(id, agent.id).then(() => noteSessionAi(id, agent.id)).catch(() => undefined);
    }
    await openSession(id);
  }, [ensureMain, openSession, ais, library.sessions, noteSessionAi]);
  // Whether an AI surface is showing (from the arrivals), and the latest
  // openMain for the Space change below.
  const aiVisibleRef = useRef(false);
  const openMainRef = useRef(openMain);
  useEffect(() => { openMainRef.current = openMain; }, [openMain]);

  // A conversation another screen asked to open (the Inbox's "Open in
  // Agent"): the next arrival opens it instead of starting afresh.
  const pendingOpen = useRef<string | null>(null);
  const pendingNew = useRef<{ aiIds: readonly string[]; work: ChatWork | null } | null>(null);
  const startChat = useCallback((aiIds: readonly string[], about: ChatWork | null) => {
    newConversation();
    setDraftAis(aiIds);
    setDraftWork(about);
  }, [newConversation, setDraftAis, setDraftWork]);
  const newAiChat = useCallback((aiIds: readonly string[], about: ChatWork | null = null) => {
    if (aiVisibleRef.current) startChat(aiIds, about);
    else pendingNew.current = { aiIds, work: about };
  }, [startChat]);
  const shownSession = sessionId ? library.sessions.find((s) => s.id === sessionId) : undefined;
  const work = sessionId ? (shownSession ? workOfChat(shownSession) : draftWork) : draftWork;
  const pickWork = useCallback((next: ChatWork | null) => {
    if (!sessionId) setDraftWork(next);
    else if (!shownSession?.is_main) void setSessionWork(sessionId, next);
    else if (next) startChat(agentsOfChat(shownSession, ais).map((a) => a.id), next);
  }, [sessionId, shownSession, ais, setDraftWork, setSessionWork, startChat]);
  const openOnArrival = useCallback((id: string) => { pendingOpen.current = id; }, []);

  // Coming to the AI chat lands on the Main chat (copilotArrival.ts);
  // the other chats wait in the sidebar list. Leaving one is
  // display-only: its row, its run and any pending approvals persist
  // server-side, untouched.
  const arriveAtAi = useCallback((transition: CopilotArrivalTransition) => {
    aiVisibleRef.current = transition.visible;
    const askedAis = pendingNew.current;
    if (askedAis && transition.visible && !transition.wasVisible) {
      pendingNew.current = null;
      startChat(askedAis.aiIds, askedAis.work);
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
  }, [sessionId, mainId, streaming, openMain, openSession, startChat]);


  // Another Space has its own conversations: with an AI surface showing,
  // its Main chat (also when the Space resolves just after opening the app).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the Space is an outside store; its change starts afresh
    newConversation();
    if (spaceId && aiVisibleRef.current) void openMainRef.current();
  }, [spaceId, newConversation]);

  // Title the conversation when an answer finishes, while it is still
  // untitled. The messages themselves are the engine's record now.
  const wasStreaming = useRef(false);
  useEffect(() => {
    const finished = wasStreaming.current && !streaming;
    wasStreaming.current = streaming;
    if (!finished || messages.length === 0 || !sessionId) return;
    const title = copilotTitleOf(messages);
    void fileSession(sessionId, { title });
    // CUX-15: when a turn finishes while the Agent screen and pop-up are both
    // closed, surface a quiet toast with an action to open that conversation.
    const last = messages[messages.length - 1];
    if (!aiVisibleRef.current && last?.role === 'assistant' && !last.stopped) {
      const who = ais.find((a) => a.id === aiIdForSession(library.sessions.find((s) => s.id === sessionId)?.current_ai_definition_id, ais));
      notifySuccess(translate('{name} replied', { name: who?.name ?? DEFAULT_AI_NAME }), title || null, {
        action: {
          label: translate('Open'),
          run: () => {
            openOnArrival(sessionId);
            openInApp('ai');
          },
        },
      });
    }
  }, [streaming, messages, sessionId, fileSession, library.sessions, openOnArrival, ais]);

  return (
    <CopilotContext.Provider value={{ ...conversation, library, sessionId, draftAis, work, pickWork, openSession, mainId, openMain, openOnArrival, newAiChat, arriveAtAi }}>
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

/** Whether the Agent is at work and on how many things at once, for its mark;
 *  at rest outside a CopilotProvider. */
export function useClayWork(): { working: boolean; cells: number } {
  const conversation = useContext(CopilotContext);
  const messages = conversation?.messages;
  const streaming = conversation?.streaming ?? false;
  return useMemo(() => clayWorkOf(messages ?? [], streaming), [messages, streaming]);
}
