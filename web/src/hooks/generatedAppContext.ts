import { supabase } from '@/lib/supabase';
import { isNotThereYet } from '@/Function/settings/spaceCatalog';
import { readAllIn, readAllPages } from './readAllPages';
import type { ClaywareObject, Element, Portfolio, Intent, IntentBinding, Phase } from '@/types/database';

export interface AppContextSnapshot {
  version: 1;
  fetchedAt: string;
  object: Pick<ClaywareObject, 'id' | 'name' | 'description' | 'start_date' | 'due_date'>;
  elements: Pick<Element, 'id' | 'display_id' | 'title' | 'description' | 'status' | 'progress' | 'start_date' | 'due_date' | 'phase_id' | 'is_approval' | 'approval_state'>[];
  initiatives: Pick<Portfolio, 'id' | 'name' | 'description' | 'status'>[];
  intents: (Pick<Intent, 'id' | 'parent_intent_id' | 'kind' | 'title' | 'subtitle' | 'status' | 'target_value' | 'actual_value' | 'unit' | 'direction' | 'measured_at' | 'horizon' | 'superseded_by_intent_id'> & { strategy_id: Intent['portfolio_id'] })[];
  bindings: Pick<IntentBinding, 'intent_id' | 'target_type' | 'target_id' | 'relationship_type'>[];
  /** Always empty: apps already written read it. */
  domains: never[];
  phases: Pick<Phase, 'id' | 'name' | 'start_date' | 'end_date'>[];
}
/** No caller-supplied entity IDs: the host closes over the placement. Every read
 * uses the signed-in client/RLS, not cached explorer data or a service key. */
type AppIntent = AppContextSnapshot['intents'][number];
type IntentRow = Omit<AppIntent, 'strategy_id'> & { portfolio_id: AppIntent['strategy_id'] };
const INTENT_COLUMNS = 'id,portfolio_id,parent_intent_id,kind,title,subtitle,status,target_value,actual_value,unit,direction,measured_at,horizon,superseded_by_intent_id';
/** A generated app reads an intent's Portfolio as `strategy_id`, the name its
 *  code is written against, and the Space's Portfolio links the same way. */
const appIntent = ({ portfolio_id, ...rest }: IntentRow): AppIntent => ({ ...rest, strategy_id: portfolio_id });

export async function readGeneratedAppContext(objectId: string, expectedUserId: string): Promise<AppContextSnapshot> {
  const checkUser = async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !expectedUserId || data.user?.id !== expectedUserId) throw new Error('Sign in again before reading Object data.');
  };
  await checkUser();
  const objectResult = await supabase.from('objects').select('id,name,description,start_date,due_date,phase_id').eq('id', objectId).single();
  if (objectResult.error || !objectResult.data) throw new Error('Object unavailable or access denied.');
  const object = objectResult.data;
  const [primary, homes, portfolioLinks] = await Promise.all([
    readAllPages<{ id: string }>('Object Elements', (from, to) => supabase.from('elements').select('id', { count: 'exact' }).eq('object_id', objectId).order('id').range(from, to), r => r.id),
    readAllPages<{ element_id: string }>('Element homes', (from, to) => supabase.from('element_objects').select('element_id', { count: 'exact' }).eq('object_id', objectId).order('element_id').range(from, to), r => r.element_id),
    readAllPages<{ portfolio_id: string }>('Portfolio links', (from, to) => supabase.from('portfolio_objects').select('portfolio_id', { count: 'exact' }).eq('object_id', objectId).order('portfolio_id').range(from, to), r => r.portfolio_id),
  ]);
  const elements = await readAllIn<AppContextSnapshot['elements'][number]>('Elements', [...primary.map(r => r.id), ...homes.map(r => r.element_id)],
    (ids, from, to) => supabase.from('elements').select('id,display_id,title,description,status,progress,start_date,due_date,phase_id,is_approval,approval_state', { count: 'exact' }).in('id', ids).order('id').range(from, to), r => r.id);
  const bindings = await readAllIn<Pick<IntentBinding, 'id' | 'intent_id' | 'target_type' | 'target_id' | 'relationship_type'>>('Intent bindings', [objectId, ...elements.map(e => e.id)],
    (ids, from, to) => supabase.from('intent_bindings').select('id,intent_id,target_type,target_id,relationship_type', { count: 'exact' }).in('target_id', ids).in('target_type', ['object', 'element']).order('id').range(from, to), r => r.id);
  const directIntents = (await readAllIn<IntentRow>('Bound intents', bindings.map(b => b.intent_id),
    (ids, from, to) => supabase.from('intents').select(INTENT_COLUMNS, { count: 'exact' }).in('id', ids).order('id').range(from, to), r => r.id)).map(appIntent);
  const portfolios = await readAllIn<AppContextSnapshot['initiatives'][number]>('Portfolios', [...portfolioLinks.map(r => r.portfolio_id), ...directIntents.map(i => i.strategy_id)],
    (ids, from, to) => supabase.from('portfolios').select('id,name,description,status', { count: 'exact' }).in('id', ids).order('id').range(from, to), r => r.id);
  const [intentRows, phases] = await Promise.all([
    readAllIn<IntentRow>('Portfolio intents', portfolios.map(i => i.id),
      (ids, from, to) => supabase.from('intents').select(INTENT_COLUMNS, { count: 'exact' }).in('portfolio_id', ids).order('id').range(from, to), r => r.id),
    readAllIn<AppContextSnapshot['phases'][number]>('Phases', [...elements.flatMap(e => e.phase_id ? [e.phase_id] : []), ...(object.phase_id ? [object.phase_id] : [])],
      (ids, from, to) => supabase.from('phases').select('id,name,start_date,end_date', { count: 'exact' }).in('id', ids).order('id').range(from, to), r => r.id),
  ]);
  const intents = intentRows.map(appIntent);
  await checkUser();
  // Recheck access after the multi-query read. This is a dated observation, not
  // an atomic transaction; never describe it as a live subscription.
  const access = await supabase.from('objects').select('id').eq('id', objectId).single();
  if (access.error || !access.data) throw new Error('Object access changed. Reload the app.');
  const intentIds = new Set(intents.map(i => i.id));
  const result: AppContextSnapshot = { version: 1, fetchedAt: new Date().toISOString(),
    object: { id: object.id, name: object.name, description: object.description, start_date: object.start_date, due_date: object.due_date },
    elements, initiatives: portfolios, intents, domains: [], phases,
    bindings: bindings.filter(b => intentIds.has(b.intent_id)).map(({ intent_id, target_type, target_id, relationship_type }) => ({ intent_id, target_type, target_id, relationship_type })),
  };
  if (new TextEncoder().encode(JSON.stringify(result)).length > 1_000_000) throw new Error('Object data is too large for this app. No partial summary was returned.');
  return result;
}

/** The whole Space as its viewer may see it: the work (Objects,
 *  Elements and who they are assigned to), the Portfolios and what they
 *  measure, the people, the Phases and what waits on what. Element
 *  descriptions are left out to keep it small. */
export interface SpaceContextSnapshot {
  version: 1;
  fetchedAt: string;
  /** Always empty: canvases already written read it. */
  domains: never[];
  objects: { id: string; name: string; description: string | null; type: string | null; start_date: string | null; due_date: string | null; lead_id: string | null }[];
  elements: { id: string; display_id: string | null; title: string; status: string | null; progress: number | null; start_date: string | null; due_date: string | null; object_id: string | null; type: string | null; labels: unknown; is_approval: boolean | null; phase_id: string | null; estimated_hours: number | null; actual_hours: number | null; created_at: string | null; updated_at: string | null }[];
  assignees: { element_id: string; worker_id: string }[];
  workers: { id: string; name: string; type: string | null; role: string | null }[];
  strategies: { id: string; name: string; description: string | null; status: string | null }[];
  strategyObjects: { strategy_id: string; object_id: string }[];
  intents: AppContextSnapshot['intents'];
  phases: { id: string; name: string; start_date: string | null; end_date: string | null; status: string | null }[];
  dependencies: { blocker_object_id: string; blocked_object_id: string }[];
}

/** Every read is the signed-in person's own (RLS), as for the Object snapshot. */
export async function readSpaceContext(spaceId: string, expectedUserId: string): Promise<SpaceContextSnapshot> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !expectedUserId || auth.user?.id !== expectedUserId) throw new Error('Sign in again before reading Space data.');
  const [workers, portfolios] = await Promise.all([
    readAllPages<SpaceContextSnapshot['workers'][number]>('Workers', (from, to) => supabase.from('workers').select('id,name,type,role', { count: 'exact' }).eq('activity_space_id', spaceId).order('id').range(from, to), r => r.id),
    readAllPages<SpaceContextSnapshot['strategies'][number]>('Portfolios', (from, to) => supabase.from('portfolios').select('id,name,description,status', { count: 'exact' }).eq('activity_space_id', spaceId).order('id').range(from, to), r => r.id),
  ]);
  const [objects, phases] = await Promise.all([
    readAllPages<SpaceContextSnapshot['objects'][number]>('Objects',
      (from, to) => supabase.from('objects').select('id,name,description,type,start_date,due_date,lead_id', { count: 'exact' }).eq('activity_space_id', spaceId).is('archived_at', null).order('id').range(from, to), r => r.id),
    readAllPages<SpaceContextSnapshot['phases'][number]>('Phases', async (from, to) => {
      const read = await supabase.from('phases').select('id,name,start_date,end_date,status', { count: 'exact' }).eq('activity_space_id', spaceId).order('id').range(from, to);
      // Until the database has the column: none.
      return read.error && isNotThereYet(read.error) ? { data: [], count: 0, error: null } : read;
    }, r => r.id),
  ]);
  const objectIds = objects.map(o => o.id);
  const portfolioIds = portfolios.map(s => s.id);
  const [elements, portfolioObjects, intentRows, dependencies] = await Promise.all([
    readAllIn<SpaceContextSnapshot['elements'][number]>('Elements', objectIds,
      (ids, from, to) => supabase.from('elements').select('id,display_id,title,status,progress,start_date,due_date,object_id,type,labels,is_approval,phase_id,estimated_hours,actual_hours,created_at,updated_at', { count: 'exact' }).in('object_id', ids).order('id').range(from, to), r => r.id),
    readAllIn<{ id: string; portfolio_id: string; object_id: string }>('Portfolio links', portfolioIds,
      (ids, from, to) => supabase.from('portfolio_objects').select('id,portfolio_id,object_id', { count: 'exact' }).in('portfolio_id', ids).order('id').range(from, to), r => r.id),
    readAllIn<IntentRow>('Intents', portfolioIds,
      (ids, from, to) => supabase.from('intents').select(INTENT_COLUMNS, { count: 'exact' }).in('portfolio_id', ids).order('id').range(from, to), r => r.id),
    readAllIn<SpaceContextSnapshot['dependencies'][number] & { id: string }>('Dependencies', objectIds,
      (ids, from, to) => supabase.from('object_dependencies').select('id,blocker_object_id,blocked_object_id', { count: 'exact' }).in('blocked_object_id', ids).order('id').range(from, to), r => r.id),
  ]);
  const assignees = await readAllIn<SpaceContextSnapshot['assignees'][number] & { id: string }>('Assignees', elements.map(e => e.id),
    (ids, from, to) => supabase.from('element_assignees').select('id,element_id,worker_id', { count: 'exact' }).in('element_id', ids).order('id').range(from, to), r => r.id);
  const result: SpaceContextSnapshot = {
    version: 1, fetchedAt: new Date().toISOString(), domains: [], objects, elements, workers, strategies: portfolios, intents: intentRows.map(appIntent), phases,
    assignees: assignees.map(({ element_id, worker_id }) => ({ element_id, worker_id })),
    strategyObjects: portfolioObjects.map(({ portfolio_id, object_id }) => ({ strategy_id: portfolio_id, object_id })),
    dependencies: dependencies.map(({ blocker_object_id, blocked_object_id }) => ({ blocker_object_id, blocked_object_id })),
  };
  if (new TextEncoder().encode(JSON.stringify(result)).length > 4_000_000) throw new Error('This Space is too large for a canvas to read at once. No partial data was returned.');
  return result;
}
