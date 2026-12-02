import { supabase } from '@/lib/supabase';
import { onlyActiveObjects } from '@/Function/shared/objectArchive';

// Data for Discover (Frame/DiscoverModal): the open Space's Objects the user
// can see but has not joined, and joining them.

export interface DiscoverableObject {
  id: string;
  name: string;
}

/** The Space's visible (active) Objects the user is not a member of. */
export async function fetchDiscoverable(userId: string, spaceId: string): Promise<DiscoverableObject[]> {
  const [mine, all] = await Promise.all([
    supabase.from('object_members').select('object_id').eq('user_id', userId),
    // Archived Objects are not offered to join.
    onlyActiveObjects(supabase.from('objects').select('id, name, home:domains!objects_domain_id_fkey!inner(activity_space_id)'))
      .eq('home.activity_space_id', spaceId).order('created_at'),
  ]);
  for (const r of [mine, all]) if (r.error) throw r.error;
  const joined = new Set((mine.data ?? []).map((r) => r.object_id as string));
  return ((all.data ?? []) as { id: string; name: string }[])
    .filter((o) => !joined.has(o.id))
    .map((o) => ({ id: o.id, name: o.name }));
}

/** Joins an Object as a member; throws when refused. */
export async function joinObject(userId: string, objectId: string): Promise<void> {
  const { error } = await supabase.from('object_members')
    .insert({ object_id: objectId, user_id: userId, role: 'member' }).select('object_id').single();
  if (error) throw error;
}
