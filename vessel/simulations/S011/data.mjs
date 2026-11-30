#!/usr/bin/env node
// scenario.md の表から、派遣先が送ってくるファイル（Koelvers の CSV、Hazelaar の署名した PDF）と銀行の明細の CSV を data/ に書き出す。
// 使い方: node vessel/simulations/S011/data.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, 'data')
mkdirSync(OUT, { recursive: true })
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)

// 稼働（月〜土。null は稼働なし）
const WEEKS = { 'W49': '2026-11-30', 'W50': '2026-12-07', 'W51': '2026-12-14' }
const HOURS = {
  'PL-101': { W49: [8, 8, 8, 8, 8, 5], W50: [9, 9, 9, 9, 8, null], W51: [8, 8, 8, 8, 8, null] },
  'PL-102': { W49: [8, 8, 8, 9.5, 8, null], W50: [8, 8, 8, 8, 8, null], W51: [8, 8, 8, 8, 8, 4] },
  'PL-201': { W49: [8, 8, 8, 8, 8, null], W50: [8, 8, 8, 8, 10, null], W51: [8, 8, 8, 8, null, null] },
}
const KOELVERS = [['PL-101', 'KV-7731', '【架空】Daan Verhoeven-Okafor'], ['PL-102', 'KV-7745', '【架空】Agnieszka Wróblewska-de Graaf']]

// 入退場の端末の時刻：07:00 に入り、休憩 0.5 時間、Hours はその差
const clock = (h) => {
  const end = 7 * 60 + Math.round((h + 0.5) * 60)
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
}
const koelversCsv = (week, fix = {}) => {
  const rows = ['Badge,Name,Date,Start,End,Break,Hours']
  for (const [pl, badge, name] of KOELVERS) HOURS[pl][week].forEach((h0, i) => {
    const date = addDays(WEEKS[week], i)
    const h = fix[`${pl}|${date}`] ?? h0
    if (h == null) return
    rows.push([badge, `"${name}"`, date, '07:00', clock(h), '0.5', h].join(','))
  })
  return rows.join('\n') + '\n'
}
for (const w of Object.keys(WEEKS)) writeFileSync(join(OUT, `koelvers-${w}.csv`), koelversCsv(w))
// 2026-12-15 に送り直された 2026-W49（PL-102 の 2026-12-03 を 9.5 → 8）
writeFileSync(join(OUT, 'koelvers-W49-corrected.csv'), koelversCsv('W49', { 'PL-102|2026-12-03': 8 }))

// Hazelaar の週の稼働の用紙（署名つき）。PDF の標準フォントは【架空】と ı を書けないので、用紙の文字をそのまま UTF-8 のテキストにした
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
for (const w of Object.keys(WEEKS)) {
  const lines = [
    '【架空】Hazelaar Metaalbewerking B.V. — Weekly timesheet (agency staff)',
    'Agency: 【架空】Kempenstroom Uitzendgroep B.V.',
    'Placement: PL-201    Employee: E-2057 【架空】Mehmet Yıldırım-Bakker    Role: Welder',
    `Week commencing (Monday): ${WEEKS[w]}    ISO week: 2026-${w}`,
    '',
    ...HOURS['PL-201'][w].map((h, i) => `${DAYS[i]} ${addDays(WEEKS[w], i)}: ${h == null ? '-' : h} hours`),
    '',
    `Total: ${HOURS['PL-201'][w].reduce((a, h) => a + (h ?? 0), 0)} hours`,
    'Hours approved and signed by the site supervisor.',
    'Signed by: 【架空】Ingrid Bos-Nakamura',
    'Signer\'s role: site supervisor',
  ]
  writeFileSync(join(OUT, `hazelaar-${w}.txt`), lines.join('\n') + '\n')
}

// 銀行の明細（行の Date の日に、その日の明細として取り込む）
const BANK = [
  ['B-0101', 'Regular', '2026-12-18', '2375.10', 'BRABANTSE KOELVERS BV', 'F26-0101'],
  ['B-0102', 'G', '2026-12-18', '783.00', 'BRABANTSE KOELVERS BV', 'F26-0101'],
  ['B-0103', 'Regular', '2026-12-21', '1310.40', 'HAZELAAR METAALBEWERKING', 'F26-0102'],
  ['B-0104', 'Regular', '2026-12-29', '2220.32', 'BRABANTSE KOELVERS BV', 'F26-0103 C26-0001'],
  ['B-0105', 'G', '2026-12-29', '754.41', 'BRABANTSE KOELVERS BV', 'F26-0103'],
  ['B-0106', 'G', '2026-12-30', '459.00', 'HAZELAAR METAALBEWERKING', 'WEEK 50 G'],
  ['B-0107', 'Regular', '2027-01-04', '1392.30', 'HAZELAAR METAALBEWERKING', 'F26-0104'],
  ['B-0108', 'Regular', '2027-01-05', '2367.82', 'BRABANTSE KOELVERS BV', 'F26-0105'],
  ['B-0109', 'G', '2027-01-05', '780.60', 'BRABANTSE KOELVERS BV', 'F26-0105'],
]
for (const day of [...new Set(BANK.map((b) => b[2]))]) {
  const rows = ['Transaction ID,Account,Date,Amount,Counterparty,Reference', ...BANK.filter((b) => b[2] === day).map((b) => b.join(','))]
  writeFileSync(join(OUT, `bank-${day}.csv`), rows.join('\n') + '\n')
}
console.log('data/ written')
