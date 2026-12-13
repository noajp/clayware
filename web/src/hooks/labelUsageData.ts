'use client';

import type { LabelUsageRow } from '@/Function/settings/work/labelCatalog';
import { selectIn } from '@/hooks/chunkedIn';
import { readAllPages } from '@/hooks/readAllPages';
import { supabase } from '@/lib/supabase';

const toLabelList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** The Space's Elements that carry labels — the usage half of the label
 *  catalogue (space_settings.label_colors is the colour half). Elements are
 *  reached through element_objects or the primary elements.object_id; one in
 *  several Objects comes once. */
export async function fetchLabelUsage(spaceId: string): Promise<LabelUsageRow[]> {
  const objects = await readAllPages<{ id: string }>('Space Objects', (from, to) => supabase
    .from('objects').select('id', { count: 'exact' }).eq('activity_space_id', spaceId).order('id').range(from, to), (row) => row.id);
  const objectIds = objects.map((o) => o.id);
  if (objectIds.length === 0) return [];
  const [links, direct] = await Promise.all([
    selectIn(objectIds, (chunk) => supabase.from('element_objects').select('element_id').in('object_id', chunk)),
    selectIn(objectIds, (chunk) => supabase.from('elements').select('id, labels').in('object_id', chunk)),
  ]);
  const labelsOf = new Map(direct.map((r) => [r.id, toLabelList(r.labels)]));
  // Elements reached only through the junction still need their labels.
  const unread = [...new Set(links.map((r) => r.element_id))].filter((id) => !labelsOf.has(id));
  const rest = await selectIn(unread, (chunk) => supabase.from('elements').select('id, labels').in('id', chunk));
  for (const r of rest) labelsOf.set(r.id, toLabelList(r.labels));
  return [...labelsOf].flatMap(([id, labels]) => (labels.length > 0 ? [{ id, labels }] : []));
}
