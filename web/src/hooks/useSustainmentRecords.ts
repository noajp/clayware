'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
      const append = () => supabase.rpc('append_sustainment_records', {
        p_function_id: functionId, p_records: [record] as unknown as Json, p_agent: 'Clayware',
      });
      let { error } = await append();
      // A type whose rules hold its confirmations: the server works the
      // claim's rules out again against the ledger as it stands and
      // records the check (clayware-api checkSustainmentConfirmation),
      // which the database reads; nothing the page sends counts. A record
      // that came in between makes it check once more.
      for (let attempt = 0; error && action === 'confirm' && HELD.test(error.message ?? '') && attempt < 3; attempt++) {
        const check = await confirmationCheck(id);
        if (check.reason) throw Object.assign(new Error('The claim could not be checked against the rules that hold its confirmation.'), { reason: check.reason });
        if (!check.confirmable) throw Object.assign(new Error('The claim breaks a rule that holds its confirmation.'), { rules: check.rules });
        ({ error } = await append());
      }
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
      // Only the session and the body: the API answers the headers it lists
      // for its outside callers (clayware-api's CORS), not every header
      // functions.invoke adds.
      const { data: auth } = await supabase.auth.getSession();
      const token = auth.session?.access_token;
      if (!token) throw new Error('Sign in again to read a file.');
      const res = await fetch(`${supabaseProjectUrl}/functions/v1/clayware-api/sustainment-functions/${functionId}/intake-file`, {
        method: 'POST',
        // Named, so the record and the next step's notice say the app read
        // it ("Clayware (API)"), as its confirm and cancel do.
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Clayware-Client': 'Clayware' },
        body: JSON.stringify({ intake, base64, name: file.name, ...(file.type ? { mimeType: file.type } : {}) }),
      });
      const body = (await res.json().catch(() => null)) as { data?: { id?: string | null }; error?: { message?: string } } | null;
      if (!res.ok) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
      return body?.data ?? null;
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  return {
    rows: on ? query.data ?? EMPTY : EMPTY,
    loading: on && query.isLoading,
    error: query.error,
    confirm: (id: string) => act.mutateAsync({ action: 'confirm', id }),
    cancel: (id: string, note?: string) => act.mutateAsync({ action: 'reverse', id, note }),
    busy: act.isPending,
    readFile: (intake: string, file: File) => read.mutateAsync({ intake, file }),
    reading: read.isPending,
  };
}

/** The database's refusals of a confirmation held by a rule
 *  (…_sustainment_confirm_holds.sql): not worked out again against the
 *  ledger it goes into, or a check that says a rule is broken. Either way
 *  the server checks it again, which also names the rule. */
const HELD = /not checked against the rules that hold|breaks a rule that holds/;

/** The server's check of a claim against the rules that hold its
 *  confirmation; `rules` names the ones it breaks or could not work out,
 *  `reason` says why the claim could not be worked out again at all. */
async function confirmationCheck(id: string): Promise<{ confirmable: boolean; rules: string; reason?: string }> {
  const { data: auth } = await supabase.auth.getSession();
  const token = auth.session?.access_token;
  if (!token) throw new Error('Sign in again to confirm.');
  const res = await fetch(`${supabaseProjectUrl}/functions/v1/clayware-api/sustainment-records/${id}/confirmation`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Clayware-Client': 'Clayware' },
  });
  type Named = { rule?: string; label?: string };
  const body = (await res.json().catch(() => null)) as { data?: { confirmable?: boolean; reason?: string; broken?: Named[]; unevaluated?: Named[] }; error?: { message?: string } } | null;
  if (!res.ok || !body?.data) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  const named = [...(body.data.broken ?? []), ...(body.data.unevaluated ?? [])].map((r) => r.label || r.rule).filter(Boolean);
  return { confirmable: body.data.confirmable === true, rules: [...new Set(named)].join(', '), ...(body.data.reason ? { reason: body.data.reason } : {}) };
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
