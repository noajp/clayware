#!/usr/bin/env node
// S005 の試験のデータ（scenario.md の表）を、器の取り込み口が読む CSV に書き出す。
// 使い方: node vessel/simulations/S005/data.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const write = (name, header, rows) => writeFileSync(join(HERE, name), [header, ...rows.map((r) => r.join(','))].join('\n') + '\n')

const CONTRACT_HEADER = '契約番号,顧客の識別子,顧客名,プラン,開始日,終わりの日,年額,請求日'
const K = {
  K1: ['K1', 'acct_1001', '【架空】Brazos Kettle Logistics LLC', 'Growth', '2026-03-01', '2027-02-28', '12000.00', '2026-03-01'],
  K2: ['K2', 'acct_1002', '【架空】Caliche Bend Health Inc.', 'Scale', '2026-09-15', '2027-09-14', '30000.00', '2026-09-15'],
  K3: ['K3', 'acct_1003', '【架空】Sotol Ridge Outdoor Co.', 'Growth', '2026-10-01', '2027-09-30', '12000.00', '2026-10-01'],
  K4: ['K4', 'acct_1004', '【架空】Quillan Freight Partners', 'Growth', '2026-11-10', '2027-11-09', '12000.00', '2026-11-10'],
}
write('contracts-2026-10-01.csv', CONTRACT_HEADER, [K.K1, K.K2, K.K3])
write('contracts-2026-11-10.csv', CONTRACT_HEADER, [K.K4])

const days = (from, to) => {
  const out = []
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}
const USAGE_HEADER = '顧客の識別子,日付,回数'
const oct = []
for (const d of days('2026-10-01', '2026-10-31')) oct.push(['acct_1001', d, 9000])
for (const d of days('2026-10-01', '2026-10-31')) oct.push(['acct_1002', d, ['2026-10-13', '2026-10-14', '2026-10-15'].includes(d) ? 100000 : 50000])
for (const d of days('2026-10-01', '2026-10-31')) oct.push(['acct_1003', d, 7500])
oct.push(['acct_0042', '2026-10-20', 4000])
write('usage-2026-10.csv', USAGE_HEADER, oct)

const nov = []
for (const d of days('2026-11-01', '2026-11-30')) nov.push(['acct_1001', d, d <= '2026-11-15' ? 9000 : 30000])
for (const d of days('2026-11-01', '2026-11-30')) nov.push(['acct_1002', d, 50000])
for (const d of days('2026-11-01', '2026-11-30')) nov.push(['acct_1003', d, 6000])
for (const d of days('2026-11-10', '2026-11-30')) nov.push(['acct_1004', d, 10000])
write('usage-2026-11.csv', USAGE_HEADER, nov)

write('usage-fix-2026-11-20.csv', USAGE_HEADER, ['2026-10-13', '2026-10-14', '2026-10-15'].map((d) => ['acct_1002', d, 50000]))
console.log('contracts 3 + 1, usage', oct.length, nov.length, 'fix 3')
