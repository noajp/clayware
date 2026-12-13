'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isMissingTable } from '@/hooks/useSustainments';
import type { LedgerRow } from '@/Function/sustainment/ledger';
import { supabase, supabaseProjectUrl } from '@/lib/supabase';
import { useCurrentUserId } from '@/providers/authContext';
import type { Json } from '@/types/supabase';

// A published function's ledger (supabase/migrations/…_sustainment_records.sql):
// every record, in the order recorded, and the two things a person does to
// a claim from the screen — confirm it, or cancel it. Both go through
// append_sustainment_records, the one way records are written, so the
// database's checks (a claim is confirmed once per step of its type's
// approval, only by the people that step names, never after it was
// cancelled) hold here as for the tools; the record says a person did it.

// Every column, so a column the ledger gains (a confirmation's step) is read
// once the database has it, and the screen keeps working while it does not.
const SELECT = '*';
const EMPTY: LedgerRow[] = [];

async function fetchRecords(functionId: string, signal?: AbortSignal): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = [];
  // In the order recorded, page after page until one comes back empty: the
  // server may cap a page below what is asked, so a short page is not the end.
  for (let from = 0; ; ) {
    let query = supabase.from('sustainment_records').select(SELECT)
      .eq('function_id', functionId).order('seq', { ascending: true }).range(from, from + 999);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) {
      if (isMissingTable(error)) return [];
      throw error;
    }
    if (!data || data.length === 0) return rows;
    rows.push(...(data as unknown as LedgerRow[]));
    from += data.length;
  }
}

export function useSustainmentRecords(functionId: string | null, enabled = true) {
  const userId = useCurrentUserId();
  const on = Boolean(userId && functionId && enabled);
  const qc = useQueryClient();
  const key = ['sustainment-records', userId, functionId] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchRecords(functionId!, signal),
    enabled: on,
    staleTime: 15_000,
  });

  const act = useMutation({
    meta: { silent: true },
    mutationFn: async ({ action, id, note }: { action: 'confirm' | 'reverse'; id: string; note?: string }) => {
      if (!functionId) throw new Error('No function is open.');
      const record: Record<string, string> = { action, target_id: id, source: 'person' };
      if (note?.trim()) record.note = note.trim();
      const { error } = await supabase.rpc('append_sustainment_records', {
        p_function_id: functionId, p_records: [record] as unknown as Json, p_agent: 'Clayware',
      });
      if (error) throw error;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  // A file that arrived, read by the Sustainment's own AI into one claim:
  // the same route the tools and the CLI take (clayware-api
  // ingestSustainmentFile), so the reading, its budget and its checks are
  // the server's, never the page's.
  const read = useMutation({
    meta: { silent: true },
    mutationFn: async ({ intake, file }: { intake: string; file: File }) => {
      if (!functionId) throw new Error('No function is open.');
      if (file.size > MAX_FILE_BYTES) throw new Error('The file is too large to read here (3 MB at most).');
      const base64 = await fileBase64(file);
      return await callApi('POST', `/sustainment-functions/${functionId}/intake-file`,
        { intake, base64, name: file.name, ...(file.type ? { mimeType: file.type } : {}) }) as { id?: string | null } | null;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  // What a person writes on the screens goes through the route the tools
  // take (assertSustainmentRecord, correctSustainmentRecord), so the rules
  // fill and check it, references and matches are checked, and what may not
  // go in is refused, wherever it was written. A record nobody has to
  // approve is confirmed with it: the person who writes it stands behind it.
  const write = useMutation({
    meta: { silent: true },
    mutationFn: async ({ id, typeKey, fields, note, confirm }: RecordWrite) => {
      if (!functionId) throw new Error('No function is open.');
      const body = { ...(id ? {} : { typeKey }), fields, ...(note?.trim() ? { note: note.trim() } : {}) };
      const done = await callApi('POST', id ? `/sustainment-records/${id}/correct` : `/sustainment-functions/${functionId}/records`, body) as { ids?: string[] } | null;
      // A correction may go in as two records, the reversal and the new claim.
      const written = done?.ids?.[done.ids.length - 1] ?? null;
      if (!confirm || !written) return { id: written, left: null };
      const { error } = await supabase.rpc('append_sustainment_records', {
        p_function_id: functionId, p_records: [{ action: 'confirm', target_id: written, source: 'person' }] as unknown as Json, p_agent: 'Clayware',
      });
      // It is in the ledger either way: a refused confirmation leaves it waiting.
      return { id: written, left: error ?? null };
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  const ingest = useMutation({
    meta: { silent: true },
    mutationFn: async ({ intake, file }: { intake: string; file: File }) => {
      if (!functionId) throw new Error('No function is open.');
      if (file.size > MAX_FILE_BYTES) throw new Error('The file is too large to read here (3 MB at most).');
      return await callApi('POST', `/sustainment-functions/${functionId}/intake`, { intake, csv: await file.text(), note: file.name }) as { inserted?: number; skipped?: number } | null;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  return {
    rows: on ? query.data ?? EMPTY : EMPTY,
    loading: on && query.isLoading,
    error: query.error,
    reload: () => { void query.refetch(); },
    confirm: (id: string) => act.mutateAsync({ action: 'confirm', id }),
    cancel: (id: string, note?: string) => act.mutateAsync({ action: 'reverse', id, note }),
    busy: act.isPending,
    readFile: (intake: string, file: File) => read.mutateAsync({ intake, file }),
    reading: read.isPending,
    write: (input: RecordWrite) => write.mutateAsync(input),
    writing: write.isPending,
    ingest: (intake: string, file: File) => ingest.mutateAsync({ intake, file }),
    ingesting: ingest.isPending,
  };
}

/** A record written on the screens: a new one of a type, or (with `id`) what
 *  a correction changes, null for a field cleared. */
export interface RecordWrite {
  id?: string;
  typeKey: string;
  fields: Record<string, unknown>;
  note?: string;
  /** Confirm it too: its type has no approval to wait for. */
  confirm: boolean;
}

/** A view's rows as the ledger works them out for a day. */
export interface SustainmentProjection {
  day: string;
  rows: { id: string; stage: string; columns: Record<string, unknown>; unevaluated?: Record<string, string> }[];
  sums: Record<string, { amount: string; currency?: string; unit?: string }[]>;
  undecided: { id: string; reason: string }[];
}

/** One view of a published function, worked out by the same route the tools
 *  read it through. `version` is the ledger's last record on screen, so a
 *  record that comes in works it out again. */
export function useSustainmentProjection(functionId: string | null, view: string | null, opts: { day: string; params: Record<string, string>; version: number; enabled?: boolean }) {
  const userId = useCurrentUserId();
  const on = Boolean(userId && functionId && view && (opts.enabled ?? true));
  const query = useQuery({
    queryKey: ['sustainment-projection', userId, functionId, view, opts.day, opts.params, opts.version],
    enabled: on,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({ view: view!, day: opts.day });
      if (Object.keys(opts.params).length) q.set('params', JSON.stringify(opts.params));
      const data = await callApi('GET', `/sustainment-functions/${functionId}/projection?${q}`, undefined, signal) as { view?: SustainmentProjection } | null;
      return data?.view ?? null;
    },
  });
  return { data: on ? query.data ?? null : null, loading: on && query.isLoading, error: query.error };
}

/** A view as its export writes it. */
export async function readSustainmentExport(functionId: string, view: string, day: string, params: Record<string, string>): Promise<string> {
  const q = new URLSearchParams({ view, day, format: 'csv' });
  if (Object.keys(params).length) q.set('params', JSON.stringify(params));
  const data = await callApi('GET', `/sustainment-functions/${functionId}/projection?${q}`) as { csv?: string } | null;
  return data?.csv ?? '';
}

/** The API the tools are served from (clayware-api), as the signed-in person. */
export async function callApi(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> {
  // Only the session and the body: the API answers the headers it lists for
  // its outside callers (clayware-api's CORS), not every header
  // functions.invoke adds.
  const { data: auth } = await supabase.auth.getSession();
  const token = auth.session?.access_token;
  if (!token) throw new Error('Sign in again to go on.');
  const res = await fetch(`${supabaseProjectUrl}/functions/v1/clayware-api${path}`, {
    method,
    // Named, so the record says the app's own screens wrote it.
    headers: { Authorization: `Bearer ${token}`, 'X-Clayware-Client': 'Clayware', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  });
  const answer = (await res.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
  if (!res.ok) throw new Error(answer?.error?.message ?? `HTTP ${res.status}`);
  return answer?.data ?? null;
}

/** A request body of base64 grows by a third; the function gateway takes
 *  about 4.5 MB, so a file stays under 3 MB. */
const MAX_FILE_BYTES = 3 * 1024 * 1024;

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Which function and Sustainment a record belongs to: the Inbox knows a
 *  claim only by its id. Null while unknown or when the record is not one
 *  the person can see. */
export function useSustainmentRecordHome(recordId: string | null) {
  const userId = useCurrentUserId();
  const query = useQuery({
    queryKey: ['sustainment-record-home', userId, recordId],
    enabled: Boolean(userId && recordId),
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from('sustainment_records').select('function_id, sustainment_id, activity_space_id')
        .eq('id', recordId!).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return (data as { function_id: string; sustainment_id: string; activity_space_id: string } | null) ?? null;
    },
  });
  return { home: query.data ?? null, loading: query.isLoading, error: query.error };
}
