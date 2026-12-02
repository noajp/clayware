import { describe, expect, it } from 'vitest';
import { SURFACE_SUBJECT } from '@/Function/widget/boardModel';
// Edge Functions use Deno URL imports; load at runtime so the web compiler
// does not attempt to resolve the separate server dependency graph.
const { validateTablePatch, validateDataView, parseBoardKey, runWidgetTool } = await import(new URL('../../supabase/functions/_shared/widgetTools.ts', import.meta.url).pathname);
const tableId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
describe('Copilot widget and Table boundaries', () => {
  it('rejects ownership and scope reassignment through child patches', () => {
    expect(() => validateTablePatch('table',{name:'Metrics',created_by:tableId},true)).toThrow();
    expect(() => validateTablePatch('row',{table_id:tableId},false)).toThrow();
    expect(() => validateTablePatch('column',{type:'sql'},false)).toThrow();
    expect(() => validateTablePatch('table',{domain_id:'bad'},false)).toThrow();
  });
  it('accepts human table types and nullable cell values', () => {
    expect(validateTablePatch('column',{name:'Value',type:'number'},true)).toEqual({name:'Value',type:'number'});
    expect(validateTablePatch('cell',{value:null},false)).toEqual({value:null});
  });
  it('requires real source IDs in a data view', () => {
    const params = {tableId,view:'cards'};
    expect(validateDataView(params)).toEqual(params);
    expect(() => validateDataView({tableId:'example',view:'cards'})).toThrow();
    expect(() => validateDataView({tableId,view:'sql'})).toThrow();
    expect(() => validateDataView({tableId,view:'table',columnIds:['x']})).toThrow();
  });
  it('addresses a shared board by its subject and a personal one by its Space', () => {
    expect(parseBoardKey(`campaign:${tableId}`)).toEqual({surface:'campaign',kind:'initiative',subjectId:tableId,spaceId:null});
    expect(parseBoardKey('home:me')).toEqual({surface:'home',kind:'me',subjectId:null,spaceId:null});
    expect(parseBoardKey(`home:${tableId}`)).toEqual({surface:'home',kind:'me',subjectId:null,spaceId:tableId});
    // The app and Copilot must agree on what each surface's board is about.
    for (const [surface,kind] of Object.entries(SURFACE_SUBJECT)) expect(parseBoardKey(`${surface}:${tableId}`).kind).toBe(kind);
    for (const key of ['campaign:me','constructor:me',`unknown:${tableId}`,`home:${tableId}:x`,'']) expect(() => parseBoardKey(key)).toThrow('Invalid boardKey');
  });
  it('rejects invalid pagination before querying the database', async () => {
    await expect(runWidgetTool({} as never,'tableData',{action:'list',entity:'table',limit:101})).rejects.toThrow('Invalid integer');
  });
  it('requires a widget id before any board mutation', async () => {
    await expect(runWidgetTool({} as never,'widgetBoard',{action:'delete',boardKey:`campaign:${tableId}`})).rejects.toThrow('Expected a UUID');
    await expect(runWidgetTool({} as never,'widgetBoard',{action:'update',widgetId:tableId})).rejects.toThrow('Nothing to update');
  });
  it('reports cross-Table cell writes before mutating', async () => {
    let calls = 0;
    const db = {from:()=>{calls++; return {select:()=>({eq:()=>({single:async()=>({data:{table_id:calls===1?'one':'two',type:'text'},error:null})})})};}};
    await expect(runWidgetTool(db as never,'tableData',{action:'update',entity:'cell',rowId:tableId,columnId:tableId,patch:{value:'hello'}})).rejects.toThrow('same Table');
    expect(calls).toBe(2);
  });
  it('returns pagination in the data actually sent to the model', async () => {
    const db = {from:()=>({select:()=>({order:()=>({range:async()=>({data:[{id:tableId}],error:null,count:2})})})})};
    const boards = {from:()=>({select:()=>({order:()=>({order:()=>({range:async()=>({data:[{id:tableId}],error:null,count:2})})})})})};
    for (const [client,name] of [[db,'tableData'],[boards,'widgetBoard']] as const) {
      const response = await runWidgetTool(client as never,name,{action:'list',entity:'table',limit:1});
      expect(response.data).toEqual({items:[{id:tableId}],nextOffset:1,total:2});
    }
  });
  it('places an unconfigured data view through the board functions without querying a Table', async () => {
    const calls: [string, Record<string,unknown>][] = [];
    const db = {
      from:() => { throw new Error('No table read expected'); },
      rpc:async (fn: string, args: Record<string,unknown>) => { calls.push([fn,args]); return {data:fn === 'ensure_board' ? 'board' : 'widget',error:null}; },
    };
    const response = await runWidgetTool(db as never,'widgetBoard',{action:'create',boardKey:`object-overview:${tableId}`,kind:'data-view',zone:'main',params:{tableId:null,view:'table'}});
    expect(response.data).toEqual({boardId:'board',widgetId:'widget'});
    expect(calls).toEqual([
      ['ensure_board',{p_surface:'object-overview',p_subject_kind:'object',p_subject_id:tableId,p_space_id:null,p_instances:[]}],
      ['add_widget',{p_board_id:'board',p_kind:'data-view',p_zone:'main',p_size:null,p_params:{tableId:null,view:'table'}}],
    ]);
  });
  it('refuses a move on an unknown board before writing params', async () => {
    let wrote = false;
    const query = {select:() => query,eq:() => query,is:() => query,maybeSingle:async () => ({data:null,error:null})};
    const db = {from:() => query,rpc:async () => { wrote = true; return {data:{},error:null}; }};
    await expect(runWidgetTool(db as never,'widgetBoard',{action:'update',boardKey:`campaign:${tableId}`,widgetId:tableId,zone:'main',params:{title:'x'}})).rejects.toThrow('no saved placements');
    expect(wrote).toBe(false);
  });
  it('refuses a move of a widget that is not on the board before writing params', async () => {
    let wrote = false;
    const relations: string[] = [];
    const db = {
      from:(relation: string) => {
        relations.push(relation);
        const query = {select:() => query,eq:() => query,is:() => query,maybeSingle:async () => ({data:relation === 'boards' ? {id:'board'} : null,error:null})};
        return query;
      },
      rpc:async () => { wrote = true; return {data:{},error:null}; },
    };
    await expect(runWidgetTool(db as never,'widgetBoard',{action:'update',boardKey:`campaign:${tableId}`,widgetId:tableId,zone:'main',params:{title:'x'}})).rejects.toThrow('not placed on this board');
    expect(relations).toEqual(['boards','board_placements']);
    expect(wrote).toBe(false);
  });
  it('merges params without re-checking an unchanged, unavailable source binding', async () => {
    const relations: string[] = [];
    const merged: unknown[] = [];
    const db = {
      from:(relation: string) => {
        relations.push(relation);
        const query = {select:() => query,eq:() => query,single:async () => ({data:{kind:'data-view',params:{tableId,view:'cards',title:'Before'}},error:null})};
        return query;
      },
      rpc:async (_fn: string, args: Record<string,unknown>) => { merged.push(args.p_patch); return {data:{tableId,view:'cards',title:'After'},error:null}; },
    };
    await expect(runWidgetTool(db as never,'widgetBoard',{action:'update',widgetId:tableId,params:{title:'After'}})).resolves.toMatchObject({ok:true,data:{params:{title:'After'}}});
    expect(relations).toEqual(['widgets']);
    expect(merged).toEqual([{title:'After'}]);
  });
  it('rejects a changed binding to a Table the caller cannot see', async () => {
    const other = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const db = {from:(relation: string) => {
      const query = {select:() => query,eq:() => query,single:async () => relation === 'widgets'
        ? {data:{kind:'data-view',params:{tableId,view:'cards'}},error:null}
        : {data:null,error:{message:'Table unavailable'}}};
      return query;
    }};
    await expect(runWidgetTool(db as never,'widgetBoard',{action:'update',widgetId:tableId,params:{tableId:other}})).rejects.toThrow('Table unavailable');
  });
  it('rejects inherited relation names', async () => {
    await expect(runWidgetTool({} as never,'tableData',{action:'list',entity:'constructor'})).rejects.toThrow('Invalid entity');
  });

});

describe('tableData inside a Space', () => {
  const SPACE = '11111111-1111-4111-8111-111111111111';
  const DOMAIN = '22222222-2222-4222-8222-222222222222';
  /** A fake client: the Space's domains/strategies/folders, and the tables query it records. */
  function fake(own: Record<string, string[]>) {
    const calls: { relation: string; or?: string; insert?: Record<string, unknown> }[] = [];
    const chain = (relation: string) => {
      const q: Record<string, unknown> = {};
      const call: { relation: string; or?: string; insert?: Record<string, unknown> } = { relation };
      calls.push(call);
      for (const m of ['select', 'order', 'range', 'single']) q[m] = () => q;
      q.insert = (row: Record<string, unknown>) => { call.insert = row; return q; };
      q.eq = () => q;
      q.or = (f: string) => { call.or = f; return q; };
      q.maybeSingle = () => Promise.resolve({ data: (own.domains ?? []).length ? { id: DOMAIN } : null, error: null });
      q.then = (resolve: (v: unknown) => void) => resolve(relation === 'tables'
        ? { data: [{ id: 't1' }], error: null, count: 1 }
        : { data: (own[relation] ?? []).map((id) => ({ id })), error: null });
      return q;
    };
    return { calls, db: { from: chain, auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u' } }, error: null }) } } };
  }

  it('lists the Tables that say the Space, wherever they are placed', async () => {
    const { db, calls } = fake({ domains: [DOMAIN], strategies: ['s1'], folders: [] });
    await runWidgetTool(db as never, 'tableData', { action: 'list', entity: 'table' }, SPACE);
    expect(calls.find((c) => c.relation === 'tables')?.or).toBe(
      `activity_space_id.eq.${SPACE},and(activity_space_id.is.null,domain_id.is.null,strategy_id.is.null,folder_id.is.null,created_by.eq.u)`);
  });

  it('still lists the person’s own unplaced Tables (the Table view makes them), and is unbounded outside a Space', async () => {
    const empty = fake({});
    await runWidgetTool(empty.db as never, 'tableData', { action: 'list', entity: 'table' }, SPACE);
    expect(empty.calls.find((c) => c.relation === 'tables')?.or).toBe(
      `activity_space_id.eq.${SPACE},and(activity_space_id.is.null,domain_id.is.null,strategy_id.is.null,folder_id.is.null,created_by.eq.u)`);
    const outside = fake({ domains: [DOMAIN] });
    await runWidgetTool(outside.db as never, 'tableData', { action: 'list', entity: 'table' });
    expect(outside.calls.find((c) => c.relation === 'tables')?.or).toBeUndefined();
  });

  it('makes a new Table the Space’s, with no Domain named', async () => {
    const { db, calls } = fake({});
    await runWidgetTool(db as never, 'tableData', { action: 'create', entity: 'table', patch: { name: '顧客' } }, SPACE);
    expect(calls.find((c) => c.insert)?.insert).toEqual({ name: '顧客', activity_space_id: SPACE, created_by: 'u' });
  });

  it('refuses a new Table placed in another Space, by its Domain or by name', async () => {
    const none = fake({});
    await expect(runWidgetTool(none.db as never, 'tableData', { action: 'create', entity: 'table', patch: { name: '顧客', domain_id: DOMAIN } }, SPACE))
      .rejects.toThrow('別の Space');
    await expect(runWidgetTool(none.db as never, 'tableData', { action: 'create', entity: 'table', patch: { name: '顧客', activity_space_id: DOMAIN } }, SPACE))
      .rejects.toThrow('ほかの Space');
    expect(none.calls.some((c) => c.insert)).toBe(false);
  });

  it('does not move a Table to another Space by an update', async () => {
    const none = fake({});
    await expect(runWidgetTool(none.db as never, 'tableData', { action: 'update', entity: 'table', id: DOMAIN, patch: { domain_id: DOMAIN } }, SPACE))
      .rejects.toThrow('別の Space');
    expect(() => validateTablePatch('table', { activity_space_id: SPACE }, false)).toThrow('Unsupported patch field');
    expect(validateTablePatch('table', { name: 'a', activity_space_id: SPACE }, true)).toMatchObject({ activity_space_id: SPACE });
  });
});


describe('widgetBoard list inside a Space', () => {
  const SPACE = '11111111-1111-4111-8111-111111111111';
  const OTHER = '33333333-3333-4333-8333-333333333333';
  const boards = [
    { id: 'b-home', subject_kind: 'me', subject_id: 'u', space_id: SPACE },
    { id: 'b-home-other', subject_kind: 'me', subject_id: 'u', space_id: OTHER },
    { id: 'b-home-any', subject_kind: 'me', subject_id: 'u', space_id: null },
    { id: 'b-dom', subject_kind: 'domain', subject_id: 'd-in', space_id: null },
    { id: 'b-dom-x', subject_kind: 'domain', subject_id: 'd-out', space_id: null },
    { id: 'b-camp', subject_kind: 'initiative', subject_id: 's-in', space_id: null },
    { id: 'b-obj', subject_kind: 'object', subject_id: 'o-in', space_id: null },
    { id: 'b-obj-x', subject_kind: 'object', subject_id: 'o-out', space_id: null },
    { id: 'b-el', subject_kind: 'element', subject_id: 'e-in', space_id: null },
  ];
  /** A fake client: boards as listed, and each subject relation answering with the ids it holds in the Space. */
  function fake(inSpace: Record<string, string[]>) {
    const seen: Record<string, { in?: string[]; eq: [string, string][] }> = {};
    const chain = (relation: string) => {
      const call = (seen[relation] = { eq: [] as [string, string][] } as { in?: string[]; eq: [string, string][] });
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'range']) q[m] = () => q;
      q.in = (_c: string, ids: string[]) => { call.in = ids; return q; };
      q.eq = (c: string, v: string) => { call.eq.push([c, v]); return q; };
      q.then = (resolve: (v: unknown) => void) => resolve(relation === 'boards'
        ? { data: boards, error: null, count: boards.length }
        : { data: (call.in ?? []).filter((id) => (inSpace[relation] ?? []).includes(id)).map((id) => ({ id })), error: null });
      return q;
    };
    return { seen, db: { from: chain } };
  }

  it('keeps the Space’s boards and the person’s own, and drops another Space’s', async () => {
    const { db, seen } = fake({ domains: ['d-in'], strategies: ['s-in'], objects: ['o-in'], elements: ['e-in'] });
    const res = await runWidgetTool(db as never, 'widgetBoard', { action: 'list' }, SPACE);
    expect(res.data.items.map((b: { id: string }) => b.id)).toEqual(['b-home', 'b-home-any', 'b-dom', 'b-camp', 'b-obj', 'b-el']);
    expect(res.data.total).toBe(6);
    expect(seen.domains.eq).toContainEqual(['activity_space_id', SPACE]);
    expect(seen.objects.eq).toContainEqual(['activity_space_id', SPACE]);
    expect(seen.elements.eq).toContainEqual(['space_object.activity_space_id', SPACE]);
  });

  it('pages over the kept boards, and is unbounded outside a Space', async () => {
    const { db } = fake({ domains: ['d-in'], strategies: ['s-in'], objects: ['o-in'], elements: ['e-in'] });
    const first = await runWidgetTool(db as never, 'widgetBoard', { action: 'list', limit: 4 }, SPACE);
    expect(first.data.nextOffset).toBe(4);
    const rest = await runWidgetTool(db as never, 'widgetBoard', { action: 'list', limit: 4, offset: 4 }, SPACE);
    expect(rest.data.items.map((b: { id: string }) => b.id)).toEqual(['b-obj', 'b-el']);
    expect(rest.data.nextOffset).toBeNull();
    const outside = await runWidgetTool(fake({}).db as never, 'widgetBoard', { action: 'list' });
    expect(outside.data.items).toHaveLength(boards.length);
  });
});
