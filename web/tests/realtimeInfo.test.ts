import { describe, expect, it } from 'vitest';

const { runRealtimeInfo } = await import(
  new URL('../../supabase/functions/_shared/realtimeInfo.ts', import.meta.url).pathname
);

function response(text: string, ok = true, status = 200) {
  return { ok, status, text: async () => text };
}

const AREA = {
  offices: { '130000': { name: '東京都', parent: '010300' } },
  class10s: { '130010': { name: '東京地方', parent: '130000' } },
  class15s: { '130012': { name: '多摩東部', parent: '130010' } },
  class20s: { '1320390': { name: '武蔵野市', parent: '130012' } },
};
const FORECAST = [
  {
    publishingOffice: '気象庁',
    reportDatetime: '2026-12-13T11:00:00+09:00',
    timeSeries: [
      {
        timeDefines: ['2026-12-13T11:00:00+09:00', '2026-12-14T00:00:00+09:00'],
        areas: [{ area: { name: '東京地方', code: '130010' }, weatherCodes: ['100', '201'], weathers: ['晴れ', 'くもり　時々　雨'], winds: ['北の風', '南の風'], waves: ['０．５メートル', '１メートル'] }],
      },
      {
        timeDefines: ['2026-12-13T12:00:00+09:00', '2026-12-13T18:00:00+09:00'],
        areas: [{ area: { name: '東京地方', code: '130010' }, pops: ['0', '20'] }],
      },
      {
        timeDefines: ['2026-12-13T09:00:00+09:00', '2026-12-14T00:00:00+09:00'],
        areas: [{ area: { name: '東京', code: '44132' }, temps: ['12', '5'] }],
      },
    ],
  },
  {
    publishingOffice: '気象庁',
    reportDatetime: '2026-12-13T11:00:00+09:00',
    timeSeries: [{
      timeDefines: ['2026-12-14T00:00:00+09:00'],
      areas: [{ area: { name: '東京地方', code: '130010' }, weatherCodes: ['201'], pops: ['40'], reliabilities: ['B'] }],
    }],
  },
];

describe('B7 realtime info', () => {
  it('gives the server clock in a named zone', async () => {
    const out = await runRealtimeInfo({ kind: 'datetime', timezone: 'Asia/Tokyo' }, fetch, new Date('2026-12-13T05:00:00Z'));
    expect(out.ok).toBe(true);
    expect(out.data).toMatchObject({ timezone: 'Asia/Tokyo', utc: '2026-12-13T05:00:00.000Z' });
    expect((out.data as { local: string }).local).toContain('2026/12/13');
    expect((out.data as { local: string }).local).toContain('14:00:00');
  });

  it('resolves a city to its JMA office and keeps issue time and attribution', async () => {
    const seen: string[] = [];
    const f = async (url: string) => {
      seen.push(url);
      return response(JSON.stringify(url.includes('area.json') ? AREA : FORECAST));
    };
    const out = await runRealtimeInfo({ kind: 'weather', place: '武蔵野市' }, f);
    expect(out.ok).toBe(true);
    expect(seen[1]).toContain('/130000.json');
    expect(out.data).toMatchObject({
      area: '東京地方',
      issuedAt: '2026-12-13T11:00:00+09:00',
      editedBy: '気象庁の天気予報をもとにClayware作成',
    });
    const data = out.data as { days: { weather: string }[]; precipitation: { probabilityPercent: number }[] };
    expect(data.days[1].weather).toContain('くもり');
    expect(data.precipitation[1].probabilityPercent).toBe(20);
  });

  it('reads one GDELT request and labels seen time honestly', async () => {
    let calls = 0;
    const f = async (url: string) => {
      calls++;
      expect(url).toContain('mode=ArtList');
      return response(JSON.stringify({ articles: [{
        title: 'A headline', url: 'https://example.com/a', domain: 'example.com',
        seendate: '20261213T041500Z', language: 'English', sourcecountry: 'Japan',
      }] }));
    };
    const out = await runRealtimeInfo({ kind: 'news', query: 'Japan AI', hours: 24 }, f);
    expect(calls).toBe(1);
    expect((out.data as { articles: { seenAt: string }[] }).articles[0].seenAt).toBe('2026-12-13T04:15:00Z');
    expect((out.data as { note: string }).note).toContain('発表時刻そのものではありません');
  });

  it('does not retry a GDELT rate limit', async () => {
    let calls = 0;
    const f = async () => { calls++; return response('Please limit requests to one every 5 seconds', false, 429); };
    const out = await runRealtimeInfo({ kind: 'news', query: 'Japan' }, f);
    expect(out.ok).toBe(false);
    expect(out.error).toContain('HTTP 429');
    expect(calls).toBe(1);
  });

  it('calculates a cross rate from the ECB fixing and says it is not tradable', async () => {
    const xml = `<Cube><Cube time='2026-12-11'><Cube currency='USD' rate='1.0820'/><Cube currency='JPY' rate='174.42'/></Cube></Cube>`;
    const out = await runRealtimeInfo({ kind: 'fx', from: 'USD', to: 'JPY' }, async () => response(xml));
    expect(out.ok).toBe(true);
    expect(out.data).toMatchObject({ fixingDate: '2026-12-11', calculated: true });
    expect((out.data as { rate: number }).rate).toBeCloseTo(161.2014787, 6);
    expect((out.data as { note: string }).note).toContain('取引価格や場中価格ではありません');
  });
});
