'use client';

import { supabase } from '@/lib/supabase';
import type { WorkElement } from '@/AIP/ai/aiWorkModel';

// The Elements a sidebar work tree needs: the roots a person's
// requests touched, and what hangs under them, a few levels down.

const COLUMNS = 'id,title,status,status_id,parent_id,progress,object_id';

export async function fetchWorkElements(rootIds: string[]): Promise<WorkElement[]> {
  const seen = new Map<string, WorkElement>();
  let frontier = rootIds;
  for (let depth = 0; depth < 4 && frontier.length; depth++) {
    const { data, error } = depth === 0
      ? await supabase.from('elements').select(COLUMNS).in('id', frontier)
      : await supabase.from('elements').select(COLUMNS).in('parent_id', frontier)
        .order('order_index', { ascending: true, nullsFirst: false });
    if (error) throw error;
    const rows = (data ?? []) as unknown as WorkElement[];
    frontier = rows.filter((r) => !seen.has(r.id)).map((r) => r.id);
    for (const r of rows) seen.set(r.id, r);
  }
  return [...seen.values()];
}

