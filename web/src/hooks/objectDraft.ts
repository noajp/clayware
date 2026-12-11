import { supabase } from '@/lib/supabase';
import { getActiveSpaceId } from '@/Function/space/activeSpaceStore';
import type { Brief } from '@/types/notes';

export interface ObjectDraftElement {
  title: string;
  description?: string;
}

export interface ObjectDraft {
  name: string;
  description: string;
  color?: string;
  elements: ObjectDraftElement[];
}

// Calls the draft-object Edge Function and returns an Clayware Object +
// Elements proposal derived from the Brief's structured content.
export async function draftObjectFromBrief(brief: Brief): Promise<ObjectDraft> {
  const body = {
    title: brief.title,
    overview: brief.structured?.overview,
    summary: brief.summary,
    decisions: brief.structured?.decisions,
    action_items: brief.structured?.action_items,
    spaceId: getActiveSpaceId(),
  };
  const { data, error } = await supabase.functions.invoke('draft-object', { body });
  if (error) throw error;
  const result = data as {
    name?: string;
    description?: string;
    color?: string | null;
    elements?: Array<{ title?: string; description?: string | null }>;
    error?: string;
  };
  if (result.error) throw new Error(result.error);

  const elements: ObjectDraftElement[] = (result.elements ?? [])
    .filter((e): e is { title: string; description?: string | null } => !!e?.title)
    .map((e) => ({
      title: e.title,
      description: e.description ?? undefined,
    }));

  // Fallback: when the AI draft returns 0 elements but the Brief
  // does have action items (e.g. token-truncated tool_use response),
  // map the action items directly so the user isn't left with an
  // empty Object proposal. Also fall back to decisions if both are
  // empty but decisions exist (some Briefs only have decisions).
  const sourceItems =
    elements.length === 0
      ? (brief.structured?.action_items?.length
          ? brief.structured.action_items
          : (brief.structured?.decisions ?? []).map((d) => ({
              title: d.title,
              owner: undefined,
              due: undefined,
            })))
      : [];
  const fallbackElements: ObjectDraftElement[] = sourceItems
    .filter((a) => a?.title)
    .map((a) => {
      const owner = (a as { owner?: string }).owner;
      const due = (a as { due?: string }).due;
      const meta = [owner, due].filter(Boolean).join(' / ');
      return {
        title: a.title!,
        description: meta || undefined,
      };
    });

  const finalElements = elements.length > 0 ? elements : fallbackElements;

  return {
    name: result.name ?? '',
    description: result.description ?? '',
    color: result.color ?? undefined,
    elements: finalElements,
  };
}

