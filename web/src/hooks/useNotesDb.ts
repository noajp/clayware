'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getQueryClient } from '@/lib/queryClient';
import { getCurrentUserId, supabase } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import { createNoteContentStore, EMPTY_NOTE_CONTENT, type SaveHow } from '@/Function/notebook/noteContentStore';
import type {
  NoteNode,
  NoteNodeType,
} from '@/types/notes';
import { mergeNoteNodes, notesInSpace } from '@/Function/notebook/noteNodes';
import { useFolders } from './folderData';

// ============================================
// Types (DB rows)
// ============================================
interface NoteRow {
  id: string;
  type: NoteNodeType;
  name: string;
  icon: string | null;
  color?: string | null;
  parent_id: string | null;
  order_index: number;
  linked_object_id: string | null;
  folder_id?: string | null;
  note_folder_id?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

/** How often an open Note looks for a body saved elsewhere. */
const NOTE_LOOK_EVERY_MS = 30_000;

interface NoteContentRow {
  note_id: string;
  html: string | null;
  updated_at: string;
}

function rowToNode(r: NoteRow): NoteNode {
  return {
    id: r.id,
    type: r.type,
    name: r.name,
    icon: r.icon ?? undefined,
    color: r.color ?? undefined,
    parentId: r.parent_id,
    linkedObjectId: r.linked_object_id ?? null,
    createdBy: r.created_by,
    updatedAt: r.updated_at,
    folderId: r.folder_id ?? null,
    noteFolderId: r.note_folder_id ?? null,
  };
}

// ============================================
// Default onboarding — seed an "App Guide" note
// ============================================

/** App overview written into the seeded readme. Sanitiser-safe HTML
 *  (h1/h2/p/ul/li/strong — see brief/editor/htmlSanitizer). */
const APP_GUIDE_README_HTML = `<h1>Clayware へようこそ</h1>
<p>Clayware は、チームの業務アシスタント Agent を起点にした業務基盤です。チームの誰もが Agent に頼み、Agent が計画を立てて作業を進め、判断と承認が要るところだけを人に回します。</p>
<p>すべてが Space ごとの一つの共有データの上にあり、個人ではなくチームで使います。誰が頼んだ仕事でも、目的・判断・結果は組織の記録として残り、見られる範囲は権限で決まります。</p>
<h2>レール</h2>
<ul>
<li><strong>Agent</strong> — 押すと、どの画面からでも Agent のチャットが開く</li>
<li><strong>Inbox</strong> — 承認待ちと通知が届く</li>
<li><strong>Calendar</strong> — 期限のある Element と予定</li>
<li>レールのボタンはドラッグで並べ替えられる</li>
</ul>
<h2>Space の中の三つ</h2>
<ul>
<li><strong>Agent</strong> — 言葉を交わして仕事を頼み、決める</li>
<li><strong>Activity</strong> — 目的に向かって、あとに残るものを作る。Vision（Space の目指す姿）→ Portfolio（それを勝ち取る筋道。入れ子にできる）→ Object（Element をまとめる持ち場）→ Element（実行の単位）。目的・前提・意思決定・成功条件は Vision と Portfolio に、担当・期限・進捗・依存は Object と Element に置く</li>
<li><strong>Sustainment</strong> — 経理・CRM など、会社ごとに作る業務アプリ。Activity とは独立していて、人との接点は Inbox だけ。レールに並び、＋で作る。中の機能（請求・経費など）はまだない</li>
</ul>
<h2>道具</h2>
<ul>
<li><strong>Team</strong> — Worker（人と AI）と所属、Worker ごとの負荷（Workload）</li>
<li><strong>Table</strong> — 顧客・候補・問い合わせなど、任意の分類の表</li>
<li><strong>Note</strong> — 文章（議事録・メモ）。プロフィールから開く</li>
<li><strong>My Elements</strong> — 自分が担当する Element。プロフィールから開く</li>
</ul>
<p>このノートはいつでも編集・削除できます。</p>`;

/**
 * Seed a new user's Note space with an "アプリガイド" folder → "readme" file
 * describing the app. Idempotent: a no-op once the App Guide folder exists, so
 * it's safe to call on every login (mirrors ensureSelfWorker). Notes are
 * user-scoped (created_by defaults to auth.uid()). Best-effort — never throws
 * into the auth flow.
 */
export async function ensureAppGuideNotes(): Promise<void> {
  try {
    const me = await getCurrentUserId();
    if (!me) return;
    const { data: existing } = await supabase
      .from('notes')
      .select('id')
      .eq('created_by', me)
      .eq('type', 'folder')
      .eq('name', 'アプリガイド')
      .limit(1)
      .maybeSingle();
    if (existing) return;

    // "アプリガイド" folder at the tree root.
    const { data: folder, error: fErr } = await supabase
      .from('notes')
      .insert({ type: 'folder', name: 'アプリガイド', parent_id: null })
      .select('id')
      .single();
    if (fErr) throw fErr;

    const { data: file, error: fileErr } = await supabase
      .from('notes')
      .insert({ type: 'file', name: 'readme', parent_id: folder.id })
      .select('id')
      .single();
    if (fileErr) throw fileErr;

    await supabase.from('note_contents').insert({ note_id: file.id, html: APP_GUIDE_README_HTML });
    // Written outside the shared list: let the next mount fetch it again.
    notesFetchedAt = 0;
  } catch (e) {
    // Onboarding is best-effort; a seeding hiccup must never block login.
    console.error('Failed to seed App Guide notes', e);
  }
}

/**
 * Resolve a Section to hold a "parent-less" new file (the global "+ New
 * Note" shortcut, NotePicker's quick-create) — the first existing Folder's
 * first Section, creating either as needed. Files must land in a Section
 * once one exists (the FilesPane only ever shows the active Section's
 * files), so parenting straight under a Folder that already has Sections
 * would leave the new file unreachable in the UI.
 */
async function ensureNoteHome(): Promise<{
  sectionId: string;
  createdFolder: NoteNode | null;
  createdSection: NoteNode | null;
}> {
  // Own Notes only: a Note shared through an Element or Object is readable
  // but is not a place to file new ones.
  const me = await getCurrentUserId();
  if (!me) throw new Error('Sign in again to create a Note.');
  const { data: existingFolder } = await supabase
    .from('notes')
    .select('*')
    .eq('created_by', me)
    .eq('type', 'folder')
    .order('order_index', { ascending: true })
    .limit(1)
    .maybeSingle();
  let folderId: string;
  let createdFolder: NoteNode | null = null;
  if (existingFolder) {
    folderId = (existingFolder as NoteRow).id;
  } else {
    const { data, error } = await supabase
      .from('notes')
      .insert({ type: 'folder', name: 'New Notebook', parent_id: null })
      .select('*')
      .single();
    if (error) throw error;
    createdFolder = rowToNode(data as NoteRow);
    folderId = createdFolder.id;
  }

  const { data: existingSection } = await supabase
    .from('notes')
    .select('*')
    .eq('created_by', me)
    .eq('type', 'section')
    .eq('parent_id', folderId)
    .order('order_index', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existingSection) {
    return { sectionId: (existingSection as NoteRow).id, createdFolder, createdSection: null };
  }
  const { data, error } = await supabase
    .from('notes')
    .insert({ type: 'section', name: 'New Section', parent_id: folderId })
    .select('*')
    .single();
  if (error) throw error;
  const createdSection = rowToNode(data as NoteRow);
  return { sectionId: createdSection.id, createdFolder, createdSection };
}

// ============================================
// useNotes — folder/file tree CRUD
// ============================================
// Module-level cache — the sidebar's folder tree mounts/unmounts on every
// Note-row toggle (collapse/expand), and without this it flashed empty on
// each remount while the fetch was in flight. Seeding state from the last
// known list makes a re-open instant; reload() below still revalidates.
let notesCache: NoteNode[] | null = null;
// When the shared list was last fetched. A remount within NOTES_FRESH_MS
// (the sidebar's tree mounts on every Note-row toggle) reuses it instead of
// asking again; the list's own mutations keep it current meanwhile.
let notesFetchedAt = 0;
// Whose list it is: a different user signing in on this tab must not reuse it.
let notesUser: string | null = null;
const NOTES_FRESH_MS = 30_000;
// The sidebar, the Notes view and the note picker each mount useNotes, so a
// boot fired the same `notes` select three times. Concurrent callers share
// one in-flight request.
let notesInflight: Promise<NoteNode[]> | null = null;
// Every mounted instance sees the same list: a create in the sidebar's "+"
// has to show up in the notebook list and the open notebook at once, and
// there is no realtime channel on `notes` to do that for us.
const notesListeners = new Set<(list: NoteNode[]) => void>();
function publishNotes(list: NoteNode[]) {
  notesCache = list;
  notesListeners.forEach((fn) => fn(list));
}

/** Notebooks other people placed in an Artifacts folder, with their sections
 *  and pages — the notes rules decide which are seen. Best-effort: one's own
 *  Notes still load if this fails. */
async function fetchPlacedNotebooks(me: string): Promise<NoteNode[]> {
  try {
    const { data: roots, error } = await supabase.from('notes').select('*')
      .eq('type', 'folder').is('parent_id', null).not('folder_id', 'is', null).neq('created_by', me);
    if (error) throw error;
    const out = (roots ?? []) as NoteRow[];
    // A notebook is two levels deep: its sections, then their pages.
    let frontier = out.map((r) => r.id);
    for (let depth = 0; depth < 2 && frontier.length > 0; depth++) {
      const next: NoteRow[] = [];
      for (let i = 0; i < frontier.length; i += 200) {
        const { data, error: e } = await supabase.from('notes').select('*').in('parent_id', frontier.slice(i, i + 200));
        if (e) throw e;
        next.push(...((data ?? []) as NoteRow[]));
      }
      out.push(...next);
      frontier = next.map((r) => r.id);
    }
    return out.map(rowToNode);
  } catch (e) {
    console.error('Failed to load shared notebooks', e);
    return [];
  }
}

export function useNotes() {
  const [nodes, setNodes] = useState<NoteNode[]>(() => notesCache ?? []);
  const [loading, setLoading] = useState(() => notesCache === null);
  const [error, setError] = useState<Error | null>(null);

  const fetchAll = useCallback(() => {
    if (notesInflight) return notesInflight;
    notesInflight = (async () => {
      try {
        // The Notebook is one's own Notes, and the notebooks others placed
        // in an Artifacts folder this person sees (the Space's or an Object's)
        // with their sections and pages. Notes shared through an Element or
        // Object open from there, not from this tree.
        const me = await getCurrentUserId();
        notesUser = me ?? null;
        if (!me) return [];
        const { data, error } = await supabase
          .from('notes')
          .select('*')
          .eq('created_by', me)
          .order('order_index', { ascending: true });
        if (error) throw error;
        const shared = await fetchPlacedNotebooks(me);
        return mergeNoteNodes((data as NoteRow[]).map(rowToNode), shared);
      } finally {
        notesInflight = null;
      }
    })();
    return notesInflight;
  }, []);

  useEffect(() => {
    notesListeners.add(setNodes);
    return () => { notesListeners.delete(setNodes); };
  }, []);

  const reload = useCallback(async () => {
    try {
      const list = await fetchAll();
      notesFetchedAt = Date.now();
      publishNotes(list);
      setError(null);
    } catch (err) {
      setError(err as Error);
    } finally {
      setLoading(false);
    }
  }, [fetchAll]);

  useEffect(() => {
    let live = true;
    void getCurrentUserId().catch(() => null).then((me) => {
      if (!live) return;
      if (notesCache !== null && me === notesUser && Date.now() - notesFetchedAt < NOTES_FRESH_MS) {
        setLoading(false);
        return;
      }
      void reload();
    });
    return () => { live = false; };
  }, [reload]);

  // Every optimistic update below goes through the shared list, so each
  // mounted instance — and a sidebar remount right after a
  // create/rename/delete/move — sees it, instead of reverting to the last
  // *fetched* snapshot.
  const updateNodes = useCallback((updater: (prev: NoteNode[]) => NoteNode[]) => {
    publishNotes(updater(notesCache ?? []));
  }, []);

  // --- mutations ---
  const createNode = useCallback(
    async (type: NoteNodeType, name: string, parentId: string | null, extra?: { color?: string | null; folderId?: string | null }): Promise<NoteNode> => {
      // DB CHECK: folders sit at the root (parent_id null); sections and
      // files both require a non-null parent. When a caller passes null:
      // - a Section falls back to the first existing root Folder (creating
      //   one if none exist yet).
      // - a File resolves all the way to a Section via ensureNoteHome, so it
      //   never lands invisibly under a Folder that already has Sections.
      let resolvedParentId = parentId;
      if (type === 'folder') {
        resolvedParentId = null;
      } else if (resolvedParentId === null && type === 'file') {
        const { sectionId, createdFolder, createdSection } = await ensureNoteHome();
        if (createdFolder) updateNodes((prev) => [...prev, createdFolder]);
        if (createdSection) updateNodes((prev) => [...prev, createdSection]);
        resolvedParentId = sectionId;
      } else if (resolvedParentId === null) {
        const { data: existing } = await supabase
          .from('notes')
          .select('id')
          .eq('type', 'folder')
          .order('order_index', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (existing) {
          resolvedParentId = existing.id as string;
        } else {
          const { data: f, error: fErr } = await supabase
            .from('notes')
            .insert({ type: 'folder', name: 'New Folder', parent_id: null })
            .select('*')
            .single();
          if (fErr) throw fErr;
          updateNodes((prev) => [...prev, rowToNode(f as NoteRow)]);
          resolvedParentId = f.id as string;
        }
      }

      const { data, error } = await supabase
        .from('notes')
        .insert({
          type, name, parent_id: resolvedParentId,
          ...(extra?.color ? { color: extra.color } : {}),
          // Only a notebook sits in an Artifacts folder; what is in it follows it.
          ...(type === 'folder' && extra?.folderId ? { folder_id: extra.folderId } : {}),
        })
        .select('*')
        .single();
      if (error) throw error;
      const node = rowToNode(data as NoteRow);
      updateNodes((prev) => [...prev, node]);
      // Ensure content row exists for files so upserts work later.
      if (type === 'file') {
        await supabase.from('note_contents').insert({ note_id: node.id, html: '' });
      }
      return node;
    },
    []
  );

  const renameNode = useCallback(async (id: string, name: string) => {
    updateNodes((prev) => prev.map((n) => (n.id === id ? { ...n, name } : n)));
    const { error } = await supabase.from('notes').update({ name }).eq('id', id);
    // Re-sync from the DB on failure — otherwise the optimistic update sticks
    // in local state even though the write never landed.
    if (error) { void reload(); throw error; }
    void getQueryClient().invalidateQueries({ queryKey: ['note-header', id] });
  }, [reload]);

  /** Moves nodes under another parent — a notebook's loose pages into its
   *  first Section, so they stay listed once it has Sections. */
  const moveNodes = useCallback(async (ids: string[], parentId: string) => {
    if (ids.length === 0) return;
    updateNodes((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, parentId } : n)));
    const { error } = await supabase.from('notes').update({ parent_id: parentId }).in('id', ids);
    if (error) { void reload(); throw error; }
  }, [reload, updateNodes]);

  /** Sets (or, with null, clears) a node's icon — a notebook's mark. */
  const setNodeIcon = useCallback(async (id: string, icon: string | null) => {
    updateNodes((prev) => prev.map((n) => (n.id === id ? { ...n, icon: icon ?? undefined } : n)));
    const { error } = await supabase.from('notes').update({ icon }).eq('id', id);
    if (error) { void reload(); throw error; }
  }, [reload, updateNodes]);

  const deleteNode = useCallback(async (id: string) => {
    // Drop the node and every descendant (folder → sections → files) so the
    // local tree matches the DB's ON DELETE CASCADE in one pass.
    updateNodes((prev) => {
      const doomed = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of prev) {
          if (n.parentId && doomed.has(n.parentId) && !doomed.has(n.id)) {
            doomed.add(n.id);
            grew = true;
          }
        }
      }
      return prev.filter((n) => !doomed.has(n.id));
    });
    const { error } = await supabase.from('notes').delete().eq('id', id);
    if (error) { void reload(); throw error; }
  }, [reload]);

  /** Persist the Note's link to an Object (or clear it with null). The
   *  PageView header surfaces this so users can hook a Note to an
   *  Object when extracting bullets into Elements. */
  const setLinkedObject = useCallback(async (id: string, linkedObjectId: string | null) => {
    updateNodes((prev) => prev.map((n) => (n.id === id ? { ...n, linkedObjectId } : n)));
    const { error } = await supabase
      .from('notes')
      .update({ linked_object_id: linkedObjectId })
      .eq('id', id);
    if (error) { void reload(); throw error; }
  }, [reload]);

  /** Put a notebook in one of its creator's Note folders, or take it out
   *  with null. */
  const setNotebookFolder = useCallback(async (id: string, noteFolderId: string | null) => {
    updateNodes((prev) => prev.map((n) => (n.id === id ? { ...n, noteFolderId } : n)));
    const { error } = await supabase.from('notes').update({ note_folder_id: noteFolderId }).eq('id', id);
    if (error) { void reload(); throw error; }
  }, [reload, updateNodes]);

  // The list every Note screen shows is the open Space's: a notebook placed
  // in another Space's Artifacts stays there (notesInSpace). The shared list
  // above stays whole, so a switch back shows it again at once.
  const { data: spaceFolders } = useFolders('files');
  const shown = useMemo(
    () => notesInSpace(nodes, new Set(spaceFolders.map((f) => f.id))),
    [nodes, spaceFolders],
  );

  return {
    nodes: shown,
    loading,
    error,
    reload,
    createNode,
    renameNode,
    setNodeIcon,
    moveNodes,
    deleteNode,
    setLinkedObject,
    setNotebookFolder,
  };
}

// ============================================
// Note content — shared drafts and autosave queues, scoped to the signed-in user.
// Everyone who can see a Note edits one body: each save lands only on the
// version it started from (updated_at), and a body saved elsewhere arrives
// live and is merged in (noteContentStore).
// ============================================
const contentStores = new Map<string, ReturnType<typeof createNoteContentStore>>();
function contentStoreFor(userId: string) {
  let store = contentStores.get(userId);
  if (!store) {
    const requireSameUser = async () => {
      if (await getCurrentUserId() !== userId) throw new Error('Sign in again to sync your changes.');
    };
    store = createNoteContentStore({
      async read(noteId) {
        await requireSameUser();
        const { data, error } = await supabase.from('note_contents').select('html, updated_at').eq('note_id', noteId).maybeSingle();
        if (error) throw error;
        const row = data as NoteContentRow | null;
        return { html: row?.html ?? '', stamp: row?.updated_at ?? null };
      },
      async write(noteId, html, stamp) {
        await requireSameUser();
        if (stamp === null) {
          // No body yet: the first save makes it, unless someone just did.
          const { data, error } = await supabase.from('note_contents')
            .insert({ note_id: noteId, html, updated_by: userId }).select('updated_at').single();
          if (error?.code === '23505') return 'conflict';
          if (error || !data) throw error ?? new Error('Could not save this Note.');
          return { stamp: (data as { updated_at: string }).updated_at };
        }
        const { data, error } = await supabase.from('note_contents')
          .update({ html, updated_by: userId }).eq('note_id', noteId).eq('updated_at', stamp).select('updated_at');
        if (error) throw error;
        const saved = (data ?? []) as { updated_at: string }[];
        return saved.length ? { stamp: saved[0].updated_at } : 'conflict';
      },
    });
    contentStores.set(userId, store);
  }
  return store;
}

export function useNoteContent(noteId: string | null) {
  const userId = useCurrentUserId();
  const store = userId ? contentStoreFor(userId) : null;
  const subscribe = useCallback((listener: () => void) => {
    return noteId && store ? store.subscribe(noteId, listener) : () => {};
  }, [noteId, store]);
  const snapshot = useCallback(() => noteId && store ? store.getSnapshot(noteId) : EMPTY_NOTE_CONTENT, [noteId, store]);
  const state = useSyncExternalStore(subscribe, snapshot, () => EMPTY_NOTE_CONTENT);

  useEffect(() => {
    if (!noteId || !store) return;
    void store.load(noteId);
    // Cleanup starts the save immediately; it never cancels the pending draft.
    // The store owns the queue after this editor has gone away.
    return () => { void store.flush(noteId); };
  }, [noteId, store]);

  // Bodies saved by anyone else (a teammate, an agent) are found by looking,
  // not by a realtime subscription: the version (updated_at) every 30 seconds
  // while the page is in front and as soon as it comes back, and the body only
  // when the version moved. The store ignores a body it already holds.
  useEffect(() => {
    if (!noteId || !store) return;
    let seen: string | null = null;
    let stopped = false;
    const look = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      const { data } = await supabase.from('note_contents').select('updated_at').eq('note_id', noteId).maybeSingle();
      const stamp = (data as Pick<NoteContentRow, 'updated_at'> | null)?.updated_at ?? null;
      if (stopped || !stamp || stamp === seen) return;
      const { data: row, error } = await supabase.from('note_contents').select('html, updated_at').eq('note_id', noteId).maybeSingle();
      const body = row as NoteContentRow | null;
      if (stopped || error || !body || typeof body.html !== 'string') return; // looked at again next time
      seen = body.updated_at;
      store.receive(noteId, { html: body.html, stamp: body.updated_at });
    };
    const timer = setInterval(() => { void look(); }, NOTE_LOOK_EVERY_MS);
    const onShown = () => { void look(); };
    document.addEventListener('visibilitychange', onShown);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', onShown); };
  }, [noteId, store]);

  const save = useCallback((html: string, how?: SaveHow) => {
    if (noteId && store?.getSnapshot(noteId).ready) store.edit(noteId, html, how);
  }, [noteId, store]);
  const retry = useCallback(() => {
    if (noteId && store) void store.retry(noteId);
  }, [noteId, store]);

  return {
    html: state.html,
    // Keep an unreadable Note out of the editor; status consumers show the
    // read error and Retry without presenting a blank body as a saved one.
    loading: !!noteId && (!state.ready || state.loading),
    saving: state.saving || (state.dirty && !state.error),
    error: state.error,
    errorKind: state.errorKind,
    retry,
    save,
  };
}

/** One Note's id and name, or null when the viewer cannot see it (a Note is
 *  its author's, and shared with whoever can see what it is attached to).
 *  Shared by every embed of the same Note. */
export function useNoteHeader(noteId: string | null) {
  return useQuery({
    queryKey: ['note-header', noteId],
    enabled: !!noteId,
    queryFn: async () => {
      const { data, error } = await supabase.from('notes').select('id, name').eq('id', noteId!).maybeSingle();
      if (error) throw error;
      return (data ?? null) as { id: string; name: string } | null;
    },
  });
}

export interface NoteFileSummary {
  id: string;
  name: string;
  parent_id: string | null;
  updated_at: string;
}

/** Every Note file the viewer can see, most recently edited first. */
export async function fetchNoteFiles(): Promise<NoteFileSummary[]> {
  const me = await getCurrentUserId();
  if (!me) return [];
  const { data, error } = await supabase
    .from('notes')
    .select('id, name, parent_id, updated_at')
    .eq('created_by', me)
    .eq('type', 'file')
    .order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as NoteFileSummary[];
}

/** A new Note file, empty or with the given content. Files need a parent (DB
 *  CHECK), so it goes into a Section rather than a bare Folder — a Folder
 *  that has (or gains) Sections would hide it. The content row is written
 *  now so the editor can upsert later. */
export async function createNoteFile(name: string, html = ''): Promise<NoteFileSummary> {
  const { sectionId, createdFolder, createdSection } = await ensureNoteHome();
  const { data, error } = await supabase
    .from('notes')
    .insert({ type: 'file', name, parent_id: sectionId })
    .select('*')
    .single();
  if (error || !data) throw error ?? new Error('Failed to create note');
  const { error: contentError } = await supabase.from('note_contents').insert({ note_id: data.id, html });
  if (contentError) throw contentError;
  // Mounted note trees learn of it now (there is no realtime on `notes`).
  const row = data as NoteRow;
  const made = [createdFolder, createdSection, rowToNode(row)].filter((n): n is NoteNode => !!n);
  if (notesCache) publishNotes([...notesCache, ...made]);
  return { id: row.id, name: row.name, parent_id: row.parent_id, updated_at: row.updated_at };
}
