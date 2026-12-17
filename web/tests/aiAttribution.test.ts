import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { forkKeptMessages } from '@/AIP/ai/copilotQueue';
import {
  parseAiAttribution, toKeptMessages, withCheckedAttribution, type CopilotMessage,
} from '@/AIP/ai/useClaywareCopilot';

// Who said what: every kept answer carries the AI as they stood then
// (definition, immutable revision, face, name, run) in the one record
// the panel renders, ai_sessions.messages. Switching or editing an AI
// never re-signs the past, a turn in flight finishes under the
// revision pinned when it began, and an answer kept before AIs
// existed stays unattributed — never guessed from the current pick.
const session = await import(new URL('../../supabase/functions/_shared/copilotSession.ts', import.meta.url).pathname);
const dbMod = await import(new URL('../../supabase/functions/_shared/aiDefinitionDb.ts', import.meta.url).pathname);

const researcher = {
  definitionId: 'd1', revisionId: 'r2', revision: 2, name: '調査員',
  avatarUrl: null, avatarColor: '#4a6fc9', runId: 'run1',
};
const organizer = {
  definitionId: 'd2', revisionId: 'r9', revision: 1, name: '段取り屋',
  avatarUrl: null, avatarColor: '#c94a4a', runId: 'run2',
};

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const run = async () => ({
      data: tables[table].find((r) => filters.every(([k, v]) => (r[k] ?? null) === v)) ?? null,
      error: null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = {
      select: () => q,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      is: (k: string, v: unknown) => { filters.push([k, v]); return q; },
      maybeSingle: run,
    };
    return q;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from } as any;
}

const revision = (extra: Row = {}): Row => ({
  id: 'r2', definition_id: 'd1', revision: 2, name: '調査員', role: '裏取る',
  behavior: '一次資料まで当たる。', model: 'claude-sonnet-5-5', effort: 'high',
  capabilities: { web: 'read' }, memory_scope: 'person', caution: 'standard',
  avatar_url: null, avatar_color: '#4a6fc9', ...extra,
});

describe('the kept record', () => {
  it('a switch mid-conversation leaves each answer with its own AI', () => {
    const kept: CopilotMessage[] = [
      { role: 'user', content: '調べて' },
      session.resumedAssistantMessage({ text: '裏取れた', ai: researcher }),
      { role: 'user', content: '次は段取り' },
      session.resumedAssistantMessage({ text: '並べた', ai: organizer }),
    ];
    expect(withCheckedAttribution(kept).map((m) => m.ai?.name ?? null))
      .toEqual([null, '調査員', null, '段取り屋']);
    // Cutting back or annotating (toKeptMessages) and forking both
    // keep the signature with the words.
    expect(toKeptMessages(kept).map((m) => m.ai?.revisionId ?? null))
      .toEqual([null, 'r2', null, 'r9']);
    expect(forkKeptMessages(kept, 3).map((m) => m.ai?.revisionId ?? null))
      .toEqual([null, 'r2', null, 'r9']);
  });

  it('answers kept before AIs existed stay blank, never guessed', () => {
    const kept: CopilotMessage[] = [
      { role: 'user', content: '昔の質問' },
      { role: 'assistant', content: '昔の答え' },
      session.stoppedAssistantMessage({ text: '途中' }),
    ];
    expect(withCheckedAttribution(kept).every((m) => m.ai === undefined)).toBe(true);
    expect(session.resumedAssistantMessage({ text: '答え' }).ai).toBeUndefined();
  });

  it('a malformed attribution shows as none, and the person never carries one', () => {
    expect(parseAiAttribution(researcher)).toEqual(researcher);
    expect(parseAiAttribution({ ...researcher, name: 3 })).toBeUndefined();
    expect(parseAiAttribution({ ...researcher, revision: '2' })).toBeUndefined();
    expect(parseAiAttribution({ definitionId: 'd1', name: '調査員' })).toBeUndefined();
    expect(parseAiAttribution('調査員')).toBeUndefined();
    const kept = withCheckedAttribution([
      { role: 'user', content: 'q', ai: researcher },
      { role: 'assistant', content: 'a', ai: { ...researcher, extra: 'x' } as never },
    ]);
    expect(kept[0].ai).toBeUndefined();
    expect(kept[1].ai).toEqual(researcher); // unknown fields do not ride along
  });
});

describe('the turn in flight', () => {
  it('the pinned revision reads back as it stood, edited or archived meanwhile', async () => {
    const tables: Record<string, Row[]> = {
      ai_definitions: [{
        id: 'd1', preset_key: null, based_on_preset_key: null,
        current_revision_id: 'r3', archived_at: '2026-12-17T00:00:00Z',
      }],
      ai_definition_revisions: [
        revision(),
        revision({ id: 'r3', revision: 3, name: '改名後', avatar_color: '#000000' }),
      ],
    };
    const ai = await dbMod.loadAiRevision(fakeDb(tables), 'r2');
    expect(ai).toMatchObject({ definitionId: 'd1', revisionId: 'r2', revision: 2, name: '調査員' });
    // Unknown, or someone else's (RLS returns nothing): no attribution.
    expect(await dbMod.loadAiRevision(fakeDb(tables), 'nope')).toBeNull();
  });

  it('only a fresh message takes the current AI; the rest finish under the pin', () => {
    const driver = readFileSync(
      new URL('../../supabase/functions/clay/engine/drivers/chat.ts', import.meta.url), 'utf8');
    expect(driver).toContain('const sessionAi = isMessage');
    expect(driver).toContain('loadAiRevision(userDb, run.transcript.turnAiRevisionId)');
    expect(driver).toContain('turnAiRevisionId: sessionAi.revisionId');
    // Every kept assistant turn goes through the two signed builders:
    // no driver path appends a bare assistant message of its own.
    expect(driver).not.toContain('role: "assistant",\n        content:');
    expect(driver.match(/resumedAssistantMessage\(/g)).toHaveLength(1); // the signed wrapper
    expect(driver.match(/stoppedAssistantMessage\(/g)).toHaveLength(1);
  });

  it('the screen shows the face and name the answer carries', () => {
    const view = readFileSync(new URL('../src/AIP/ai/CopilotMessages.tsx', import.meta.url), 'utf8');
    expect(view).toContain('message.ai &&');
    expect(view).toContain('name={message.ai.name}');
  });
});
