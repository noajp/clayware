'use client';

// Chat between people (supabase/migrations/20270408090000_people_chat.sql):
// the threads of the open Space, their messages, and what a person does in
// them. Changes arrive as the ping `ch` on the person's own channel
// (Function/sync/userStream.ts), which reads these queries again.

import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { userStreamJoined } from '@/Function/sync/userStream';
import { useCurrentUserId } from '@/providers/authContext';

const db = supabase as unknown as SupabaseClient;

export interface ChatPerson { user_id: string; name: string | null; avatar_url: string | null }
export interface ChatMember extends ChatPerson { role: 'admin' | 'member' }
export interface ChatThread {
  id: string;
  kind: 'direct' | 'group';
  name: string | null;
  created_at: string;
  members: ChatMember[];
  last_body: string | null;
  last_sender: string | null;
  last_at: string | null;
  last_deleted: boolean | null;
  unread: number;
}
export interface ChatMessage {
  id: string;
  thread_id: string;
  sender_id: string | null;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  /** On its way: shown before the database has it. */
  sending?: boolean;
}

const threadsKey = (userId: string | null, spaceId: string | null) => ['chat', 'threads', userId, spaceId] as const;
const messagesKey = (threadId: string | null) => ['chat', 'messages', threadId] as const;
// Without the channel the lists are read on a slow clock instead.
const whenUnheard = () => (userStreamJoined() ? false as const : 15_000);

const NO_THREADS: ChatThread[] = [];
const NO_PEOPLE: ChatPerson[] = [];

/** One's threads in the open Space, the last written to first. */
export function useChatThreads() {
  const userId = useCurrentUserId();
  const spaceId = useActiveSpaceId();
  const query = useQuery({
    queryKey: threadsKey(userId, spaceId),
    enabled: !!userId && !!spaceId,
    refetchInterval: whenUnheard,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<ChatThread[]> => {
      const { data, error } = await db.rpc('list_chat_threads', { p_space: spaceId });
      // Until the database has it: none.
      if (error) { if (isNotThereYet(error)) return []; throw error; }
      return (data ?? []) as ChatThread[];
    },
  });
  const threads = query.data ?? NO_THREADS;
  const unread = useMemo(() => threads.reduce((n, x) => n + x.unread, 0), [threads]);
  return { threads, unread, loading: query.isPending && !!spaceId, error: query.error };
}

/** The people of the open Space, oneself included. */
export function useChatPeople(enabled: boolean) {
  const spaceId = useActiveSpaceId();
  const query = useQuery({
    queryKey: ['chat', 'people', spaceId],
    enabled: enabled && !!spaceId,
    queryFn: async (): Promise<ChatPerson[]> => {
      const { data, error } = await db.rpc('list_chat_people', { p_space: spaceId });
      if (error) throw error;
      return (data ?? []) as ChatPerson[];
    },
  });
  return { people: query.data ?? NO_PEOPLE, loading: query.isPending, error: query.error };
}

const PAGE = 50;
type Pages = InfiniteData<ChatMessage[], string | null>;

/** A thread's messages, oldest first, read a page at a time from the end. */
export function useChatMessages(threadId: string) {
  const qc = useQueryClient();
  const userId = useCurrentUserId();
  const key = useMemo(() => messagesKey(threadId), [threadId]);
  const query = useInfiniteQuery({
    queryKey: key,
    refetchInterval: whenUnheard,
    refetchOnWindowFocus: true,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<ChatMessage[]> => {
      let read = db.from('chat_messages').select('id, thread_id, sender_id, body, created_at, edited_at, deleted_at')
        .eq('thread_id', threadId).order('created_at', { ascending: false }).limit(PAGE);
      if (pageParam) read = read.lt('created_at', pageParam);
      const { data, error } = await read;
      if (error) throw error;
      return (data ?? []) as ChatMessage[];
    },
    getNextPageParam: (last) => (last.length < PAGE ? undefined : last[last.length - 1].created_at),
  });
  const messages = useMemo(() => (query.data?.pages.flat() ?? []).reverse(), [query.data]);

  const patch = useCallback((change: (first: ChatMessage[]) => ChatMessage[]) => {
    qc.setQueryData<Pages>(key, (old) => old && { ...old, pages: old.pages.map((p, i) => (i === 0 ? change(p) : p)) });
  }, [qc, key]);
  const readAgain = useCallback(() => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ['chat', 'threads'] });
  }, [qc, key]);

  /** Shows at once, and goes away again when it could not be sent. */
  const send = useCallback(async (body: string) => {
    const id = crypto.randomUUID();
    // A read already on its way would answer without it.
    await qc.cancelQueries({ queryKey: key });
    patch((first) => [{ id, thread_id: threadId, sender_id: userId, body, created_at: new Date().toISOString(), edited_at: null, deleted_at: null, sending: true }, ...first]);
    const { error } = await db.from('chat_messages').insert({ id, thread_id: threadId, body });
    if (error) { patch((first) => first.filter((m) => m.id !== id)); throw error; }
    readAgain();
  }, [qc, key, patch, threadId, userId, readAgain]);

  const edit = useCallback(async (id: string, body: string) => {
    const { data, error } = await db.from('chat_messages').update({ body }).eq('id', id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('This message can no longer be edited.');
    readAgain();
  }, [readAgain]);

  const remove = useCallback(async (id: string) => {
    const { error } = await db.rpc('delete_chat_message', { p_message: id });
    if (error) throw error;
    readAgain();
  }, [readAgain]);

  return {
    messages, send, edit, remove,
    loading: query.isPending, error: query.error,
    hasEarlier: query.hasNextPage, loadingEarlier: query.isFetchingNextPage, loadEarlier: query.fetchNextPage,
  };
}

export function useChatActions() {
  const qc = useQueryClient();
  const userId = useCurrentUserId();
  const spaceId = useActiveSpaceId();
  return useMemo(() => {
    const again = () => qc.invalidateQueries({ queryKey: ['chat', 'threads'] });
    const call = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
      const { data, error } = await db.rpc(fn, args);
      if (error) throw error;
      await again();
      return data;
    };
    return {
      /** The one conversation with that person. */
      openDirect: async (user: string) => (await call('open_direct_chat', { p_space: spaceId, p_user: user })) as string,
      createGroup: async (name: string, users: string[]) => (await call('create_group_chat', { p_space: spaceId, p_name: name, p_users: users })) as string,
      rename: (thread: string, name: string) => call('rename_group_chat', { p_thread: thread, p_name: name }),
      addMembers: (thread: string, users: string[]) => call('add_group_chat_members', { p_thread: thread, p_users: users }),
      removeMember: (thread: string, user: string) => call('remove_group_chat_member', { p_thread: thread, p_user: user }),
      /** Read up to this message. The badge clears before the answer comes. */
      markRead: async (thread: string, until: string) => {
        qc.setQueryData<ChatThread[]>(threadsKey(userId, spaceId), (old) => old?.map((x) => (x.id === thread ? { ...x, unread: 0 } : x)));
        await db.rpc('mark_chat_read', { p_thread: thread, p_until: until });
      },
    };
  }, [qc, userId, spaceId]);
}

/** What was last said in each of these conversations with an AI. `version`
 *  changes when one of them was written to. */
export function useLastAiWords(ids: readonly string[], version: string) {
  const sorted = useMemo(() => [...ids].sort(), [ids]);
  const query = useQuery({
    queryKey: ['chat', 'ai-last', sorted.join(','), version],
    enabled: sorted.length > 0,
    placeholderData: (old) => old,
    queryFn: async () => {
      const { data, error } = await db.from('ai_sessions')
        .select('id, role:messages->-1->>role, text:messages->-1->>content').in('id', sorted);
      if (error) throw error;
      return new Map((data as unknown as { id: string; role: string | null; text: string | null }[]).map((r) => [r.id, r]));
    },
  });
  return query.data ?? null;
}
