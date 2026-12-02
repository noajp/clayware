'use client';

import { selectIn } from '@/hooks/chunkedIn';
import { getQueryClient } from '@/lib/queryClient';
import { supabase } from '@/lib/supabase';
import { translate } from '@/Function/i18n/I18nProvider';
import type { ElementTemplate, ElementTemplateInsert, ElementTemplateUpdate } from '@/types/database';
import { useQuery } from '@tanstack/react-query';
import { byDomainOrder, isNotThereYet, mergeTemplates } from '@/Function/settings/spaceCatalog';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';


// ============================================
// Element Templates (Settings > Elements > Templates, el_QLT-029)
// The Space's saved Element shapes. RLS: its members read (and use, from
// QuickAdd); its owners author.
// ============================================

const toStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function parseElementTemplate(row: Record<string, unknown>): ElementTemplate {
  return {
    id: row.id as string,
    activity_space_id: (row.activity_space_id as string | null | undefined) ?? null,
    domain_id: (row.domain_id as string | null) ?? null,
    name: row.name as string,
    type: (row.type as string | null) ?? null,
    status: (row.status as ElementTemplate['status']) ?? null,
    priority: (row.priority as ElementTemplate['priority']) ?? null,
    labels: toStringArray(row.labels),
    assignee_worker_ids: toStringArray(row.assignee_worker_ids),
    description: (row.description as string | null) ?? null,
    estimated_hours: (row.estimated_hours as number | null) ?? null,
    order_index: (row.order_index as number) ?? 0,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

async function fetchElementTemplates(spaceId: string): Promise<ElementTemplate[]> {
  const { data, error } = await supabase
    .from('element_templates')
    .select('*')
    .eq('activity_space_id', spaceId)
    .order('order_index')
    .order('name');
  if (!error) return ((data ?? []) as Record<string, unknown>[]).map(parseElementTemplate);
  if (!isNotThereYet(error)) throw error;
  // Until the database has the column: those the Space's Domains hold.
  const domains = await supabase.from('domains').select('id, order_index, created_at').eq('activity_space_id', spaceId);
  if (domains.error) throw domains.error;
  const ids = [...domains.data].sort(byDomainOrder).map((d) => d.id);
  const rows = await selectIn(ids, (chunk) => supabase.from('element_templates').select('*').in('domain_id', chunk));
  return mergeTemplates((rows as Record<string, unknown>[]).map(parseElementTemplate), ids);
}

// A Settings-page edit reaches every mounted reader (a QuickAdd popup that
// just hasn't remounted).
const ELEMENT_TEMPLATES_CHANGED_EVENT = 'clayware:element-templates-changed';
function notifyElementTemplatesChanged() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ELEMENT_TEMPLATES_CHANGED_EVENT));
}

export async function createElementTemplate(input: ElementTemplateInsert): Promise<ElementTemplate> {
  const { data, error } = await supabase
    .from('element_templates')
    .insert(input)
    .select('*')
    .single();
  if (error) throw error;
  notifyElementTemplatesChanged();
  return parseElementTemplate(data as Record<string, unknown>);
}

export async function updateElementTemplate(id: string, updates: ElementTemplateUpdate): Promise<ElementTemplate> {
  const { data, error } = await supabase
    .from('element_templates')
    .update(updates)
    .eq('id', id)
    .select('*');
  if (error) throw error;
  // RLS-blocked update: PostgREST answers with an empty success, not an
  // error, when the row exists but the actor isn't an owner of its
  // Space — a Settings page must not read that as saved.
  if (!data || data.length === 0) {
    throw new Error(translate('Couldn’t save — you may not have owner or admin access.'));
  }
  notifyElementTemplatesChanged();
  return parseElementTemplate(data[0] as Record<string, unknown>);
}

export async function deleteElementTemplate(id: string): Promise<void> {
  const { data, error } = await supabase
    .from('element_templates')
    .delete()
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error(translate('Couldn’t delete — you may not have owner or admin access.'));
  }
  notifyElementTemplatesChanged();
}

const ELEMENT_TEMPLATES_QUERY_PREFIX = ['element-templates'] as const;
const EMPTY_TEMPLATES: ElementTemplate[] = [];

// Template edits broadcast ELEMENT_TEMPLATES_CHANGED_EVENT (notifyElementTemplatesChanged
// above); one module-level listener invalidates every mounted reader.
if (typeof window !== 'undefined') {
  window.addEventListener(ELEMENT_TEMPLATES_CHANGED_EVENT, () => {
    void getQueryClient().invalidateQueries({ queryKey: ELEMENT_TEMPLATES_QUERY_PREFIX });
  });
}

export function useSpaceElementTemplates(spaceId: string | null) {
  const query = useQuery({
    queryKey: [...ELEMENT_TEMPLATES_QUERY_PREFIX, spaceId],
    queryFn: () => fetchElementTemplates(spaceId!),
    enabled: !!spaceId,
  });
  return {
    templates: query.data ?? EMPTY_TEMPLATES,
    loading: !!spaceId && query.isPending,
    error: (query.error as Error | null) ?? null,
  };
}

/** A Space's templates: the open one's unless another is named. */
export function useElementTemplates(of?: string | null) {
  const activeSpaceId = useActiveSpaceId();
  const { templates } = useSpaceElementTemplates(of ?? activeSpaceId);
  return { templates };
}
