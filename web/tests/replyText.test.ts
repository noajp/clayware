import { describe, expect, it } from 'vitest';
import { replyTextOf } from '../../supabase/functions/_shared/replyText';
import { answerSources, webSourcesOf } from '../../supabase/functions/_shared/webTools';
import { joinCitedLines, withoutSourceList } from '../src/AIP/ai/answerText';

// The assistant message of a web-search answer, as the transcript keeps
// it: the text arrives cut at each citation's edge — mid-sentence after
// "は、", and a lone "。".
const CITED_ANSWER = [
  { type: 'thinking', thinking: '' },
  { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: '吉祥寺 カレー' } },
  { type: 'web_search_tool_result', tool_use_id: 's1', content: [] },
  { type: 'text', text: '吉祥寺のカレーなら、次の 3 軒が定番です。\n\n- **まめ蔵**（欧風カレー）は、' },
  { type: 'text', text: '食べログの吉祥寺カレーランキングで 1 位、評価 3.74 です' },
  { type: 'text', text: '。' },
  { type: 'text', text: '行列のできる超人気店です' },
  { type: 'text', text: '。ビーフに豆のトッピングがおすすめだそうです。\n- **Sajilo Cafe**（ネパールカレー）は、' },
  { type: 'text', text: 'ランキング 3 位で、評価 3.59 です' },
  { type: 'text', text: '。' },
  { type: 'text', text: 'とろとろのチーズナンが名物です' },
  { type: 'text', text: '。\n- **シフク食堂**は、' },
  { type: 'text', text: '「相がけカレー」が人気で、昼は列ができます' },
  { type: 'text', text: '。\n\n初めてなら、まめ蔵が無難です。' },
];

describe('replyTextOf', () => {
  it('joins a cited answer back into the sentences it was cut from', () => {
    expect(replyTextOf(CITED_ANSWER)).toBe(
      '吉祥寺のカレーなら、次の 3 軒が定番です。\n\n'
      + '- **まめ蔵**（欧風カレー）は、食べログの吉祥寺カレーランキングで 1 位、評価 3.74 です。行列のできる超人気店です。ビーフに豆のトッピングがおすすめだそうです。\n'
      + '- **Sajilo Cafe**（ネパールカレー）は、ランキング 3 位で、評価 3.59 です。とろとろのチーズナンが名物です。\n'
      + '- **シフク食堂**は、「相がけカレー」が人気で、昼は列ができます。\n\n'
      + '初めてなら、まめ蔵が無難です。',
    );
  });

  it('leaves no line that is only punctuation', () => {
    const lines = replyTextOf(CITED_ANSWER).split('\n');
    expect(lines.filter((l) => /^[。、．，.]+$/.test(l.trim()))).toEqual([]);
    expect(lines.filter((l) => l.startsWith('- ')).every((l) => l.endsWith('。'))).toBe(true);
  });

  it('keeps the spaces at a citation edge inside a sentence', () => {
    expect(replyTextOf([
      { type: 'text', text: 'The shop is rated ' },
      { type: 'text', text: '3.74 on Tabelog' },
      { type: 'text', text: ', and it is busy at lunch.' },
    ])).toBe('The shop is rated 3.74 on Tabelog, and it is busy at lunch.');
  });

  it('starts a new paragraph after a search or a tool call between the words', () => {
    expect(replyTextOf([
      { type: 'text', text: '調べます。' },
      { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} },
      { type: 'web_search_tool_result', tool_use_id: 's1', content: [] },
      { type: 'text', text: '見つかりました' },
      { type: 'text', text: '。' },
      { type: 'tool_use', id: 't1', name: 'listElements', input: {} },
    ])).toBe('調べます。\n\n見つかりました。');
  });

  it('drops empty stretches and reads nothing from a missing content', () => {
    expect(replyTextOf([{ type: 'text', text: '  ' }, { type: 'tool_use' }, { type: 'text', text: '\n答え\n' }])).toBe('答え');
    expect(replyTextOf([{ type: 'tool_use' }])).toBe('');
    expect(replyTextOf(null)).toBe('');
    expect(replyTextOf(undefined)).toBe('');
  });
});

describe('answerSources', () => {
  it('puts the pages the answer cited or read before the rest of the search results', () => {
    const { sources } = webSourcesOf([{
      role: 'assistant',
      content: [
        { type: 'web_search_tool_result', content: [
          { url: 'https://retty.me/a', title: 'Retty' },
          { url: 'https://tabelog.com/rank', title: '食べログ' },
          { url: 'https://kichifan.com/curry', title: 'キチファン' },
        ] },
        { type: 'text', text: '1 位です', citations: [{ url: 'https://tabelog.com/rank', title: '食べログ' }] },
        { type: 'web_fetch_tool_result', content: { type: 'web_fetch_result', url: 'https://kichifan.com/curry', content: { title: 'キチファン' } } },
      ],
    }]);
    expect(sources.map((s) => [s.host, !!s.cited])).toEqual([
      ['retty.me', false], ['tabelog.com', true], ['kichifan.com', true],
    ]);
    expect(answerSources(sources).map((s) => s.host)).toEqual(['tabelog.com', 'kichifan.com', 'retty.me']);
    expect(answerSources(sources, 2)).toHaveLength(2);
  });
});

describe('withoutSourceList', () => {
  const body = '初めてなら、まめ蔵が無難です。';
  it('drops a closing source list the links under the answer repeat', () => {
    expect(withoutSourceList(`${body}\n\n出典:\n- 食べログ「ランキング」https://tabelog.com/rank/\n- キチファン https://kichifan.com/`)).toBe(body);
    expect(withoutSourceList(`${body}\n\n**出典**\n1. https://a.example\n2. https://b.example\n`)).toBe(body);
    expect(withoutSourceList(`${body}\n\n## Sources\n\n- https://a.example`)).toBe(body);
  });

  it('leaves an answer alone when its last paragraph is not only a source list', () => {
    const ending = `${body}\n\n出典: 食べログのランキングによると、まめ蔵が 1 位です。`;
    expect(withoutSourceList(ending)).toBe(ending);
    const list = `${body}\n\n- まめ蔵\n- リトルスパイス`;
    expect(withoutSourceList(list)).toBe(list);
    const mixed = `${body}\n\n出典:\n- https://a.example\n補足です。`;
    expect(withoutSourceList(mixed)).toBe(mixed);
    expect(withoutSourceList('出典:\n- https://a.example')).toBe('出典:\n- https://a.example');
  });
});

describe('joinCitedLines', () => {
  // The curry answer as it was saved: its text pieces joined with "\n".
  const saved = '吉祥寺のカレーなら、次の 3 軒が定番です。\n\n'
    + '- **まめ蔵**（欧風カレー）は、\n食べログで 1 位、評価 3.74 です\n。\n行列のできる超人気店です\n。ビーフがおすすめです。\n'
    + '- **シフク食堂**は、\n「相がけカレー」が人気です\n。\n\n初めてなら、まめ蔵が無難です。';

  it('runs a saved cited answer back into its sentences and list items', () => {
    expect(joinCitedLines(saved)).toBe(replyTextOf([{ type: 'text', text: '吉祥寺のカレーなら、次の 3 軒が定番です。\n\n'
      + '- **まめ蔵**（欧風カレー）は、食べログで 1 位、評価 3.74 です。行列のできる超人気店です。ビーフがおすすめです。\n'
      + '- **シフク食堂**は、「相がけカレー」が人気です。\n\n初めてなら、まめ蔵が無難です。' }]));
  });

  it('leaves list items, headings, tables and code as their own lines', () => {
    const text = '## 結果\n| 数 | 個数 |\n|---|---|\n| 1 | 1 |\n\n```\nprint(1)\nprint(2)\n```\n- a\n- b\n1. c\n> 引用';
    expect(joinCitedLines(text)).toBe(text);
  });
});
