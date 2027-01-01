import { describe, expect, it } from 'vitest';

const { RESEARCH_METHOD } = await import(
  new URL('../../supabase/functions/_shared/researchMethod.ts', import.meta.url).pathname
);
const { GUIDE_PRINCIPLES } = await import(
  new URL('../../supabase/functions/_shared/claywareGuide.ts', import.meta.url).pathname
);
const { COPILOT_SYSTEM_PROMPT } = await import(
  new URL('../../supabase/functions/_shared/copilotTurn.ts', import.meta.url).pathname
);
const { systemPrompt } = await import(
  new URL('../../supabase/functions/clay/context.ts', import.meta.url).pathname
);
const { conversationSystemPrompt } = await import(
  new URL('../../supabase/functions/clay/conversation.ts', import.meta.url).pathname
);

describe('B3 deep research', () => {
  it('gives the Agent itself the same method the external guide promises', () => {
    const surfaces = [
      GUIDE_PRINCIPLES,
      COPILOT_SYSTEM_PROMPT,
      systemPrompt({ name: 'Agent', instructions: null }),
      conversationSystemPrompt('Agent'),
    ];

    for (const surface of surfaces) {
      expect(surface).toContain('調査のやり方');
      expect(surface).toContain(RESEARCH_METHOD);
    }
  });

  it('separates a simple fact from research that needs primary sources and cross-checking', () => {
    expect(RESEARCH_METHOD).toContain('単純な現在の事実');
    expect(RESEARCH_METHOD).toContain('答えが変わる論点ごとに分解');
    expect(RESEARCH_METHOD).toContain('一次ソース');
    expect(RESEARCH_METHOD).toContain('検索結果の要約だけで結論にせず');
    expect(RESEARCH_METHOD).toContain('突き合わせる');
    expect(RESEARCH_METHOD).toContain('確認できたこと・推定・分からなかったこと');
  });

  it('tells each working surface where the sourced result belongs', () => {
    expect(systemPrompt({ name: 'Agent', instructions: null })).toContain('save_artifact');
    expect(systemPrompt({ name: 'Agent', instructions: null })).toContain('unconfirmed');
    expect(COPILOT_SYSTEM_PROMPT).toContain('startElementRuns');
    expect(COPILOT_SYSTEM_PROMPT).toContain('ファイルの中では重要な事実に出典 URL');
    expect(GUIDE_PRINCIPLES).toContain('調査報告としてファイルに残す');
  });
});
