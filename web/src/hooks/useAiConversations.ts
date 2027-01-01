'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { onAnyRunPing } from '@/Function/sync/userStream';
import type { AgentRunStatus } from '@/types/database';

// The AI's kept conversations, the signed-in person's own, in one Space.
// Messages are read only when a conversation is opened; the list carries
// titles.

/** `is_main`: the chat with the Agent that the app opens on. `ai_team`:
 *  the Agents of a chat with several, in order. */
export interface AiSessionSummary { id: string; title: string; updated_at: string; is_main?: boolean; current_ai_definition_id?: string | null; ai_team?: string[] | null; portfolio_id?: string | null; object_id?: string | null }

/** What a chat with an Agent is about, when the person picked something. */
export interface ChatWork { kind: 'portfolio' | 'object'; id: string }

/** Pure. What a listed chat is about. */
export const workOfChat = (chat: Pick<AiSessionSummary, 'portfolio_id' | 'object_id'>): ChatWork | null =>
  (chat.portfolio_id ? { kind: 'portfolio', id: chat.portfolio_id } : chat.object_id ? { kind: 'object', id: chat.object_id } : null);

const workColumns = (work: ChatWork | null) => ({
  portfolio_id: work?.kind === 'portfolio' ? work.id : null, object_id: work?.kind === 'object' ? work.id : null,
});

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

const SESSION_COLUMNS_BEFORE_MAIN = 'id,title,updated_at';
const SESSION_COLUMNS_BEFORE_AI = `${SESSION_COLUMNS_BEFORE_MAIN},is_main`;
// The list loads before its newer columns reach the database: each read
// that misses one tries again without it. Newest first — what a chat is
// about (20270411090000), its team (20270409090000), its AI
// (20270404090000), the Main chat (20270214090000).
const SESSION_COLUMN_SETS = [
  `${SESSION_COLUMNS_BEFORE_AI},current_ai_definition_id,ai_team,portfolio_id,object_id`,
  `${SESSION_COLUMNS_BEFORE_AI},current_ai_definition_id,ai_team`,
  `${SESSION_COLUMNS_BEFORE_AI},current_ai_definition_id`,
  SESSION_COLUMNS_BEFORE_AI,
  SESSION_COLUMNS_BEFORE_MAIN,
];
const missingColumn = (e: { code?: string } | null) => e?.code === '42703' || e?.code === 'PGRST204';
/** Pure. The list with one conversation's AI noted, as written.
 *  Writes read their row back without the AI column (above), so a
 *  pick that is only sent to the database leaves the list believing
 *  the conversation has none — and no pick stands under the Agent. */
export function withSessionAi(
  sessions: readonly AiSessionSummary[], id: string, definitionId: string,
): AiSessionSummary[] {
  return sessions.map((s) => (s.id === id ? { ...s, current_ai_definition_id: definitionId } : s));
}

// A write reads its row back without is_main (it also works before the
// column exists): the Main chat stays marked from the row already listed.
const keepMain = (prev: AiSessionSummary[], row: AiSessionSummary): AiSessionSummary => {
  const before = prev.find((s) => s.id === row.id);
  return { ...row, portfolio_id: before?.portfolio_id ?? null, object_id: before?.object_id ?? null, is_main: before?.is_main ?? false, ai_team: before?.ai_team ?? null, current_ai_definition_id: row.current_ai_definition_id ?? before?.current_ai_definition_id ?? null };
};

export function useAiConversations(spaceId: string | null) {
  const [sessions, setSessions] = useState<AiSessionSummary[]>([]);
  const [sessionStatus, setSessionStatus] = useState<Record<string, 'working' | 'waiting'>>({});
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!spaceId) { setSessions([]); setSessionStatus({}); return; }
    const listSessions = (columns: string) => supabase.from('ai_sessions').select(columns)
      .eq('activity_space_id', spaceId).order('updated_at', { ascending: false });
    let s = await listSessions(SESSION_COLUMN_SETS[0]);
    for (const columns of SESSION_COLUMN_SETS.slice(1)) {
      if (!missingColumn(s.error)) break;
      s = await listSessions(columns);
    }
    if (s.error) { setError(s.error.message); return; }
    setError(null);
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

  // A run moved: who is working, who waits and what was said last are read
  // again, at most once in a few seconds however fast a reply streams.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = onAnyRunPing(() => {
      timer ??= setTimeout(() => { timer = null; void refetch(); }, 4_000);
    });
    return () => { off(); if (timer) clearTimeout(timer); };
  }, [refetch]);

  const loadMessages = useCallback(async (id: string): Promise<unknown[] | null> => {
    const { data, error: e } = await supabase.from('ai_sessions').select('messages').eq('id', id).single();
    if (e || !data) { setError(e?.message ?? 'Could not open the conversation.'); return null; }
    return Array.isArray(data.messages) ? data.messages : [];
  }, []);

  /** Writes a conversation; without an id it starts one and returns its id. */
  const saveSession = useCallback(async (
    id: string | null, patch: { title?: string; messages: unknown[] },
  ): Promise<string | null> => {
    if (!spaceId) return null;
    const updated_at = new Date().toISOString();
    if (id) {
      // A session the function created for its anchor starts untitled: the
      // first save fills its title in, only while it is still empty.
      const { data: cur } = await supabase.from('ai_sessions').select('title').eq('id', id).maybeSingle();
      const fillTitle = cur && !cur.title && patch.title ? patch.title : null;
      const { data: row, error: e } = await supabase.from('ai_sessions').update({
        messages: patch.messages, updated_at,
        ...(fillTitle ? { title: fillTitle } : {}),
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
      .insert({ activity_space_id: spaceId, title: patch.title ?? '', messages: patch.messages })
      .select(SESSION_COLUMNS_BEFORE_MAIN).single();
    if (e || !data) { setError(e?.message ?? 'Could not keep the conversation.'); return null; }
    setSessions((prev) => [data as unknown as AiSessionSummary, ...prev]);
    return data.id;
  }, [spaceId]);

  /** Titles a conversation that has no title yet. Its messages are the
   *  engine's to write. */
  const fileSession = useCallback(async (id: string, patch: { title?: string }): Promise<void> => {
    const updated_at = new Date().toISOString();
    const { data: cur } = await supabase.from('ai_sessions').select('title').eq('id', id).maybeSingle();
    if (!cur) return;
    const fillTitle = !cur.title && patch.title ? patch.title : null;
    const { data: row, error: e } = await supabase.from('ai_sessions').update({
      updated_at,
      ...(fillTitle ? { title: fillTitle } : {}),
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
  const noteSessionAi = useCallback((id: string, definitionId: string, team?: readonly string[]) => {
    setSessions((prev) => withSessionAi(prev, id, definitionId)
      .map((s) => (s.id === id && team && team.length > 1 ? { ...s, ai_team: [...team] } : s)));
  }, []);

  /** Writes what a chat is about; the list shows it at once, and goes back
   *  when it could not be kept. */
  const setSessionWork = useCallback(async (id: string, work: ChatWork | null): Promise<void> => {
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, ...workColumns(work) } : s)));
    const { error: e } = await supabase.from('ai_sessions').update(workColumns(work)).eq('id', id);
    if (e) { setError(e.message); void refetch(); }
  }, [refetch]);

  /** The Main chat's id: the kept one, or a new one made now (the first
   *  open of it). Two windows making it at once meet the unique index, and
   *  the one already made is read back. */
  const ensureMain = useCallback(async (): Promise<string | null> => {
    if (!spaceId) return null;
    // Read from the database, not the list: the list may not have loaded
    // yet (opening the app on the Agent), or still hold the previous Space's.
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
    sessions, sessionStatus, error,
    loadMessages, saveSession, fileSession, noteSessionAi, setSessionWork, deleteSession, ensureMain, searchSessions,
  };
}
