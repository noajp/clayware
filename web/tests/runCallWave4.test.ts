import { describe, expect, it } from 'vitest';

const webToolsPath = new URL('../../supabase/functions/_shared/webTools.ts', import.meta.url).pathname;
const aiPricingPath = new URL('../../supabase/functions/_shared/aiPricing.ts', import.meta.url).pathname;
const generatedFilesPath = new URL('../../supabase/functions/_shared/generatedFiles.ts', import.meta.url).pathname;
const anthropicFilesPath = new URL('../../supabase/functions/_shared/anthropicFiles.ts', import.meta.url).pathname;
const toolResultImagesPath = new URL('../../supabase/functions/_shared/toolResultImages.ts', import.meta.url).pathname;
const finishClaimsPath = new URL('../../supabase/functions/_shared/finishClaims.ts', import.meta.url).pathname;
const constraintDraftsPath = new URL('../../supabase/functions/_shared/constraintDrafts.ts', import.meta.url).pathname;
const agentConfigPath = new URL('../../supabase/functions/run-agent/agentConfig.ts', import.meta.url).pathname;
const draftPath = new URL('../../supabase/functions/run-agent/draft.ts', import.meta.url).pathname;
const toolLoadingPath = new URL('../../supabase/functions/_shared/toolLoading.ts', import.meta.url).pathname;
const definitionPath = new URL('../../supabase/functions/_shared/definition.ts', import.meta.url).pathname;
const runRequestPath = new URL('../../supabase/functions/_shared/runRequest.ts', import.meta.url).pathname;

describe('Wave 4 Batch 4.1 — run-call', () => {
  it('webTools applies WebPolicy (allow, block, none) and sets max_content_tokens on web_fetch', async () => {
    const { webTools } = await import(webToolsPath);
    expect(webTools('claude-sonnet-5-5', { mode: 'none', domains: [] })).toEqual([]);

    const allowed = webTools('claude-sonnet-5-5', { mode: 'allow', domains: ['example.com', 'docs.clayware.jp'] });
    expect(allowed).toHaveLength(2);
    expect(allowed[0].allowed_domains).toEqual(['example.com', 'docs.clayware.jp']);
    expect(allowed[1].allowed_domains).toEqual(['example.com', 'docs.clayware.jp']);
    expect(allowed[1].max_content_tokens).toBe(50_000);

    const blocked = webTools('claude-sonnet-5-5', { mode: 'block', domains: ['evil.example'] });
    expect(blocked[0].blocked_domains).toEqual(['evil.example']);
    expect(blocked[1].blocked_domains).toEqual(['evil.example']);
  });

  it('webStepsWithResults classifies failed web_fetch/web_search as error, renders advisor, and detects fallback', async () => {
    const { webStepsWithResults, usedWebFromMessages, webSourcesOf, fallbackStepOf } = await import(webToolsPath);
    const content = [
      { type: 'server_tool_use', id: 'tu_1', name: 'web_fetch', input: { url: 'https://blocked.example/secret' } },
      { type: 'web_fetch_tool_result', tool_use_id: 'tu_1', content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_allowed' } },
      { type: 'server_tool_use', id: 'tu_2', name: 'advisor', input: {} },
      { type: 'fallback', from: 'claude-sonnet-5-5', to: 'claude-sonnet-5' },
    ];
    const steps = webStepsWithResults(content);
    expect(steps[0]).toMatchObject({ type: 'error', toolName: 'web_fetch', errorCode: 'url_not_allowed' });
    expect(steps[1]).toMatchObject({ type: 'action', title: '上位モデルに相談しました' });
    expect(fallbackStepOf(content)).toMatchObject({ from: 'claude-sonnet-5-5', to: 'claude-sonnet-5' });

    // P0 bug fix: tool_search and code_execution must NOT trigger usedWebFromMessages
    const nonWebMessages = [
      { role: 'assistant', content: [{ type: 'server_tool_use', id: 's1', name: 'tool_search_tool_bm25', input: { query: 'files' } }] },
      { role: 'assistant', content: [{ type: 'server_tool_use', id: 's2', name: 'bash_code_execution', input: { command: 'ls' } }] },
    ];
    expect(usedWebFromMessages(nonWebMessages)).toBe(false);

    const webMessages = [
      {
        role: 'assistant',
        content: [
          { type: 'server_tool_use', id: 'w1', name: 'web_search', input: { query: 'clayware' } },
          {
            type: 'web_search_tool_result',
            tool_use_id: 'w1',
            content: [{ type: 'web_search_result', url: 'https://docs.clayware.jp/guide', title: 'Guide' }],
          },
        ],
      },
    ];
    expect(usedWebFromMessages(webMessages)).toBe(true);
    const { sources, hosts } = webSourcesOf(webMessages);
    expect(sources).toEqual([{ url: 'https://docs.clayware.jp/guide', host: 'docs.clayware.jp', title: 'Guide' }]);
    expect(hosts.has('docs.clayware.jp')).toBe(true);
  });

  it('finishClaims flags URLs whose host was not retrieved and constraintDrafts classifies unretrieved-source', async () => {
    const { checkFinishClaims } = await import(finishClaimsPath);
    const { claimGapClassOf } = await import(constraintDraftsPath);

    const check = checkFinishClaims(
      [{ text: '価格は 100 円', source: 'https://invented.example/price', retrievedAt: new Date().toISOString() }],
      { usedReads: true, retrieved: new Set(['docs.clayware.jp']) },
    );
    expect(check.gaps).toHaveLength(1);
    expect(check.gaps[0]).toContain('URL がこの実行の記録にありません');
    expect(claimGapClassOf(check.gaps[0])).toBe('unretrieved-source');

    const okCheck = checkFinishClaims(
      [{ text: '仕様は X', source: 'https://docs.clayware.jp/spec', retrievedAt: new Date().toISOString() }],
      { usedReads: true, retrieved: new Set(['docs.clayware.jp']) },
    );
    expect(okCheck.gaps).toEqual([]);
  });

  it('aiPricing prices fallback models and advisor_message iterations accurately', async () => {
    const { costAt, priceOfModel, AGENT_MODELS } = await import(aiPricingPath);
    expect(priceOfModel('claude-sonnet-5').input).toBe(2);
    const cost = costAt(AGENT_MODELS['claude-sonnet-5-5'], {
      input_tokens: 1_000_000,
      output_tokens: 0,
      iterations: [
        { type: 'message', model: 'claude-sonnet-5', input_tokens: 500_000, output_tokens: 100_000 },
        { type: 'advisor_message', input_tokens: 100_000, output_tokens: 50_000 },
      ],
    });
    // Sonnet-5: 0.5*2 + 0.1*10 = 2.0; Advisor (Opus 5.5): 0.1*4 + 0.05*20 = 1.4 -> total 3.4
    expect(cost).toBeCloseTo(3.4, 5);
  });

  it('generatedFiles restricts file downloads to conversationFileIds only', async () => {
    const { makeGeneratedFileSource, RUN_SAVE_GENERATED_FILE_TOOL } = await import(generatedFilesPath);
    expect(RUN_SAVE_GENERATED_FILE_TOOL.name).toBe('saveGeneratedFile');
    const src = makeGeneratedFileSource({ client: {}, getMessages: () => [] });
    const res = await src.read('chart.png');
    expect('error' in res).toBe(true);
  });

  it('anthropicFiles deletes files only on terminal statuses (never paused) and checks PDF limits', async () => {
    const { shouldDeleteSandboxFiles, canUploadPdfBlock, buildInitialAttachmentsBlocks, buildPdfDocumentBlock } = await import(anthropicFilesPath);
    expect(shouldDeleteSandboxFiles('completed')).toBe(true);
    expect(shouldDeleteSandboxFiles('failed')).toBe(true);
    expect(shouldDeleteSandboxFiles('cancelled')).toBe(true);
    expect(shouldDeleteSandboxFiles('paused')).toBe(false);
    expect(shouldDeleteSandboxFiles('awaiting_approval')).toBe(false);
    expect(shouldDeleteSandboxFiles('awaiting_input')).toBe(false);

    expect(canUploadPdfBlock('application/pdf', 1024, 10)).toBe(true);
    expect(canUploadPdfBlock('text/plain', 1024, 10)).toBe(false);
    expect(canUploadPdfBlock('application/pdf', 40 * 1024 * 1024, 10)).toBe(false);
    expect(canUploadPdfBlock('application/pdf', 1024, 601)).toBe(false);
    expect(buildPdfDocumentBlock('file_123', 'Report.pdf')).toEqual({
      type: 'document',
      source: { type: 'file', file_id: 'file_123' },
      title: 'Report.pdf',
    });

    const blocks = buildInitialAttachmentsBlocks(
      [
        { id: 'att-1', name: 'sales.xlsx', mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', size_bytes: 2048 },
        { id: 'att-2', name: 'notes.txt', mime_type: 'text/plain', size_bytes: 512 },
      ],
      { 'att-1': 'file_abc123' },
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: 'text' });
    expect(blocks[1]).toEqual({ type: 'container_upload', file_id: 'file_abc123' });
  });

  it('toolResultImages preserves file-ref blocks and rehydrates attachment image refs safely', async () => {
    const { stripToolResultImages, rehydrateAttachmentImages } = await import(toolResultImagesPath);
    const msgs = [
      {
        role: 'user' as const,
        content: [
          { type: 'image', source: { type: 'file', file_id: 'file_abc' } },
          { type: 'clay_attachment_image_ref', attachment_id: 'att-1', media_type: 'image/png' },
        ],
      },
    ];
    // stripToolResultImages keeps source.type === 'file' intact
    const stripped = stripToolResultImages(msgs);
    expect((stripped[0].content as unknown[])[0]).toEqual({ type: 'image', source: { type: 'file', file_id: 'file_abc' } });

    const ok = await rehydrateAttachmentImages(msgs, async () => new Uint8Array([1, 2, 3]));
    expect(ok.missing).toEqual([]);
    expect((ok.messages[0].content as unknown[])[1]).toMatchObject({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png' },
    });

    const missing = await rehydrateAttachmentImages(msgs, async () => null);
    expect(missing.missing).toEqual(['att-1']);
    expect((missing.messages[0].content as unknown[])[1]).toMatchObject({ type: 'text' });
  });

  it('agentConfig maps weight -> effort and supports advisor flag', async () => {
    const { resolveAgentConfig, WEIGHT_EFFORT } = await import(agentConfigPath);
    expect(WEIGHT_EFFORT).toEqual({ light: 'low', standard: 'medium', heavy: 'high' });
    expect(resolveAgentConfig(null, 'light').effort).toBe('low');
    expect(resolveAgentConfig(null, 'standard').effort).toBe('medium');
    expect(resolveAgentConfig(null, 'heavy').effort).toBe('high');
    expect(resolveAgentConfig({ name: 'Worker', ai_config: { advisor: true }, ai_model: null }, 'standard').advisor).toBe(true);
  });

  it('draft.ts partialStringField extracts partial JSON string values and toolLoading emits eager_input_streaming', async () => {
    const { partialStringField } = await import(draftPath);
    const { toolParamsFor } = await import(toolLoadingPath);
    expect(partialStringField('{"title":"Doc","content":"Hello\\nWorld', 'content')).toBe('Hello\nWorld');
    expect(partialStringField('{"title":"Doc"}', 'content')).toBeNull();

    const params = toolParamsFor(
      [{ name: 'save_artifact', description: 'save', input_schema: { type: 'object' }, eagerInputStreaming: true }],
      {},
      false,
    );
    expect(params[0].eager_input_streaming).toBe(true);
    const extParams = toolParamsFor(
      [{ name: 'save_artifact', description: 'save', input_schema: { type: 'object' }, eagerInputStreaming: true }],
      {},
      true,
    );
    expect(extParams[0].eager_input_streaming).toBeUndefined();
  });

  it('definition.ts parses Web policy (H010 conflict check) and Anthropic prebuilt skills in Conditions', async () => {
    const { parseDefinition, checkHarness } = await import(definitionPath);
    const ok = parseDefinition('# 目的\n調査する\n\n# 条件\n- Web: example.com, docs.clayware.jp\n- スキル: pptx, xlsx\n');
    expect(ok.webPolicy).toEqual({ mode: 'allow', domains: ['example.com', 'docs.clayware.jp'] });
    expect(ok.skills).toEqual(['pptx', 'xlsx']);
    expect(checkHarness(ok).filter((d: { code: string }) => d.code === 'H010')).toEqual([]);

    const conflict = parseDefinition('# 目的\n調査する\n\n# 条件\n- Web: example.com\n- Web 除外: bad.example\n');
    expect(conflict.webPolicyConflict).toBe(true);
    expect(checkHarness(conflict).some((d: { code: string; severity: string }) => d.code === 'H010' && d.severity === 'error')).toBe(true);
  });

  it('runRequest supports skills, code_execution, advisor, compaction, fallbacks, task_budget, and fail-closed baseline', async () => {
    const {
      createRunRequestSnapshot,
      buildRunRequest,
      baselineSnapshotOf,
      minCallMsForSnapshot,
      freezeResolvedSkillVersions,
      CODE_EXECUTION_SKILLS_BETA,
      ADVISOR_TOOL_BETA,
      COMPACT_BETA,
      SERVER_FALLBACK_BETA,
      TASK_BUDGET_BETA,
    } = await import(runRequestPath);

    const snap = createRunRequestSnapshot({
      model: 'claude-sonnet-5-5',
      systemText: 'sys',
      serverTools: [
        { type: 'web_search_20260209', name: 'web_search', allowed_domains: ['example.com'] },
        { type: 'web_fetch_20260209', name: 'web_fetch', allowed_domains: ['example.com'], max_content_tokens: 50_000 },
      ],
      effort: 'high',
      enableContextEditing: true,
      enableCodeExecution: true,
      skills: ['pptx', 'xlsx'],
      enableAdvisor: true,
      enableCompaction: true,
      enableFallbacks: true,
      taskBudgetTokens: 80_000,
      hasWebPolicy: true,
      external: false,
      envFeatures: '',
    });

    expect(snap.betas).toContain(CODE_EXECUTION_SKILLS_BETA);
    expect(snap.betas).toContain(ADVISOR_TOOL_BETA);
    expect(snap.betas).toContain(COMPACT_BETA);
    expect(snap.betas).toContain(SERVER_FALLBACK_BETA);
    expect(snap.betas).toContain(TASK_BUDGET_BETA);
    expect(minCallMsForSnapshot(snap, 45_000)).toBe(90_000);

    const { body } = buildRunRequest(snap, {
      model: 'claude-sonnet-5-5',
      toolParams: [],
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(body.output_config.effort).toBe('high');
    expect(body.output_config.task_budget).toEqual({ type: 'tokens', total: 80_000 });
    expect(body.fallbacks).toBe('default');
    expect(body.container.skills).toEqual([
      { type: 'anthropic', skill_id: 'pptx', version: 'latest' },
      { type: 'anthropic', skill_id: 'xlsx', version: 'latest' },
    ]);
    expect(body.context_management.edits).toHaveLength(2);

    // Skill version pinning after first response
    const pinned = freezeResolvedSkillVersions(snap, {
      skills: [{ skill_id: 'pptx', version: '20260115' }],
    });
    expect(pinned.containerSkills?.[0].version).toBe('20260115');
    expect(pinned.containerSkills?.[1].version).toBe('latest');

    // Fail-closed baseline when hasWebPolicy=true drops web tools rather than relaxing domain restrictions!
    const base = baselineSnapshotOf(snap);
    expect(base.serverTools.some((t: { name?: string }) => t.name === 'web_search' || t.name === 'web_fetch')).toBe(false);
    expect(base.hasCompaction).toBeFalsy();
    expect(base.hasAdvisor).toBeFalsy();
    expect(base.fallbacks).toBeUndefined();
  });
});
