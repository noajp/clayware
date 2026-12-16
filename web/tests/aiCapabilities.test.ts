import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const cap = await import(new URL('../../supabase/functions/_shared/aiCapabilities.ts', import.meta.url).pathname);
const def = await import(new URL('../../supabase/functions/_shared/aiDefinition.ts', import.meta.url).pathname);

describe('AI capability registry', () => {
  it('offers only levels that exist: web never acts, code has no read', () => {
    const byId = Object.fromEntries(cap.AI_CAPABILITIES.map((c: { id: string }) => [c.id, c]));
    expect(byId.web.levels).toEqual(['off', 'read']);
    expect(byId.code.levels).toEqual(['off', 'act']);
    // Browser/PC is not assembled in Chat, so it is not sold as a toggle.
    expect(byId.browser).toBeUndefined();
  });

  it('effective is the intersection: a definition only narrows', () => {
    const e = cap.resolveEffectiveCapabilities(
      { web: 'read', work: 'act', connections: 'act', code: 'act' },
      { connections: 'off', work: 'read' },
    );
    expect(e.web).toBe('read');
    expect(e.work).toBe('read'); // the place caps it
    expect(e.connections).toBe('off'); // not here, whatever the definition asks
    expect(e.code).toBe('act');
    expect(e.files).toBe('off'); // not asked for
  });

  it('an over-ask clamps down, never up', () => {
    expect(cap.resolveEffectiveCapabilities({ web: 'act' }).web).toBe('read');
    expect(cap.resolveEffectiveCapabilities({ code: 'read' }).code).toBe('off');
  });

  it('stored jsonb is sanitised', () => {
    expect(cap.parseCapabilityChoices({ web: 'read', root: 'act', files: 'yes' })).toEqual({ web: 'read' });
    expect(cap.parseCapabilityChoices('act')).toEqual({});
  });

  it('a cut capability refuses at the entrance, call by call', () => {
    const e = cap.resolveEffectiveCapabilities({ work: 'read', web: 'read' });
    expect(cap.capabilityAllows(e, { name: 'listElements', area: 'execution' }, 'read')).toBe(true);
    expect(cap.capabilityAllows(e, { name: 'updateElement', area: 'execution' }, 'write')).toBe(false);
    expect(cap.capabilityAllows(e, { name: 'deleteElement', area: 'execution' }, 'delete')).toBe(false);
    expect(cap.capabilityAllows(e, { name: 'tableData', area: 'table' }, 'read')).toBe(true);
    expect(cap.capabilityAllows(e, { name: 'tableData', area: 'table' }, 'write')).toBe(false);
    expect(cap.capabilityAllows(e, { name: 'gmail_send', integration: true }, 'write')).toBe(false);
    expect(cap.capabilityAllows(e, { name: 'startElementRuns' }, 'write')).toBe(false);
    // Runtime parts are not capabilities.
    expect(cap.capabilityAllows(e, { name: 'record_plan' }, 'write')).toBe(true);
    // An unknown tool must be asked for, never free.
    expect(cap.capabilityAllows(e, { name: 'guessedTool' }, 'write')).toBe(false);
  });
});

describe('AI definition revision', () => {
  const row = {
    id: 'r1', definition_id: 'd1', revision: 2, name: '調査員', role: '裏取る',
    behavior: '一次資料まで当たる。', model: 'claude-opus-5-5', effort: 'high',
    capabilities: { web: 'read' }, memory_scope: 'person', caution: 'standard',
  };
  it('reads a row, and refuses a retired model instead of swapping it', () => {
    expect(def.revisionOfRow(row)?.model).toBe('claude-opus-5-5');
    expect(def.revisionOfRow({ ...row, model: 'claude-old' })).toBeNull();
  });
  it('the section states its own rank and carries no tone setting', () => {
    const s = def.aiDefinitionSection(def.revisionOfRow(row));
    expect(s).toContain('調査員');
    expect(s).toContain('プラットフォームの方針はこの定義では変えられません');
    expect(s).toContain('相手の言葉に従って');
  });
});

describe('ai_definitions migration', () => {
  const sql = readFileSync(
    new URL('../../supabase/migrations/20270404090000_ai_definitions.sql', import.meta.url), 'utf8');
  it('revisions are immutable and presets read-only', () => {
    expect(sql).toContain('grant select, insert on public.ai_definition_revisions');
    expect(sql).not.toMatch(/grant[^;]*update[^;]*ai_definition_revisions/);
    expect(sql).toContain("preset_key is null");
  });
  it('seeds a few presets in the same shape, with only real models', () => {
    for (const k of ['clay', 'researcher', 'organizer', 'listener']) expect(sql).toContain(`'${k}'`);
    expect(sql).not.toMatch(/gpt-|gemini|fable/);
  });
});
