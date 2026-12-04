import { describe, expect, it } from 'vitest';

// Scheduling from a chat (_shared/automationTools.ts): the cron is checked
// and bounded, an automation without a harness carries its own steps and
// connectors in the sections the engine reads, and the catalog lets the
// panel set schedules while runs and conversations only read them.

const SHARED = new URL('../../supabase/functions/_shared/', import.meta.url).pathname;
const auto = await import(/* @vite-ignore */ SHARED + 'automationTools.ts') as unknown as {
  checkedSchedule: (cron: unknown, tz: string, now: Date) => { cron: string; next: Date; reads: string } | { error: string };
  validTimeZone: (raw: unknown) => string | null;
  workflowOf: (steps: string, connectors: string[]) => string;
  connectorWarnings: (names: string[], rows: { name: string; preset?: string | null; enabled?: boolean | null; last_test?: { ok?: boolean; code?: string } | null }[]) => string[];
};
const def = await import(/* @vite-ignore */ SHARED + 'activity/definition.ts') as unknown as {
  parseDefinition: (body: string) => { sections: { procedure: string }; connectors: string[] };
};
const catalog = await import(/* @vite-ignore */ SHARED + 'catalog.ts') as unknown as {
  catalogTool: (n: string) => unknown;
  decideCall: (entry: string, tool: unknown, input: Record<string, unknown>) => string;
};

describe('checkedSchedule', () => {
  const now = new Date('2026-11-30T03:00:00Z'); // 12:00 in Tokyo, a Monday
  it('reads a weekly cron in the time zone and says when it next runs', () => {
    const r = auto.checkedSchedule('0 9  * * 1', 'Asia/Tokyo', now);
    expect('error' in r ? r.error : r.cron).toBe('0 9 * * 1');
    if (!('error' in r)) {
      expect(r.reads).toBe('毎週月曜 09:00');
      expect(r.next.toISOString()).toBe('2026-12-07T00:00:00.000Z');
    }
  });
  it('refuses an unreadable cron, an empty one, and one tighter than 15 minutes', () => {
    expect(auto.checkedSchedule('every monday', 'Asia/Tokyo', now)).toHaveProperty('error');
    expect(auto.checkedSchedule('', 'Asia/Tokyo', now)).toHaveProperty('error');
    const tight = auto.checkedSchedule('*/5 * * * *', 'Asia/Tokyo', now) as { error: string };
    // The refusal tells the model to ask, not to make a 15-minute one in its place.
    expect(tight.error).toContain('人に聞いて');
    expect(auto.checkedSchedule('*/15 * * * *', 'Asia/Tokyo', now)).not.toHaveProperty('error');
  });
});

describe('validTimeZone and workflowOf', () => {
  it('defaults to Tokyo and refuses an unknown zone', () => {
    expect(auto.validTimeZone(undefined)).toBe('Asia/Tokyo');
    expect(auto.validTimeZone('America/New_York')).toBe('America/New_York');
    expect(auto.validTimeZone('Mars/Base')).toBeNull();
  });
  it('writes steps and connectors where the engine reads them', () => {
    const body = auto.workflowOf('1. Gmail で問い合わせを探す\n2. 要約を書く', ['Gmail', ' ']);
    const parsed = def.parseDefinition(body);
    expect(parsed.sections.procedure).toContain('Gmail で問い合わせを探す');
    expect(parsed.connectors).toEqual(['Gmail']);
    expect(auto.workflowOf('手順', [])).not.toContain('使うコネクタ');
  });
});

describe('who may schedule', () => {
  it('lets the panel set and change schedules; runs and conversations only read them', () => {
    const schedule = catalog.catalogTool('scheduleWork');
    const list = catalog.catalogTool('listAutomations');
    expect(catalog.decideCall('panel', schedule, {})).toBe('allow');
    for (const entry of ['element', 'conversation']) {
      expect(catalog.decideCall(entry, schedule, {}), entry).toBe('deny');
      expect(catalog.decideCall(entry, catalog.catalogTool('updateAutomation'), {}), entry).toBe('deny');
      expect(catalog.decideCall(entry, list, {}), entry).toBe('allow');
    }
  });
});

describe('the schedule floor sees every firing', () => {
  it('refuses a schedule whose firings come 10 minutes apart even when the next gap looks long', () => {
    const now = new Date('2026-11-30T00:55:00Z'); // 9:55 in Tokyo
    expect(auto.checkedSchedule('0,50 * * * *', 'Asia/Tokyo', now)).toHaveProperty('error');
    expect(auto.checkedSchedule('0 9,18 * * *', 'Asia/Tokyo', now)).not.toHaveProperty('error');
  });
});

describe('editing the steps on the screen keeps the connectors', () => {
  it('carries the connectors section of the workflow it replaces', async () => {
    const wg = await import('@/Function/shared/workflowGraph');
    const g = wg.graphFromWorkflow('# 進め方\n1. 受信を読む\n2. まとめる\n');
    const kept = wg.workflowKeepingSections(g, '## 手順\n1. 古い\n\n## 使うコネクタ\n- Gmail\n');
    expect(def.parseDefinition(kept).connectors).toEqual(['Gmail']);
    expect(def.parseDefinition(kept).sections.procedure).toContain('受信を読む');
    expect(wg.workflowKeepingSections(g, '')).toBe(wg.workflowFromGraph(g));
  });
});

describe('a schedule is told when its connectors cannot work', () => {
  const gmail = { name: 'Gmail', preset: 'gmail', enabled: true, last_test: { ok: false, code: 'auth_failed' } };
  it('flags an expired sign-in, a missing connection, and a turned-off one', () => {
    const out = auto.connectorWarnings(['Gmail', 'Slack', 'Drive'], [gmail, { name: 'Drive', enabled: false, last_test: { ok: true } }]);
    expect(out).toHaveLength(3);
    expect(out[0]).toContain('サインインが切れています（auth_failed）');
    expect(out[1]).toContain('「Slack」はこの Space に接続されていません');
    expect(out[2]).toContain('無効');
  });
  it('says nothing for a working connection, matched by name the way a run matches it', () => {
    expect(auto.connectorWarnings(['gmail'], [{ ...gmail, last_test: { ok: true, code: 'connected' } }])).toEqual([]);
    expect(auto.connectorWarnings([], [gmail])).toEqual([]);
    // One working row of two with the name is enough for the run.
    expect(auto.connectorWarnings(['Gmail'], [gmail, { name: 'Gmail', last_test: { ok: true } }])).toEqual([]);
  });
  it('checks the names a firing reads back from the steps, not the raw ones', () => {
    const live = [{ ...gmail, last_test: { ok: true } }];
    // A note on the name is cut off when the workflow is read, as at firing.
    const named = def.parseDefinition(auto.workflowOf('受信箱を見る', ['Gmail（読み取り）'])).connectors;
    expect(auto.connectorWarnings(named, live)).toEqual([]);
    // A connectors section written inside the steps limits the firing too.
    const inSteps = def.parseDefinition(auto.workflowOf('受信箱を見る\n\n## 使うコネクタ\n- Slack', [])).connectors;
    expect(auto.connectorWarnings(inSteps, live)[0]).toContain('「Slack」はこの Space に接続されていません');
  });
});
