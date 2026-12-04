import { describe, expect, it } from 'vitest';
import { BUSINESS_TEMPLATES, definitionFromTemplate } from '@/Function/sustainment/businessTemplates';

const design = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDesign.ts', import.meta.url).pathname);
const tools = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentTools.ts', import.meta.url).pathname);
const defs = await import(new URL('../../supabase/functions/_shared/sustainment/sustainmentDefinition.ts', import.meta.url).pathname);

// The rules a definition is put together by: read by every caller that
// writes one, and kept by the templates Clayware itself hands out.

describe('the design guide', () => {
  it('is read through the Sustainment tools, without the database', async () => {
    const done = await tools.runSustainmentTool({}, 'getSustainmentDesignGuide', {});
    expect(done).toEqual({ ok: true, data: { guide: design.SUSTAINMENT_DESIGN_GUIDE } });
    const create = tools.SUSTAINMENT_TOOLS.find((t: { name: string }) => t.name === 'createSustainmentFunction');
    expect(create.description).toContain('getSustainmentDesignGuide');
  });
  it('names the layouts and formats the vessel takes', () => {
    for (const word of ['"board"', '"multiline"', 'totals', 'labels', 'help', 'title', 'metrics', 'derive', 'refuse']) expect(design.SUSTAINMENT_DESIGN_GUIDE, word).toContain(word);
    expect(defs.SCREEN_LAYOUTS).toContain('board');
    expect(defs.FIELD_FORMATS).toContain('multiline');
  });
});

describe('the business templates keep to it', () => {
  const all = BUSINESS_TEMPLATES.flatMap((b) => b.functions).map((f) => [f.key, definitionFromTemplate(f, 'ja')] as const);
  it.each(all)('%s', (_, def) => {
    for (const type of def.types) {
      const title = type.fields.find((f) => f.key === type.title);
      expect(title?.type, `${type.key} is called by text`).toBe('text');
      for (const f of type.fields) expect(f.label, `${type.key}.${f.key} has a name people read`).toBeTruthy();
    }
    for (const s of def.screens) {
      expect(s.label?.endsWith('一覧') || s.label?.endsWith('管理'), `${s.key}: a noun of the work`).toBeFalsy();
      expect((s.columns ?? []).length, `${s.key} columns`).toBeLessThanOrEqual(7);
      expect((s.metrics ?? []).length, `${s.key} figures`).toBeLessThanOrEqual(4);
      const type = def.types.find((x) => x.key === s.type);
      for (const c of s.columns ?? []) expect(type?.fields.find((f) => f.key === c)?.format, `${s.key}.${c}`).not.toBe('multiline');
    }
  });
});
