'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import type { Json, TableRow } from '@/types/db';
import { useKata } from './kata/store/useKata';
import { tx } from './kata/i18n';
import { translate } from '@/Function/i18n/I18nProvider';
import type { Deck, Folder, KataFile, MixState, ChatMessage } from './kata/model/types';
import { externalizeDeck } from './deckAssets';
import { mergeFiles, sameFile } from './kata/model/merge';

// =============================================================
// Slides ⇄ Supabase. The editor keeps its workspace in one store; the Space
// keeps decks and folders as rows (ADR 0042). This module loads a Space's
// rows into the store, writes back what the editor changed, and takes in what
// other people changed — the store never has to know where it is saved.
//
// There is one store, so there is one sync: every surface that shows decks
// (the Slides app, a Deck widget, the full-screen editor) shares a session for
// the active Space, counted by who holds it. Writes and the intake of other
// people's changes run one after another in a single queue, so neither ever
// works from a picture the other has since changed. Each deck carries the
// server's updated_at as we last saw it: a write only lands on that version
// (otherwise someone else got there first), and a change that comes back with
// that version is our own echo. A write that finds someone else got there
// first merges the two slide by slide against the last version both had
// (mergeFiles) and saves the merge onto theirs.
// =============================================================

export interface DeckRow {
  id: string;
  activity_space_id: string;
  folder_id: string | null;
  name: string;
  deck: Deck;
  mix: MixState;
  chat: ChatMessage[];
  updated_at: string;
}
export interface FolderRow { id: string; activity_space_id: string; name: string; position: number }

export interface Snapshot { folders: Folder[]; files: KataFile[] }

const DECK_COLUMNS = 'id, activity_space_id, folder_id, name, deck, mix, chat, updated_at';

export function fileFromRow(row: DeckRow): KataFile {
  return {
    id: row.id,
    name: row.name,
    folderId: row.folder_id ?? '',
    deck: row.deck,
    mix: { ...{ selected: [], pins: {}, offset: 0 }, ...(row.mix as Partial<MixState>) } as MixState,
    chat: Array.isArray(row.chat) ? row.chat : [],
    updatedAt: Date.parse(row.updated_at) || Date.now(),
  };
}

// decks.deck / mix / chat are jsonb that only this file writes (rowFromFile)
// and reads (fileFromRow). The generated column type is `Json`; the Kata model
// types are the shape. The two crossings below are the only place that changes.
type DeckJson = Deck | MixState | ChatMessage[];
const jsonOf = (value: DeckJson): Json => value as unknown as Json;
export const deckRow = (row: Omit<TableRow<'decks'>, 'created_by' | 'updated_by' | 'artifact_folder_id'>): DeckRow => row as unknown as DeckRow;

export function rowFromFile(file: KataFile, spaceId: string) {
  return {
    id: file.id,
    activity_space_id: spaceId,
    folder_id: file.folderId || null,
    name: file.name.trim().slice(0, 200) || translate('Untitled deck'),
    deck: jsonOf(file.deck),
    mix: jsonOf(file.mix),
    chat: jsonOf(file.chat),
  };
}

/**
 * What to write to bring the server from `prev` to `next`. The store updates
 * immutably, so a file or folder that is the same object did not change. A
 * folder being open or closed is this viewer's, not the Space's.
 */
export function diffWorkspace(prev: Snapshot, next: Snapshot) {
  const prevFolders = new Map(prev.folders.map((f, i) => [f.id, { f, i }]));
  const nextFolderIds = new Set(next.folders.map((f) => f.id));
  const upsertFolders = next.folders
    .map((f, i) => ({ f, i }))
    .filter(({ f, i }) => { const p = prevFolders.get(f.id); return !p || p.f.name !== f.name || p.i !== i; });
  const deleteFolders = prev.folders.filter((f) => !nextFolderIds.has(f.id)).map((f) => f.id);
  const prevFiles = new Map(prev.files.map((f) => [f.id, f]));
  const nextFileIds = new Set(next.files.map((f) => f.id));
  const upsertFiles = next.files.filter((f) => prevFiles.get(f.id) !== f);
  const deleteFiles = prev.files.filter((f) => !nextFileIds.has(f.id)).map((f) => f.id);
  return { upsertFolders, deleteFolders, upsertFiles, deleteFiles };
}

const isEmpty = (d: ReturnType<typeof diffWorkspace>) =>
  !d.upsertFolders.length && !d.deleteFolders.length && !d.upsertFiles.length && !d.deleteFiles.length;

/**
 * The Space's folders as read just now, merged with this viewer's: folders
 * made here and not yet written stay, folders deleted here and not yet
 * written stay gone, and each keeps whether this viewer has it open.
 */
export function mergeFolders(remote: Folder[], local: Folder[], synced: Folder[]): Folder[] {
  const localById = new Map(local.map((f) => [f.id, f]));
  const syncedIds = new Set(synced.map((f) => f.id));
  const remoteIds = new Set(remote.map((f) => f.id));
  const kept = remote
    .filter((f) => localById.has(f.id) || !syncedIds.has(f.id))
    .map((f) => ({ ...f, open: localById.get(f.id)?.open ?? true }));
  const unsaved = local.filter((f) => !syncedIds.has(f.id) && !remoteIds.has(f.id));
  return [...kept, ...unsaved];
}

/** Postgres and Realtime spell a timestamp differently; compare what they mean. */
export function sameStamp(a: string | undefined | null, b: string | undefined | null) {
  if (!a || !b) return false;
  const norm = (s: string) => s.replace(' ', 'T').replace(/(Z|\+00(:?00)?)$/, '');
  return norm(a) === norm(b);
}

const replaceOrAdd = (files: KataFile[], file: KataFile) =>
  files.some((f) => f.id === file.id) ? files.map((f) => (f.id === file.id ? file : f)) : [...files, file];

const FLUSH_MS = 600;

interface Status { spaceId: string | null; ready: boolean; error: string | null }
let status: Status = { spaceId: null, ready: false, error: null };
const listeners = new Set<() => void>();
const publish = (next: Status) => { status = next; listeners.forEach((l) => l()); };

interface Session { spaceId: string; refs: number; stop: () => void }
let session: Session | null = null;
let pendingStop: ReturnType<typeof setTimeout> | null = null;

function start(spaceId: string): Session {
  let alive = true;
  let loaded = false;
  let synced: Snapshot = { folders: [], files: [] };
  // The server's updated_at for each deck, as we last wrote or read it.
  const stamps = new Map<string, string>();
  // Decks edited here and not yet written: a remote copy must not replace them.
  const dirty = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<void> = Promise.resolve();
  let unsubscribe = () => {};
  const enqueue = (step: () => Promise<void>) => { queue = queue.then(step).catch(() => {}); };
  const setError = (error: string | null) => { if (alive) publish({ spaceId, ready: loaded, error }); };
  const snapshot = (): Snapshot => { const st = useKata.getState(); return { folders: st.folders, files: st.files }; };

  // The deck someone else changed first: theirs becomes the version written
  // onto, and this viewer's changes are merged into it slide by slide. The
  // merge is held as an edit here, so the next write saves it on theirs.
  const mergeTheirs = async (id: string, nextSynced: Snapshot): Promise<Snapshot> => {
    const { data } = await supabase.from('decks').select(DECK_COLUMNS).eq('id', id).maybeSingle();
    dirty.delete(id);
    const name = useKata.getState().files.find((f) => f.id === id)?.name ?? '';
    if (data) {
      const row = deckRow(data);
      const theirs = fileFromRow(row);
      const base = synced.files.find((f) => f.id === id);
      const mine = useKata.getState().files.find((f) => f.id === id);
      const merged = base && mine ? mergeFiles(base, mine, theirs) : null;
      const next = merged && !sameFile(merged.file, theirs) ? merged.file : theirs;
      stamps.set(id, row.updated_at);
      // Theirs is what the server holds — saved before the store sees the
      // merge, so the store's listener counts the merge (and only it) as an edit.
      synced = { ...synced, files: replaceOrAdd(synced.files, theirs) };
      if (alive) {
        useKata.setState((s) => ({ files: replaceOrAdd(s.files, next) }));
        const clashes = merged?.clashes ?? [];
        if (clashes.length) {
          useKata.getState().notify(tx(`「${name}」は他の人も同時に変えました。両方が変えた ${clashes.length} ページは、あなたの変更を残しました`, `Someone else changed “${name}” at the same time. On the ${clashes.length} page(s) you both changed, yours was kept`));
        } else if (next === theirs) {
          useKata.getState().notify(tx(`「${name}」は他の人が先に変えたので、その版に合わせました`, `Someone else changed “${name}” first, so it now shows their version`));
        }
      }
      return { ...nextSynced, files: replaceOrAdd(nextSynced.files, theirs) };
    }
    stamps.delete(id);
    synced = { ...synced, files: synced.files.filter((f) => f.id !== id) };
    if (alive) {
      useKata.setState((s) => ({ files: s.files.filter((f) => f.id !== id), activeFileId: s.activeFileId === id ? null : s.activeFileId }));
      useKata.getState().notify(tx(`「${name}」は他の人が削除しました`, `Someone else deleted “${name}”`));
    }
    return { ...nextSynced, files: nextSynced.files.filter((f) => f.id !== id) };
  };

  const write = async (next: Snapshot) => {
    const diff = diffWorkspace(synced, next);
    if (isEmpty(diff)) return;
    try {
      if (diff.upsertFolders.length) {
        const { error } = await supabase.from('deck_folders').upsert(
          diff.upsertFolders.map(({ f, i }) => ({ id: f.id, activity_space_id: spaceId, name: f.name.trim().slice(0, 200) || translate('Folder'), position: i })));
        if (error) throw error;
      }
      // Pictures placed or imported since the last write go to storage first;
      // the row carries references only.
      const light = new Map<string, KataFile>();
      for (const f of diff.upsertFiles) {
        const deck = await externalizeDeck(f.deck, spaceId);
        light.set(f.id, deck === f.deck ? f : { ...f, deck });
      }
      const rowOf = (f: KataFile) => rowFromFile(light.get(f.id) ?? f, spaceId);
      const conflicts: string[] = [];
      const fresh = diff.upsertFiles.filter((f) => !stamps.has(f.id));
      if (fresh.length) {
        const { data, error } = await supabase.from('decks').insert(fresh.map(rowOf)).select('id, updated_at');
        if (error) throw error;
        for (const r of (data ?? []) as { id: string; updated_at: string }[]) stamps.set(r.id, r.updated_at);
      }
      for (const f of diff.upsertFiles.filter((x) => stamps.has(x.id) && !fresh.includes(x))) {
        const { data, error } = await supabase.from('decks').update(rowOf(f))
          .eq('id', f.id).eq('updated_at', stamps.get(f.id)!).select('updated_at');
        if (error) throw error;
        if (data?.length) stamps.set(f.id, (data[0] as { updated_at: string }).updated_at);
        else conflicts.push(f.id);
      }
      if (diff.deleteFiles.length) {
        const { error } = await supabase.from('decks').delete().eq('activity_space_id', spaceId).in('id', diff.deleteFiles);
        if (error) throw error;
        for (const id of diff.deleteFiles) stamps.delete(id);
      }
      if (diff.deleteFolders.length) {
        const { error } = await supabase.from('deck_folders').delete().eq('activity_space_id', spaceId).in('id', diff.deleteFolders);
        if (error) throw error;
      }
      let nextSynced = next;
      for (const id of conflicts) nextSynced = await mergeTheirs(id, nextSynced);
      // Written as they are now; a deck edited again meanwhile stays pending.
      const current = new Map(useKata.getState().files.map((f) => [f.id, f]));
      for (const f of diff.upsertFiles) if (!conflicts.includes(f.id) && (!alive || current.get(f.id) === f)) dirty.delete(f.id);
      // A deck whose pictures moved to storage is held here as written (the
      // lighter one) — saved before the store sees it, so it is not an edit.
      const moved = diff.upsertFiles.filter((f) => !conflicts.includes(f.id) && light.get(f.id) !== f && current.get(f.id) === f);
      if (moved.length) {
        const swap = (files: KataFile[]) => files.map((x) => (moved.includes(x) ? light.get(x.id)! : x));
        nextSynced = { ...nextSynced, files: swap(nextSynced.files) };
        synced = nextSynced;
        if (alive) useKata.setState((s) => ({ files: swap(s.files) }));
      }
      synced = nextSynced;
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : translate('Could not save the deck.'));
    }
  };

  // Read when the step runs, so it writes the latest; a step still queued when
  // the session stops must not read a store that now holds the next Space.
  const flush = () => { timer = null; enqueue(async () => { if (alive) await write(snapshot()); }); };

  // Another viewer's change to one deck: take it unless it is our own echo, or
  // the deck has edits here still to be written (the write will then find the
  // version moved on and keep theirs).
  const takeDeck = (id: string, stamp?: string) => enqueue(async () => {
    if (!alive || dirty.has(id) || sameStamp(stamp, stamps.get(id))) return;
    const here = useKata.getState().files.some((f) => f.id === id);
    if (!here && synced.files.some((f) => f.id === id)) return; // deleted here, not yet written
    const { data } = await supabase.from('decks').select(DECK_COLUMNS).eq('id', id).eq('activity_space_id', spaceId).maybeSingle();
    if (!data || !alive || dirty.has(id)) return;
    const row = deckRow(data);
    if (sameStamp(row.updated_at, stamps.get(id))) return;
    const file = fileFromRow(row);
    stamps.set(id, row.updated_at);
    synced = { ...synced, files: replaceOrAdd(synced.files, file) };
    useKata.setState((s) => ({ files: replaceOrAdd(s.files, file) }));
  });

  const dropDeck = (id: string) => enqueue(async () => {
    if (!alive || dirty.has(id) || !stamps.has(id)) return;
    stamps.delete(id);
    synced = { ...synced, files: synced.files.filter((f) => f.id !== id) };
    useKata.setState((s) => ({ files: s.files.filter((f) => f.id !== id), activeFileId: s.activeFileId === id ? null : s.activeFileId }));
  });

  const takeFolders = () => enqueue(async () => {
    if (!alive) return;
    const { data, error } = await supabase.from('deck_folders').select('id, activity_space_id, name, position').eq('activity_space_id', spaceId).order('position');
    if (error || !alive) return;
    const remote = ((data ?? []) as FolderRow[]).map((f) => ({ id: f.id, name: f.name, open: true }));
    const folders = mergeFolders(remote, useKata.getState().folders, synced.folders);
    synced = { ...synced, folders: remote };
    useKata.setState({ folders });
  });

  // The store shows this Space only. Keep the deck that was open if it is here too.
  const wanted = useKata.getState().activeFileId;
  useKata.setState({ folders: [], files: [], activeFileId: null, current: 0, history: {} });
  enqueue(async () => {
    const [folders, decks] = await Promise.all([
      supabase.from('deck_folders').select('id, activity_space_id, name, position').eq('activity_space_id', spaceId).order('position'),
      supabase.from('decks').select(DECK_COLUMNS).eq('activity_space_id', spaceId).order('updated_at', { ascending: false }),
    ]);
    if (!alive) return;
    if (folders.error || decks.error) { setError((folders.error ?? decks.error)!.message || translate('Could not load decks.')); return; }
    const rows = (decks.data ?? []).map(deckRow);
    for (const r of rows) stamps.set(r.id, r.updated_at);
    synced = {
      folders: ((folders.data ?? []) as FolderRow[]).map((f) => ({ id: f.id, name: f.name, open: true })),
      files: rows.map(fileFromRow),
    };
    const active = synced.files.find((f) => f.id === wanted)?.id ?? synced.files[0]?.id ?? null;
    useKata.setState({ folders: synced.folders, files: synced.files, activeFileId: active, current: 0 });
    unsubscribe = useKata.subscribe((s, prev) => {
      if (s.folders === prev.folders && s.files === prev.files) return;
      const before = new Map(prev.files.map((f) => [f.id, f]));
      const saved = new Map(synced.files.map((f) => [f.id, f]));
      for (const f of s.files) if (before.get(f.id) !== f && saved.get(f.id) !== f) dirty.add(f.id);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, FLUSH_MS);
    });
    loaded = true;
    setError(null);
  });

  // Others' changes are read by looking, not by a realtime subscription: the
  // decks' versions (id and updated_at only) once a minute while the page is
  // in front, and as soon as it comes back to the front. A changed version is
  // read whole (takeDeck); a deck gone from the list is dropped (dropDeck).
  const look = () => enqueue(async () => {
    if (!alive) return;
    const { data, error } = await supabase.from('decks').select('id, updated_at').eq('activity_space_id', spaceId);
    if (error || !alive) return;
    const remote = new Map(((data ?? []) as { id: string; updated_at: string }[]).map((r) => [r.id, r.updated_at]));
    for (const [id, stamp] of remote) if (!sameStamp(stamp, stamps.get(id))) takeDeck(id, stamp);
    for (const id of [...stamps.keys()]) if (!remote.has(id)) dropDeck(id);
    takeFolders();
  });
  const LOOK_EVERY_MS = 60_000;
  const lookIfShown = () => { if (document.visibilityState === 'visible') look(); };
  const looking = setInterval(lookIfShown, LOOK_EVERY_MS);
  document.addEventListener('visibilitychange', lookIfShown);

  return {
    spaceId,
    refs: 0,
    stop: () => {
      // Read the last edits now, before the next Space empties the store.
      const last = loaded ? snapshot() : null;
      if (timer) clearTimeout(timer);
      timer = null;
      alive = false;
      unsubscribe();
      clearInterval(looking);
      document.removeEventListener('visibilitychange', lookIfShown);
      if (last) enqueue(() => write(last));
    },
  };
}

function acquire(spaceId: string) {
  if (pendingStop) { clearTimeout(pendingStop); pendingStop = null; }
  if (session && session.spaceId !== spaceId) { session.stop(); session = null; }
  if (!session) {
    publish({ spaceId, ready: false, error: null });
    session = start(spaceId);
  }
  session.refs += 1;
}

function release(spaceId: string) {
  const held = session;
  if (!held || held.spaceId !== spaceId) return;
  held.refs -= 1;
  if (held.refs > 0) return;
  // A surface that remounts at once (a tab switch, a widget moving) keeps the session.
  pendingStop = setTimeout(() => {
    pendingStop = null;
    if (session !== held || held.refs > 0) return;
    held.stop();
    session = null;
    publish({ spaceId: null, ready: false, error: null });
  }, 0);
}

/** Whether the store holds the active Space's decks yet: before that, anything made in it would be replaced by the load. */
export const slidesReady = () => status.ready;

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const IDLE: Status = { spaceId: null, ready: false, error: null };

/** Whether the active Space's decks are loaded, for controls that make decks without holding the sync themselves. */
export function useSlidesReady() {
  return useSyncExternalStore(subscribe, () => status.ready, () => false);
}

/**
 * Keeps the editor's store and a Space's decks in step while any surface
 * holds it. Returns whether the Space has been read, and the last error
 * writing to it.
 */
export function useSlidesSync(spaceId: string | null): { ready: boolean; error: string | null } {
  useEffect(() => {
    if (!spaceId) return;
    acquire(spaceId);
    return () => release(spaceId);
  }, [spaceId]);
  const now = useSyncExternalStore(subscribe, () => status, () => IDLE);
  const mine = !!spaceId && now.spaceId === spaceId;
  return { ready: mine && now.ready, error: mine ? now.error : null };
}
