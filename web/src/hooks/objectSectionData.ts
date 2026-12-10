'use client';

import { translate } from '@/Function/i18n/I18nProvider';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import type { ObjectSection } from '@/types/database';
import { useQuery } from '@tanstack/react-query';

// ============================================
// Object sections — Asana's sections inside one Object
// ============================================
//
// A section is a named, ordered band of the Object's Elements. Which section
// an Element sits in is kept on its link to the Object (element_objects), so
// an Element living in several Objects has a section in each. Every Object
// starts with one section; while it has any, each of its Elements sits in
// one (the database files a new Element under the first).

export interface ObjectSectionsData {
  /** The Object's sections, in their order. */
  sections: ObjectSection[];
  /** Element id → the section it sits in here; absent / null = no section. */
  sectionOf: Record<string, string | null>;
}

const EMPTY: ObjectSectionsData = { sections: [], sectionOf: {} };
const PREFIX = ['object-sections'] as const;
const keyOf = (objectId: string) => [...PREFIX, objectId] as const;

async function fetchObjectSections(objectId: string): Promise<ObjectSectionsData> {
  const [sectionsRes, linksRes] = await Promise.all([
    supabase.from('object_sections').select('*').eq('object_id', objectId).order('order_index', { ascending: true }),
    supabase.from('element_objects').select('element_id, section_id').eq('object_id', objectId).not('section_id', 'is', null),
  ]);
  if (sectionsRes.error) throw sectionsRes.error;
  if (linksRes.error) throw linksRes.error;
  const sectionOf: Record<string, string | null> = {};
  for (const row of linksRes.data ?? []) sectionOf[row.element_id] = row.section_id;
  return { sections: (sectionsRes.data ?? []) as ObjectSection[], sectionOf };
}

/** The Object's sections and where each of its Elements is filed. */
export function useObjectSections(objectId: string | null | undefined) {
  const query = useQuery({
    queryKey: keyOf(objectId ?? ''),
    queryFn: () => fetchObjectSections(objectId as string),
    enabled: Boolean(objectId),
  });
  return {
    data: query.data ?? EMPTY,
    loading: Boolean(objectId) && query.isPending,
    error: (query.error as Error | null) ?? null,
  };
}

// ── Writes ────────────────────────────────────────────────
//
// The cache is patched first so the list moves at once, then the server's
// answer replaces the guess. On failure the snapshot comes back and the error
// is thrown to the caller. RLS hides rows the writer may not touch instead of
// refusing them, so updates and deletes ask for the rows back: a write that
// matched nothing is a refusal, not a success.

async function patch(objectId: string, change: (d: ObjectSectionsData) => ObjectSectionsData): Promise<ObjectSectionsData | undefined> {
  const qc = getQueryClient();
  await qc.cancelQueries({ queryKey: keyOf(objectId) });
  const before = qc.getQueryData<ObjectSectionsData>(keyOf(objectId));
  qc.setQueryData<ObjectSectionsData>(keyOf(objectId), change(before ?? EMPTY));
  return before;
}

function settle(objectId: string, restoreTo?: ObjectSectionsData | null) {
  const qc = getQueryClient();
  if (restoreTo !== null) qc.setQueryData(keyOf(objectId), restoreTo);
  void qc.invalidateQueries({ queryKey: keyOf(objectId) });
}

function notAllowed(): Error {
  return new Error(translate('You do not have permission to change the sections of this Object.'));
}

const byOrder = (a: ObjectSection, b: ObjectSection) => a.order_index - b.order_index;

/** Add a section at the end of the Object's sections. */
export async function createObjectSection(objectId: string, name: string): Promise<ObjectSection> {
  const qc = getQueryClient();
  const current = qc.getQueryData<ObjectSectionsData>(keyOf(objectId)) ?? EMPTY;
  const order_index = current.sections.reduce((max, s) => Math.max(max, s.order_index), 0) + 1;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const draft: ObjectSection = { id, object_id: objectId, name, order_index, created_by: null, created_at: now, updated_at: now };
  const before = await patch(objectId, d => ({ ...d, sections: [...d.sections, draft].sort(byOrder) }));
  const { data, error } = await supabase
    .from('object_sections')
    .insert({ id, object_id: objectId, name, order_index })
    .select()
    .single();
  if (error) {
    settle(objectId, before);
    throw error.code === '42501' ? notAllowed() : error;
  }
  settle(objectId, null);
  return data as ObjectSection;
}

export async function renameObjectSection(section: Pick<ObjectSection, 'id' | 'object_id'>, name: string): Promise<void> {
  const before = await patch(section.object_id, d => ({
    ...d, sections: d.sections.map(s => (s.id === section.id ? { ...s, name } : s)),
  }));
  const { data, error } = await supabase
    .from('object_sections')
    .update({ name, updated_at: new Date().toISOString() })
    .eq('id', section.id)
    .select('id');
  if (error || !data || data.length === 0) {
    settle(section.object_id, before);
    throw error ?? notAllowed();
  }
  settle(section.object_id, null);
}

/** Delete a section. Its Elements move to the first of the Object's other
 *  sections (the database moves them); with none left they stay in the
 *  Object outside any section. */
export async function deleteObjectSection(section: Pick<ObjectSection, 'id' | 'object_id'>): Promise<void> {
  const before = await patch(section.object_id, d => {
    const sections = d.sections.filter(s => s.id !== section.id);
    const next = sections[0]?.id ?? null;
    return {
      sections,
      sectionOf: Object.fromEntries(Object.entries(d.sectionOf).map(([el, sid]) => [el, sid === section.id ? next : sid])),
    };
  });
  const { data, error } = await supabase
    .from('object_sections')
    .delete()
    .eq('id', section.id)
    .select('id');
  if (error || !data || data.length === 0) {
    settle(section.object_id, before);
    throw error ?? notAllowed();
  }
  settle(section.object_id, null);
}

/** Save the sections' order as given (numbered from 1). */
export async function reorderObjectSections(objectId: string, orderedIds: string[]): Promise<void> {
  const rank = new Map(orderedIds.map((id, i) => [id, i + 1]));
  const before = await patch(objectId, d => ({
    ...d,
    sections: d.sections.map(s => ({ ...s, order_index: rank.get(s.id) ?? s.order_index })).sort(byOrder),
  }));
  const results = await Promise.all(orderedIds.map((id, i) =>
    supabase.from('object_sections').update({ order_index: i + 1 }).eq('id', id).select('id')));
  const failed = results.find(r => r.error || !r.data || r.data.length === 0);
  if (failed) {
    settle(objectId, before);
    throw failed.error ?? notAllowed();
  }
  settle(objectId, null);
}

/** File Elements under a section of this Object. */
export async function moveElementsToSection(objectId: string, elementIds: string[], sectionId: string): Promise<void> {
  if (elementIds.length === 0) return;
  const before = await patch(objectId, d => {
    const sectionOf = { ...d.sectionOf };
    for (const id of elementIds) sectionOf[id] = sectionId;
    return { ...d, sectionOf };
  });
  const { data, error } = await supabase
    .from('element_objects')
    .update({ section_id: sectionId })
    .eq('object_id', objectId)
    .in('element_id', elementIds)
    .select('element_id');
  if (error || !data || data.length === 0) {
    settle(objectId, before);
    throw error ?? notAllowed();
  }
  settle(objectId, null);
}
