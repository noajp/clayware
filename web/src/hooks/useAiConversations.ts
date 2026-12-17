'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { AgentRunStatus } from '@/types/database';

// The AI's kept conversations, the signed-in person's own, in one Space:
// folders, and the conversations in them or loose. Messages are read only
// when a conversation is opened; the list carries titles.

export interface AiFolder { id: string; name: string; created_at: string }
/** `is_main`: the person's Main chat in this Space, fixed at the top of the
 *  list and never filed, renamed or deleted. */
export interface AiSessionSummary { id: string; folder_id: string | null; title: string; updated_at: string; is_main?: boolean; current_ai_definition_id?: string | null }

export type AiSessionIndicator = 'working' | 'waiting' | null;

/** Pure. Derives a sidebar row indicator from a session's open copilot run
 *  status and whether it has an open question ticket (CUX-15). An idle chat
 *  run rests in `awaiting_input` with no open ticket and returns null. */
export function sessionIndicatorOf(
  runStatus: string | null | undefined,
  hasOpenQuestion = false,
): AiSessionIndicator {
  if (runStatus === 'queued' || runStatus === 'running') return 'working';
  if (runStatus === 'awaiting_approval' || runStatus === 'awaiting_runs') return 'waiting';
  if (runStatus === 'awaiting_input' && hasOpenQuestion) return 'waiting';
  return null;
}

const SESSION_COLUMNS = 'id,folder_id,title,updated_at,is_main,current_ai_definition_id';
// Before the AI column lands (20270404090000) the list still loads;
// every conversation then stands under no AI of its own yet.
const SESSION_COLUMNS_BEFORE_AI = 'id,folder_id,title,updated_at,is_main';
// Before the is_main column reaches the database (20270214090000) the list
// still loads, with no Main chat yet.
const SESSION_COLUMNS_BEFORE_MAIN = 'id,folder_id,title,updated_at';
const missingColumn = (e: { code?: string } | null) => e?.code === '42703' || e?.code === 'PGRST204';
/** Pure. The list with one conversation's AI noted, as written.
 *  Writes read their row back without the AI column (above), so a
 *  pick that is only sent to the database leaves the list believing
 *  the conversation has none — and no pick stands under Clay. */
export function withSessionAi(
  sessions: readonly AiSessionSummary[], id: string, definitionId: string,
): AiSessionSummary[] {
  return sessions.map((s) => (s.id === id ? { ...s, current_ai_definition_id: definitionId } : s));
}

// A write reads its row back without is_main (it also works before the
// column exists): the Main chat stays marked from the row already listed.
const keepMain = (prev: AiSessionSummary[], row: AiSessionSummary): AiSessionSummary => {
  const before = prev.find((s) => s.id === row.id);
  return { ...row, is_main: before?.is_main ?? false, current_ai_definition_id: row.current_ai_definition_id ?? before?.current_ai_definition_id ?? null };
};

export function useAiConversations(spaceId: string | null) {
  const [folders, setFolders] = useState<AiFolder[]>([]);
  const [sessions, setSessions] = useState<AiSessionSummary[]>([]);
  const [sessionStatus, setSessionStatus] = useState<Record<string, 'working' | 'waiting'>>({});
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!spaceId) { setFolders([]); setSessions([]); setSessionStatus({}); return; }
    const listSessions = (columns: string) => supabase.from('ai_sessions').select(columns)
      .eq('activity_space_id', spaceId).order('updated_at', { ascending: false });
    const [f, first] = await Promise.all([
      supabase.from('ai_folders').select('id,name,created_at').eq('activity_space_id', spaceId).order('created_at'),
      listSessions(SESSION_COLUMNS),
    ]);
    const second = missingColumn(first.error) ? await listSessions(SESSION_COLUMNS_BEFORE_AI) : first;
    const s = missingColumn(second.error) ? await listSessions(SESSION_COLUMNS_BEFORE_MAIN) : second;
    if (f.error || s.error) { setError((f.error ?? s.error)!.message); return; }
    setError(null);
    setFolders(f.data ?? []);
    const nextSessions = (s.data ?? []) as unknown as AiSessionSummary[];
    setSessions(nextSessions);
    // CUX-15: read open copilot runs + open question tickets for these sessions
    // so the sidebar can show working / waiting indicators.
    const ids = nextSessions.map((x) => x.id);
    if (!ids.length) { setSessionStatus({}); return; }
    try {
      const { data: openRuns } = await supabase
        .from('agent_runs')
        .select('id, ai_session_id, status')
        .in('ai_session_id', ids)
        .in('status', ['queued', 'running', 'awaiting_approval', 'awaiting_runs', 'awaiting_input'] as unknown as AgentRunStatus[]);
      const rows = (openRuns ?? []) as { id: string; ai_session_id: string | null; status: string }[];
      const awaitingInputIds = rows.filter((r) => r.status === 'awaiting_input').map((r) => r.id);
      const openQRunIds = new Set<string>();
      if (awaitingInputIds.length) {
        const { data: qRows } = await supabase
          .from('question_tickets')
          .select('run_id')
          .in('run_id', awaitingInputIds)
          .eq('status', 'open')
          .gt('expires_at', new Date().toISOString());
        for (const q of (qRows ?? []) as { run_id: string }[]) openQRunIds.add(q.run_id);
      }
      const nextMap: Record<string, 'working' | 'waiting'> = {};
      for (const r of rows) {
        if (!r.ai_session_id) continue;
        const ind = sessionIndicatorOf(r.status, openQRunIds.has(r.id));
        if (!ind) continue;
        if (ind === 'waiting' || !nextMap[r.ai_session_id]) nextMap[r.ai_session_id] = ind;
      }
      setSessionStatus(nextMap);
    } catch {
      // Best-effort sidebar indicators
    }
  }, [spaceId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the server when the Space changes
  useEffect(() => { void refetch(); }, [refetch]);

  const createFolder = useCallback(async (name: string): Promise<string | null> => {
    if (!spaceId) return null;
    const { data, error: e } = await supabase.from('ai_folders').insert({ activity_space_id: spaceId, name }).select('id,name,created_at').single();
    if (e || !data) { setError(e?.message ?? 'Could not create the folder.'); return null; }
    setFolders((prev) => [...prev, data]);
    return data.id;
  }, [spaceId]);

  const renameFolder = useCallback(async (id: string, name: string) => {
    setFolders((prev) => prev.map((f) => (f.id === id ? { ...f, name } : f)));
    const { error: e } = await supabase.from('ai_folders').update({ name }).eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  /** Deletes the folder and the conversations in it. */
  const deleteFolder = useCallback(async (id: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== id));
    setSessions((prev) => prev.filter((s) => s.folder_id !== id));
    const { error: e } = await supabase.from('ai_folders').delete().eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  const loadMessages = useCallback(async (id: string): Promise<unknown[] | null> => {
    const { data, error: e } = await supabase.from('ai_sessions').select('messages').eq('id', id).single();
    if (e || !data) { setError(e?.message ?? 'Could not open the conversation.'); return null; }
    return Array.isArray(data.messages) ? data.messages : [];
  }, []);

  /** Writes a conversation; without an id it starts one and returns its id. */
  const saveSession = useCallback(async (
    id: string | null, patch: { title?: string; folder_id?: string | null; messages: unknown[] },
  ): Promise<string | null> => {
    if (!spaceId) return null;
    const updated_at = new Date().toISOString();
    if (id) {
      // A session the function created for its anchor starts untitled and
      // loose: the first save fills its title in (only while it is still
      // empty — a rename is never overwritten) and files it in the folder
      // the conversation was started in, when one was chosen.
      const { data: cur } = await supabase.from('ai_sessions').select('title').eq('id', id).maybeSingle();
      const fillTitle = cur && !cur.title && patch.title ? patch.title : null;
      const { data: row, error: e } = await supabase.from('ai_sessions').update({
        messages: patch.messages, updated_at,
        ...(fillTitle ? { title: fillTitle } : {}),
        ...(patch.folder_id != null ? { folder_id: patch.folder_id } : {}),
      }).eq('id', id).select(SESSION_COLUMNS_BEFORE_MAIN).maybeSingle();
      if (e) { setError(e.message); return id; }
      // The row may be new to this list (the function created it for the
      // turn's anchor), so it goes in whether or not it was listed.
      if (row) {
        setSessions((prev) => [keepMain(prev, row as AiSessionSummary), ...prev.filter((s) => s.id !== id)]
          .sort((x, y) => y.updated_at.localeCompare(x.updated_at)));
      }
      return id;
    }
    const { data, error: e } = await supabase.from('ai_sessions')
      .insert({ activity_space_id: spaceId, title: patch.title ?? '', folder_id: patch.folder_id ?? null, messages: patch.messages })
      .select(SESSION_COLUMNS_BEFORE_MAIN).single();
    if (e || !data) { setError(e?.message ?? 'Could not keep the conversation.'); return null; }
    setSessions((prev) => [data as unknown as AiSessionSummary, ...prev]);
    return data.id;
  }, [spaceId]);

  /** Files a conversation — its title and folder, never its messages:
   *  the engine writes those now. The title fills only while the
   *  conversation is still untitled (a rename is never overwritten),
   *  and a folder is set only when one is given, so a conversation
   *  files into the folder it was started in exactly once. */
  const fileSession = useCallback(async (
    id: string, patch: { title?: string; folder_id?: string | null },
  ): Promise<void> => {
    const updated_at = new Date().toISOString();
    const { data: cur } = await supabase.from('ai_sessions').select('title').eq('id', id).maybeSingle();
    if (!cur) return;
    const fillTitle = !cur.title && patch.title ? patch.title : null;
    const { data: row, error: e } = await supabase.from('ai_sessions').update({
      updated_at,
      ...(fillTitle ? { title: fillTitle } : {}),
      ...(patch.folder_id != null ? { folder_id: patch.folder_id } : {}),
    }).eq('id', id).select(SESSION_COLUMNS_BEFORE_MAIN).maybeSingle();
    if (e) { setError(e.message); return; }
    // The row may be new to this list (the hook created it for a first
    // send), so it goes in whether or not it was listed.
    if (row) {
      setSessions((prev) => [keepMain(prev, row as AiSessionSummary), ...prev.filter((s) => s.id !== id)]
        .sort((x, y) => y.updated_at.localeCompare(x.updated_at)));
    }
  }, []);

  /** Notes an AI pick already written to the row, so the sidebar
   *  files the conversation under that AI now, not at the next read. */
  const noteSessionAi = useCallback((id: string, definitionId: string) => {
    setSessions((prev) => withSessionAi(prev, id, definitionId));
  }, []);

  const renameSession = useCallback(async (id: string, title: string) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title } : s)));
    const { error: e } = await supabase.from('ai_sessions').update({ title }).eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  const moveSession = useCallback(async (id: string, folderId: string | null) => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, folder_id: folderId } : s)));
    const { error: e } = await supabase.from('ai_sessions').update({ folder_id: folderId }).eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  /** The Main chat's id: the kept one, or a new one made now (the first
   *  open of it). Two windows making it at once meet the unique index, and
   *  the one already made is read back. */
  const ensureMain = useCallback(async (): Promise<string | null> => {
    if (!spaceId) return null;
    // Read from the database, not the list: the list may not have loaded
    // yet (opening the app on Clay), or still hold the previous Space's.
    const { data: made } = await supabase.from('ai_sessions').select(SESSION_COLUMNS_BEFORE_AI)
      .eq('activity_space_id', spaceId).eq('is_main', true).maybeSingle();
    if (made) {
      const row = made as unknown as AiSessionSummary;
      setSessions((prev) => (prev.some((x) => x.id === row.id) ? prev : [row, ...prev]));
      return row.id;
    }
    const { data, error: e } = await supabase.from('ai_sessions')
      .insert({ activity_space_id: spaceId, title: '', messages: [], is_main: true })
      .select(SESSION_COLUMNS_BEFORE_AI).single();
    if (data) {
      const row = data as unknown as AiSessionSummary;
      setSessions((prev) => [row, ...prev]);
      return row.id;
    }
    if (e?.code === '23505') {
      const { data: other } = await supabase.from('ai_sessions').select(SESSION_COLUMNS_BEFORE_AI)
        .eq('activity_space_id', spaceId).eq('is_main', true).maybeSingle();
      if (other) {
        const row = other as unknown as AiSessionSummary;
        setSessions((prev) => [row, ...prev.filter((x) => x.id !== row.id)]);
        return row.id;
      }
    }
    setError(missingColumn(e) ? 'The Main chat is not set up yet. Try again in a few minutes.' : e?.message ?? 'Could not open the Main chat.');
    return null;
  }, [spaceId]);

  const deleteSession = useCallback(async (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    const { error: e } = await supabase.from('ai_sessions').delete().eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  /** CUX-18: Full-text search across conversation titles and message bodies. */
  const searchSessions = useCallback(async (query: string): Promise<{ id: string; title: string; updated_at: string; snippet: string }[]> => {
    const q = query.trim();
    if (!q || !spaceId) return [];
    const { data, error: e } = await (supabase as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
    }).rpc('search_ai_sessions', { p_space_id: spaceId, p_query: q, p_limit: 20 });
    if (e || !Array.isArray(data)) {
      const lower = q.toLowerCase();
      return sessions
        .filter((s) => (s.title || '').toLowerCase().includes(lower))
        .map((s) => ({ id: s.id, title: s.title, updated_at: s.updated_at, snippet: s.title }));
    }
    return data as { id: string; title: string; updated_at: string; snippet: string }[];
  }, [spaceId, sessions]);

  return {
    folders, sessions, sessionStatus, error,
    createFolder, renameFolder, deleteFolder,
    loadMessages, saveSession, fileSession, noteSessionAi, renameSession, moveSession, deleteSession, ensureMain, searchSessions,
  };
}
