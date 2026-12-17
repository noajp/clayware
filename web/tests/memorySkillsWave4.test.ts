import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSkillFrontmatter, skillToHarness } from '@/Function/shared/skillImport';
import { liveTurnFromSteps } from '@/AIP/ai/copilotSteps';

const instMod = await import(new URL('../../supabase/functions/_shared/clayInstructions.ts', import.meta.url).pathname);
const defMod = await import(new URL('../../supabase/functions/_shared/definition.ts', import.meta.url).pathname);
const harnessMod = await import(new URL('../../supabase/functions/_shared/harnessTools.ts', import.meta.url).pathname);
const memMod = await import(new URL('../../supabase/functions/_shared/memoryTools.ts', import.meta.url).pathname);
const catalogMod = await import(new URL('../../supabase/functions/_shared/catalog.ts', import.meta.url).pathname);
const chatReqMod = await import(new URL('../../supabase/functions/_shared/chatRequest.ts', import.meta.url).pathname);

describe('Wave 4.5 memory-skills', () => {
  describe('clay-instructions', () => {
    it('scrubs secrets, enforces length limits, builds <clay-instructions> blocks, and validates migration', () => {
      expect(instMod.scrubInstructions('Always respond concisely.', 2000)).toEqual({
        ok: true,
        text: 'Always respond concisely.',
      });
      expect(instMod.scrubInstructions('x'.repeat(2001), 2000).ok).toBe(false);
      expect(instMod.scrubInstructions('Use key sk-ant-api03-abcdefghijklmnopqrstuvwx123456', 2000).ok).toBe(false);

      const block = instMod.buildInstructionsBlock({
        spaceInstructions: 'Use JST dates.',
        personalInstructions: 'Keep tables compact.',
      });
      expect(block).toContain('<clay-instructions>');
      expect(block).toContain('Use JST dates.');
      expect(block).toContain('Keep tables compact.');

      const spaceOnly = instMod.buildInstructionsBlock({ spaceInstructions: 'Space rule' });
      expect(spaceOnly).toContain('Space rule');
      expect(spaceOnly).not.toContain('個人の常設指示');

      const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20270304090000_clay_instructions.sql'), 'utf8');
      expect(sql).toContain("to_regclass('public.activity_spaces')");
      expect(sql).toContain('set_space_clay_instructions');
      expect(sql).toContain('char_length(clay_instructions) <= 4000');
      expect(sql).toContain('char_length(clay_instructions) <= 2000');
    });
  });

  describe('memory-verbs-auto-memory & memory-search-lexical', () => {
    it('registers update_memory as write tool, displays memory steps in progress, and upgrades search_memories without domain_id', () => {
      expect(memMod.MEMORY_TOOLS.some((t: { name: string }) => t.name === 'update_memory')).toBe(true);
      const tool = catalogMod.catalogTool('update_memory');
      expect(tool?.area).toBe('memory');
      expect(tool?.effect).toBe('write');

      const live = liveTurnFromSteps([
        { type: 'message', title: 'hi', detail: 'hi' },
        { type: 'memory', title: '記憶に残しました: 締めの約束', detail: null },
      ]);
      expect(live.progress).toBe('記憶に残しました: 締めの約束');
      expect(live.toolEvents).toHaveLength(0);

      const sql = readFileSync(resolve(__dirname, '../../supabase/migrations/20270305090000_memory_search_lexical.sql'), 'utf8');
      expect(sql).toContain("to_regclass('public.memories')");
      expect(sql).toContain('strpos(lower(m.title), q.low)');
      expect(sql).toContain('word_similarity(m.title, q.raw)');
      expect(sql).not.toContain('domain_id');
    });
  });

  describe('harness-skill-format-and-import', () => {
    it('parses whenToUse and references sections, reflects them in harnessSummary, and imports SKILL.md disabled with dropped scripts noted', () => {
      const md = '# 目的\n週次レビューを作る\n\n# 使う場面\n金曜の午後に依頼されたとき\n\n# 進め方\n1. 一覧を読む\n\n# 参考資料\n- https://example.com/spec';
      const parsed = defMod.parseDefinition(md);
      expect(parsed.sections.whenToUse).toContain('金曜の午後');
      expect(parsed.sections.references).toContain('https://example.com/spec');
      expect(harnessMod.harnessSummary(md)).toContain('週次レビューを作る');
      expect(harnessMod.harnessSummary(md)).toContain('金曜の午後');

      const skillMd = '---\nname: Weekly Digest\ndescription: Summarize weekly progress\nwhen_to_use: Every Friday afternoon\n---\n\n1. Collect updates\n2. Draft digest';
      expect(parseSkillFrontmatter(skillMd).name).toBe('Weekly Digest');
      const draft = skillToHarness(skillMd, {
        sourceUrl: 'https://github.com/example/skills/weekly-digest',
        droppedScripts: ['scripts/fetch.py'],
      });
      expect(draft.enabled).toBe(false);
      expect(draft.name).toBe('Weekly Digest');
      expect(draft.body).toContain('# 目的');
      expect(draft.body).toContain('# 使う場面');
      expect(draft.body).toContain('# 進め方');
      expect(draft.body).toContain('# 参考資料');
      expect(draft.body).toContain('scripts/fetch.py');
      expect(draft.body).toContain('https://github.com/example/skills/weekly-digest');
    });
  });

  describe('harness-evals-reachable', () => {
    it('registers listHarnessTests (read) and runHarnessTests (write) in catalog', () => {
      const listTool = catalogMod.catalogTool('listHarnessTests');
      const runTool = catalogMod.catalogTool('runHarnessTests');
      expect(listTool?.area).toBe('harness');
      expect(listTool?.effect).toBe('read');
      expect(runTool?.area).toBe('harness');
      expect(runTool?.effect).toBe('write');
      expect(catalogMod.decideCall('panel', runTool, {})).toBe('allow');
      expect(catalogMod.decideCall('element', runTool, {})).toBe('approve');
    });
  });

  describe('anthropic-prebuilt-skills-in-chat', () => {
    it('attaches 4 fixed-version prebuilt skills + beta only when enabled, leaving in-flight sessions untouched', () => {
      const fresh = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [{ type: 'code_execution_20260521', name: 'code_execution' }],
        messages: [{ role: 'user', content: 'make a deck' }],
        prebuiltSkills: true,
      });
      expect(fresh.betas).toContain(chatReqMod.CODE_EXECUTION_SKILLS_BETA);
      expect(fresh.container?.skills).toHaveLength(4);
      expect(fresh.container?.skills.map((s: { skill_id: string }) => s.skill_id)).toEqual(['pptx', 'xlsx', 'docx', 'pdf']);

      const inflight = chatReqMod.buildChatRequest({
        model: 'claude-sonnet-5-5',
        maxTokens: 16000,
        systemText: 'sys',
        tools: [{ type: 'code_execution_20260521', name: 'code_execution' }],
        messages: [{ role: 'user', content: 'continue' }],
        containerId: 'cntr_123',
        prebuiltSkills: false,
      });
      expect(inflight.betas ?? []).not.toContain(chatReqMod.CODE_EXECUTION_SKILLS_BETA);
      expect(inflight.container).toBe('cntr_123');
    });

    it('sends no container, skills or beta without the code execution tool', () => {
      // An AI whose definition cuts code: Anthropic refuses the whole
      // request when skills ride without that tool, fresh or not, and
      // a sandbox an earlier turn left behind is no exception.
      for (const extra of [{ prebuiltSkills: true }, { prebuiltSkills: true, containerId: 'cntr_123' }, { containerId: 'cntr_123' }]) {
        const req = chatReqMod.buildChatRequest({
          model: 'claude-sonnet-5-5',
          systemText: 'sys',
          tools: [{ name: 'recall_memory', input_schema: { type: 'object' } }],
          messages: [{ role: 'user', content: 'hello' }],
          ...extra,
        });
        expect(req.container).toBeUndefined();
        expect(req.betas ?? []).not.toContain(chatReqMod.CODE_EXECUTION_SKILLS_BETA);
      }
    });
  });
});
