import { describe, expect, it } from 'vitest';

const { runSocialSearch, plainText, SOCIAL_SEARCH_TOOLS } = await import(
  new URL('../../supabase/functions/_shared/socialSearch.ts', import.meta.url).pathname
);
const { RESEARCH_METHOD } = await import(
  new URL('../../supabase/functions/_shared/researchMethod.ts', import.meta.url).pathname
);

const NOW = new Date('2026-12-12T00:00:00Z');

function fakeFetch(routes: Record<string, { status?: number; body: unknown }>, seen: string[] = []) {
  return async (url: string) => {
    seen.push(url);
    const host = new URL(url).host;
    const route = routes[host];
    if (!route) throw new Error(`no route ${host}`);
    return { ok: (route.status ?? 200) < 300, status: route.status ?? 200, json: async () => route.body };
  };
}

const HN = {
  hits: [
    { objectID: '1', title: 'Excel pain', author: 'ann', created_at: '2026-12-01T00:00:00Z', points: 42, num_comments: 7, story_text: '' },
    { objectID: '2', story_title: 'Excel pain', author: 'bob', created_at: '2026-12-02T00:00:00Z', comment_text: '<p>We &quot;automated&quot; it &amp; still copy by hand</p>' },
  ],
};
const QIITA = [{
  title: 'Excel転記をやめたい', body: '# つらい\n毎朝 **手で** 転記している。', url: 'https://qiita.com/a/items/1',
  created_at: '2026-12-03T00:00:00+09:00', likes_count: 5, comments_count: 2, user: { id: 'taro' },
}];
const GITHUB = {
  items: [{
    title: 'Copy paste between sheets breaks', body: 'Every week we do this by hand.', html_url: 'https://github.com/x/y/issues/9',
    created_at: '2026-12-04T00:00:00Z', comments: 3, user: { login: 'cat' }, reactions: { total_count: 4 },
  }],
};

describe('B4 social search', () => {
  it('reads posts where they live, with who, when and the URL', async () => {
    const seen: string[] = [];
    const out = await runSocialSearch({ query: 'excel 転記', sinceDays: 30 },
      fakeFetch({ 'hn.algolia.com': { body: HN }, 'qiita.com': { body: QIITA }, 'api.github.com': { body: GITHUB } }, seen), NOW);
    expect(out.ok).toBe(true);
    const data = out.data as { sources: { source: string; status: string; count: number }[]; posts: Record<string, unknown>[] };
    expect(data.sources.map((s) => [s.source, s.status, s.count])).toEqual([
      ['hackernews', 'ok', 2], ['qiita', 'ok', 1], ['github', 'ok', 1],
    ]);
    const comment = data.posts.find((p) => p.kind === 'comment');
    expect(comment).toMatchObject({ author: 'bob', url: 'https://news.ycombinator.com/item?id=2' });
    expect(comment?.text).toContain('still copy by hand');
    expect(data.posts.find((p) => p.source === 'qiita')).toMatchObject({ author: 'taro', score: 5 });
    expect(data.posts.find((p) => p.source === 'github')).toMatchObject({ author: 'cat', comments: 3 });
    // The window reaches every source in its own syntax.
    expect(seen.find((u) => u.includes('hn.algolia.com'))).toContain('numericFilters');
    expect(decodeURIComponent(seen.find((u) => u.includes('qiita.com')) ?? '')).toContain('created:>=2026-11-12');
    expect(decodeURIComponent(seen.find((u) => u.includes('api.github.com')) ?? '')).toContain('is:issue');
  });

  it('a failing source says so instead of reading as silence', async () => {
    const out = await runSocialSearch({ query: 'x' },
      fakeFetch({ 'hn.algolia.com': { body: HN }, 'qiita.com': { status: 429, body: {} }, 'api.github.com': { body: GITHUB } }), NOW);
    expect(out.ok).toBe(true);
    const data = out.data as { sources: { source: string; status: string; error?: string }[] };
    expect(data.sources.find((s) => s.source === 'qiita')).toMatchObject({ status: 'error', error: 'HTTP 429' });
  });

  it('fails only when nothing could be searched', async () => {
    const out = await runSocialSearch({ query: 'x', sources: ['qiita'] },
      fakeFetch({ 'qiita.com': { status: 500, body: {} } }), NOW);
    expect(out.ok).toBe(false);
    expect(out.error).toContain('qiita: HTTP 500');
  });

  it('the method sends firsthand questions here and keeps indexed snippets apart', () => {
    expect(RESEARCH_METHOD).toContain('socialSearch');
    expect(RESEARCH_METHOD).toContain('site: 絞り込み');
    expect(RESEARCH_METHOD).toContain('声の多さを事実の証明にしない');
    expect(SOCIAL_SEARCH_TOOLS[0].description).toContain('「声がなかった」ではない');
    expect(plainText('<p>a &amp; b</p>')).toBe('a & b');
  });
});
