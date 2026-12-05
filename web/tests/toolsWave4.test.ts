import { describe, expect, it } from 'vitest';

const textEditPath = new URL('../../supabase/functions/_shared/textEdit.ts', import.meta.url).pathname;
const agentLoopPath = new URL('../../supabase/functions/_shared/agentLoop.ts', import.meta.url).pathname;
const catalogPath = new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname;
const capabilitiesPath = new URL('../../supabase/functions/_shared/capabilities.ts', import.meta.url).pathname;
const generatedFilesPath = new URL('../../supabase/functions/_shared/generatedFiles.ts', import.meta.url).pathname;
const toolLoadingPath = new URL('../../supabase/functions/_shared/toolLoading.ts', import.meta.url).pathname;
const validateArgsPath = new URL('../../supabase/functions/_shared/validateArgs.ts', import.meta.url).pathname;
const agentToolsPath = new URL('../../supabase/functions/run-agent/agentTools.ts', import.meta.url).pathname;
const contextPath = new URL('../../supabase/functions/run-agent/context.ts', import.meta.url).pathname;
const webToolsPath = new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname;

describe('Wave 4 Batch 4.2 — tools (8 items)', () => {
  it('tools-06: applyEdit handles unique, missing, ambiguous, and replace_all; grepText returns offsets usable for readFile', async () => {
    const { applyEdit, grepText } = await import(textEditPath);
    const src = 'alpha\nbeta\ngamma\nbeta\ndelta';

    const miss = applyEdit(src, 'omega', 'x');
    expect(miss.ok).toBe(false);
    if (!miss.ok) expect(miss.count).toBe(0);

    const dup = applyEdit(src, 'beta', 'BETA', false);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.count).toBe(2);

    const all = applyEdit(src, 'beta', 'BETA', true);
    expect(all.ok).toBe(true);
    if (all.ok) {
      expect(all.replacements).toBe(2);
      expect(all.text).toBe('alpha\nBETA\ngamma\nBETA\ndelta');
    }

    const one = applyEdit(src, 'gamma', 'GAMMA');
    expect(one.ok).toBe(true);
    if (one.ok) {
      expect(one.replacements).toBe(1);
      expect(one.preview).toContain('3: GAMMA');
    }

    const g = grepText(src, 'beta', { context: 1 });
    expect('error' in g).toBe(false);
    if (!('error' in g)) {
      expect(g.totalMatches).toBe(2);
      expect(g.matches[0].line).toBe(2);
      // offset matches exact start of line 2 in src
      expect(src.slice(g.matches[0].offset, g.matches[0].offset + 4)).toBe('beta');
      expect(g.matches[0].before).toEqual(['alpha']);
      expect(g.matches[0].after).toEqual(['gamma']);
    }
  });

  it('tools-07: runLoop runs parallelSafe reads concurrently and writes sequentially with deadline guard', async () => {
    const { runLoop, SERIAL_DEADLINE_REFUSAL } = await import(agentLoopPath);
    const events: string[] = [];
    let inFlightWrites = 0;
    let maxWriteConcurrency = 0;
    let now = 1000;
    let turn = 0;

    const state = { messages: [{ role: 'user', content: 'go' }], turns: 0, nudges: 0 };
    const outcome = await runLoop(
      state,
      {
        callModel: async () => {
          turn++;
          if (turn === 1) {
            return {
              content: [
                { type: 'tool_use', id: 'r1', name: 'readA', input: {} },
                { type: 'tool_use', id: 'w1', name: 'writeA', input: {} },
                { type: 'tool_use', id: 'r2', name: 'readB', input: {} },
                { type: 'tool_use', id: 'w2', name: 'writeB', input: {} },
              ],
              stop_reason: 'tool_use',
              usage: {},
            };
          }
          return { content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn', usage: {} };
        },
        kindOf: () => 'board',
        parallelSafe: (c: { name: string }) => c.name.startsWith('read'),
        needsApproval: async () => false,
        execute: async (c: { name: string }) => {
          events.push(`start:${c.name}`);
          if (c.name.startsWith('write')) {
            inFlightWrites++;
            maxWriteConcurrency = Math.max(maxWriteConcurrency, inFlightWrites);
            await new Promise((r) => setTimeout(r, 10));
            inFlightWrites--;
            if (c.name === 'writeA') now = 2000; // pass deadline before writeB!
          }
          events.push(`end:${c.name}`);
          return { content: `ok:${c.name}` };
        },
        onUsage: async () => {},
        budgetExceeded: () => false,
        cancelled: async () => false,
      },
      { maxTurnsThisCall: 5, maxTotalTurns: 5, deadline: 1500, now: () => now },
    );

    expect(outcome.kind).toBe('yield');
    expect(maxWriteConcurrency).toBe(1);
    const toolResultMsg = state.messages.find((m) => m.role === 'user' && Array.isArray(m.content));
    const blocks = (toolResultMsg?.content ?? []) as { tool_use_id: string; content: string; is_error?: boolean }[];
    // Results preserved in original tool_use order
    expect(blocks.map((b) => b.tool_use_id)).toEqual(['r1', 'w1', 'r2', 'w2']);
    expect(blocks[3].is_error).toBe(true);
    expect(blocks[3].content).toBe(SERIAL_DEADLINE_REFUSAL);
  });

  it('tools-08: element decides tableData row/cell=allow, table/column=approve, delete=deny; systemPrompt has no save_records', async () => {
    const { catalogTool, decideCall, mayNeedApproval } = await import(catalogPath);
    const { systemPrompt } = await import(contextPath);

    const tableData = catalogTool('tableData');
    expect(tableData).toBeTruthy();
    expect(decideCall('element', tableData, { action: 'list', entity: 'row' })).toBe('allow');
    expect(decideCall('element', tableData, { action: 'create', entity: 'row' })).toBe('allow');
    expect(decideCall('element', tableData, { action: 'update', entity: 'cell' })).toBe('allow');
    expect(decideCall('element', tableData, { action: 'create', entity: 'table' })).toBe('approve');
    expect(decideCall('element', tableData, { action: 'create', entity: 'column' })).toBe('approve');
    expect(decideCall('element', tableData, { action: 'delete', entity: 'row' })).toBe('deny');
    expect(mayNeedApproval('element', 'tableData')).toBe(true);

    const prompt = systemPrompt({ name: 'Agent', instructions: null });
    expect(prompt).not.toContain('save_records');
    expect(prompt).not.toContain('read_records');
    expect(prompt).toContain('tableData');
  });

  it('tools-09: sandbox file loaders dedup uploads, serialize CSV, never accept file_id, and stay isolated from conversationFileIds', async () => {
    const {
      LOAD_FILE_INTO_SANDBOX_TOOL,
      LOAD_TABLE_INTO_SANDBOX_TOOL,
      ensureSandboxFileUpload,
      tableRowsToCsv,
      sandboxUploadBlocksFor,
    } = await import(generatedFilesPath);
    const { conversationFileIds } = await import(webToolsPath);

    expect(LOAD_FILE_INTO_SANDBOX_TOOL.input_schema.properties).not.toHaveProperty('file_id');
    expect(LOAD_TABLE_INTO_SANDBOX_TOOL.input_schema.required).toEqual(['tableId']);

    let uploads = 0;
    const fakeClient = {
      beta: {
        files: {
          upload: async () => {
            uploads++;
            return { id: `file_up${uploads}` };
          },
        },
      },
    };
    const sandboxFiles: Record<string, string> = {};
    const first = await ensureSandboxFileUpload({
      client: fakeClient,
      sandboxFiles,
      key: 'att:1',
      filename: 'data.csv',
      mimeType: 'text/csv',
      bytes: new TextEncoder().encode('a,b\n1,2'),
    });
    const second = await ensureSandboxFileUpload({
      client: fakeClient,
      sandboxFiles,
      key: 'att:1',
      filename: 'data.csv',
      mimeType: 'text/csv',
      bytes: new TextEncoder().encode('a,b\n1,2'),
    });
    expect(uploads).toBe(1);
    expect(first).toEqual({ fileId: 'file_up1', reused: false });
    expect(second).toEqual({ fileId: 'file_up1', reused: true });

    const blocks = sandboxUploadBlocksFor(['file_up1', 'file_up1', 'bad_id']);
    expect(blocks).toEqual([{ type: 'container_upload', file_id: 'file_up1' }]);
    // Uploaded input container_upload blocks are NEVER treated as model-generated output files
    expect(conversationFileIds([{ role: 'user', content: blocks }])).toEqual([]);

    const csv = tableRowsToCsv(
      [{ id: 'c1', name: 'Name' }, { id: 'c2', name: 'Note' }],
      [{ cells: { c1: 'A, B', c2: 'say "hi"' } }],
    );
    expect(csv).toBe('Name,Note\n"A, B","say ""hi"""');
  });

  it('tools-10: ENTRY_CAPABILITIES explains every unavailable capability across all 4 entries', async () => {
    const { ENTRY_CAPABILITIES, CAPABILITY_IDS, capabilitiesFor } = await import(capabilitiesPath);
    const entries = ['panel', 'conversation', 'element', 'external'] as const;
    for (const cap of CAPABILITY_IDS) {
      for (const entry of entries) {
        const spec = ENTRY_CAPABILITIES[cap][entry];
        if (!spec.available) {
          expect(spec.reason && spec.reason.trim().length > 5, `${cap}.${entry} must explain why unavailable`).toBe(true);
        }
      }
    }
    expect(capabilitiesFor('panel')).toContain('record_plan');
    expect(capabilitiesFor('element')).toContain('edit_file');
  });

  it('tools-11: programmatic caller refuses writes and never enters approval pause', async () => {
    const { runLoop, PROGRAMMATIC_WRITE_REFUSAL } = await import(agentLoopPath);
    let approvalCalled = false;
    let turn = 0;
    const state = { messages: [{ role: 'user', content: 'run' }], turns: 0, nudges: 0 };
    const outcome = await runLoop(
      state,
      {
        callModel: async () => {
          turn++;
          if (turn === 1) {
            return {
              content: [
                {
                  type: 'tool_use',
                  id: 'p1',
                  name: 'updateElement',
                  input: { id: 'x' },
                  caller: { type: 'code_execution_20260521', tool_id: 'srv_1' },
                },
              ],
              stop_reason: 'tool_use',
              usage: {},
            };
          }
          return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', usage: {} };
        },
        kindOf: () => 'write',
        parallelSafe: () => false,
        needsApproval: async () => {
          approvalCalled = true;
          return true;
        },
        execute: async () => ({ content: 'should not run' }),
        onUsage: async () => {},
        budgetExceeded: () => false,
        cancelled: async () => false,
      },
      { maxTurnsThisCall: 5, maxTotalTurns: 5, deadline: Date.now() + 30_000 },
    );

    expect(outcome.kind).toBe('finished');
    expect(approvalCalled).toBe(false);
    const resultMsg = state.messages.find((m) => m.role === 'user' && Array.isArray(m.content));
    const blocks = (resultMsg?.content ?? []) as { content: string; is_error?: boolean }[];
    expect(blocks[0].is_error).toBe(true);
    expect(blocks[0].content).toBe(PROGRAMMATIC_WRITE_REFUSAL);
  });

  it('tools-13 & tools-14: every tool example validates against its own schema, appears in schemaHint, and eager_input_streaming is streaming-only', async () => {
    const { CATALOG } = await import(catalogPath);
    const { INTERNAL_TOOLS } = await import(agentToolsPath);
    const { validateArgs, schemaHint } = await import(validateArgsPath);
    const { toolParamsFor } = await import(toolLoadingPath);

    const allDefs = [...CATALOG, ...INTERNAL_TOOLS];
    const withExamples = allDefs.filter((d: { examples?: unknown[] }) => Array.isArray(d.examples) && d.examples.length > 0);
    expect(withExamples.length).toBeGreaterThanOrEqual(6);

    for (const def of withExamples) {
      for (const ex of def.examples!) {
        expect(validateArgs(def.input_schema, ex, 'full'), `${def.name} example must validate`).toEqual([]);
      }
      const hint = schemaHint(def.name, def.input_schema, def.examples);
      expect(hint).toContain('例: ');
    }

    // tools-14: streaming=true adds eager_input_streaming to client tools only (not external)
    const streamingParams = toolParamsFor(
      [{ name: 'writeFile', description: 'write', input_schema: { type: 'object' } }],
      {},
      false,
      { streaming: true },
    );
    expect(streamingParams[0].eager_input_streaming).toBe(true);

    const nonStreamingParams = toolParamsFor(
      [{ name: 'writeFile', description: 'write', input_schema: { type: 'object' } }],
      {},
      false,
    );
    expect(nonStreamingParams[0].eager_input_streaming).toBeUndefined();

    const extStreamingParams = toolParamsFor(
      [{ name: 'writeFile', description: 'write', input_schema: { type: 'object' } }],
      {},
      true,
      { streaming: true },
    );
    expect(extStreamingParams[0].eager_input_streaming).toBeUndefined();
  });
});
