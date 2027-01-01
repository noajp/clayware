import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { approvalRefs, isRecordId, type ApprovalCall, type ApprovalRecord, type ApprovalRecords } from '@/Function/shared/approvalChange';

// The Objects, Elements and Workers a waiting approval names, read so its card
// can say them by name with the values that would change. RLS decides what
// comes back; a record the viewer cannot read is simply missing, and the card
// falls back to the call's own fields.

const OBJECT_COLUMNS = 'id, name, prefix, description, start_date, due_date, icon, color, type, lead_id';
const ELEMENT_COLUMNS = 'id, display_id, title, description, status, type, start_date, due_date, estimated_hours, progress, labels, object_id';

async function rows(table: 'objects' | 'elements', columns: string, by: string, ids: string[]): Promise<Record<string, unknown>[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase.from(table).select(columns).in(by, ids);
  if (error) throw error;
  return (data ?? []) as unknown as Record<string, unknown>[];
}

async function readRecords(calls: readonly ApprovalCall[]): Promise<ApprovalRecords> {
  const refs = approvalRefs(calls);
  const [objects, byId, byNumber, workers] = await Promise.all([
    rows('objects', OBJECT_COLUMNS, 'id', refs.objects.filter(isRecordId)),
    rows('elements', ELEMENT_COLUMNS, 'id', refs.elements.filter(isRecordId)),
    rows('elements', ELEMENT_COLUMNS, 'display_id', refs.elements.filter((id) => !isRecordId(id))),
    refs.workers.length
      ? supabase.from('workers').select('id, name').in('id', refs.workers).then(({ data, error }) => { if (error) throw error; return data ?? []; })
      : Promise.resolve([]),
  ]);
  // A number two Spaces both use names no one record.
  const numbers = byNumber.map((r) => r.display_id);
  const clear = byNumber.filter((r) => numbers.filter((n) => n === r.display_id).length === 1);
  const records: ApprovalRecord[] = [
    ...objects.map((r) => ({ kind: 'object' as const, id: String(r.id), name: String(r.name ?? ''), values: r })),
    ...[...byId, ...clear].map((r) => ({ kind: 'element' as const, id: String(r.id), displayId: r.display_id as string | null, name: String(r.title ?? ''), values: r })),
  ];
  return { records, workers: Object.fromEntries(workers.map((w) => [w.id, w.name])) };
}

/** Null while reading, or when the calls name no record of Clayware's. */
export function useApprovalRecords(actionId: string, calls: readonly ApprovalCall[]): { data: ApprovalRecords | null; loading: boolean } {
  const refs = approvalRefs(calls);
  const named = refs.objects.length + refs.elements.length > 0;
  const query = useQuery({
    queryKey: ['approval-records', actionId],
    queryFn: () => readRecords(calls),
    enabled: named,
    staleTime: 15_000,
    retry: 1,
  });
  return { data: query.data ?? null, loading: named && query.isPending };
}
