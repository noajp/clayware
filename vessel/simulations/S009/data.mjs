#!/usr/bin/env node
// S009 の試験のデータ（scenario.md「試験のデータ」）を、器が受け付ける形（M-Pesa の明細の CSV、申込みの項目）で書き出す。
// 使い方: node vessel/simulations/S009/data.mjs  → data/*.csv（申込みは CSV にせず、run.mjs が LOANS から Clay の主張として入れる）
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DATA = join(HERE, 'data')
mkdirSync(DATA, { recursive: true })

// 貸付（scenario の表）。Receipt No（SLB…）と送った時刻は、scenario が「B2C の明細の行」としか書いていない所を、明細の形に合わせて置いたもの
export const LOANS = [
  { loan: 'L-1002', product: 'BIA', borrower: '【架空】Mercy Wairimu-Ochieng', msisdn: '254700000102', officer: 'LO-07', principal: 50000, applied: '2026-07-13', step1: '2026-07-14', step2: null, sent: '2026-07-15', amount: 49250, receipt: 'SLB0000001' },
  { loan: 'L-1001', product: 'BIA', borrower: '【架空】Joseph Kamande-Situma', msisdn: '254700000101', officer: 'LO-07', principal: 120000, applied: '2026-08-26', step1: '2026-08-27', step2: '2026-08-28', sent: '2026-08-31', amount: 118200, receipt: 'SLB0000002' },
  { loan: 'L-1005', product: 'BIA', borrower: '【架空】Esther Nduta-Barasa', msisdn: '254700000105', officer: 'LO-07', principal: 80000, applied: '2026-09-25', step1: '2026-09-28', step2: null, sent: '2026-09-30', amount: 78800, receipt: 'SLB0000003' },
  { loan: 'L-1003', product: 'KIK', borrower: '【架空】Lydia Chepkoech-Onyango', msisdn: '254700000103', officer: 'LO-12', principal: 16000, applied: '2026-10-15', step1: '2026-10-16', step2: null, sent: '2026-10-19', amount: 15680, receipt: 'SLB0000004' },
  { loan: 'L-1004', product: 'KIK', borrower: '【架空】Samuel Kiptoo-Gathoni', msisdn: '254700000104', officer: 'LO-12', principal: 20000, applied: '2026-11-17', step1: '2026-11-18', step2: null, sent: '2026-11-20', amount: 19600, receipt: 'SLB0000005' },
  { loan: 'L-1006', product: 'BIA', borrower: '【架空】Daniel Ouma-Njoroge', msisdn: '254700000106', officer: 'LO-07', principal: 150000, applied: '2026-11-30', step1: '2026-12-01', step2: '2026-12-02', sent: '2026-12-03', amount: 147750, receipt: 'SLB0000006' },
]

// 返済の明細（scenario の表）
export const PAYBILL = [
  ['SLK0000001', '2026-08-15 09:12', 'Pay Bill', 9833, 'L-1002', '', '254700000102'],
  ['SLK0000002', '2026-09-15 10:40', 'Pay Bill', 9833, 'L-1002', '', '254700000102'],
  ['SLK0000003', '2026-09-30 14:05', 'Pay Bill', 23600, 'L-1001', '', '254700000101'],
  ['SLK0000004', '2026-10-15 16:20', 'Pay Bill', 5000, 'L-1002', '', '254700000102'],
  ['SLK0000005', '2026-10-26 08:31', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000006', '2026-10-30 11:02', 'Pay Bill', 23600, 'L-1001', '', '254700000101'],
  ['SLK0000007', '2026-10-30 15:48', 'Pay Bill', 15733, 'L-1005', '', '254700000105'],
  ['SLK0000008', '2026-11-02 08:27', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000009', '2026-11-09 08:45', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000010', '2026-11-16 08:19', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000011', '2026-11-20 13:30', 'Pay Bill', 4833, 'L-1002', '', '254700000102'],
  ['SLK0000012', '2026-11-23 08:50', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000013', '2026-11-27 17:05', 'Pay Bill', 1362, 'L-1004', '', '254700000104'],
  ['SLK0000014', '2026-11-30 08:12', 'Pay Bill', 23600, 'L-1001', '', '254700000101'],
  ['SLK0000015', '2026-11-30 08:36', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000016', '2026-12-04 17:22', 'Pay Bill', 1362, 'L-1004', '', '254700000104'],
  ['SLK0000017', '2026-12-07 08:41', 'Pay Bill', 1100, 'L-1003', '', '254700000103'],
  ['SLK0000018', '2026-12-11 16:58', 'Pay Bill', 1332, 'L-1004', '', '254700000104'],
  ['SLK0000019', '2026-12-15 10:03', 'Pay Bill', 31466, 'L-1005', '', '254700000177'],
  ['SLK0000020', '2026-12-18 09:15', 'Reversal', -31466, 'L-1005', 'SLK0000019', '254700000177'],
  ['SLK0000021', '2026-12-18 17:44', 'Pay Bill', 1362, '1004', '', '254700000104'],
  ['SLK0000022', '2026-12-28 08:29', 'Pay Bill', 2200, 'L-1003', '', '254700000103'],
  ['SLK0000023', '2026-12-28 17:10', 'Pay Bill', 1362, 'L-1004', '', '254700000104'],
  ['SLK0000024', '2026-12-31 10:15', 'Pay Bill', 23600, 'L-1001', '', '254700000101'],
  ['SLK0000025', '2026-12-31 23:40', 'Pay Bill', 15733, 'L-1005', '', '254700000105'],
]
const LATE = 'SLK0000025' // 2026-12-31 18:00 の明細に入らず、2027-01-04 の 12 月分の明細で初めて届く

const csv = (head, rows) => [head.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n'
const PAYBILL_HEAD = ['Receipt No', 'Completion Time', 'Transaction Type', 'Paid In', 'Account', 'Original Receipt', 'MSISDN']

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = []
  for (const l of LOANS) {
    const name = `b2c-${l.sent}.csv`
    writeFileSync(join(DATA, name), csv(['Receipt No', 'Completion Time', 'Transaction Type', 'Withdrawn', 'Reference', 'MSISDN'], [[l.receipt, `${l.sent} 10:05`, 'Business Payment', l.amount, l.loan, l.msisdn]]))
    files.push(name)
  }
  // 毎日の明細：払われた日ごとに 1 ファイル（2026-12-31 の明細は 18:00 に書き出したので SLK0000025 を含まない）
  const byDay = new Map()
  for (const r of PAYBILL) {
    if (r[0] === LATE) continue
    const d = r[1].slice(0, 10)
    byDay.set(d, [...(byDay.get(d) ?? []), r])
  }
  for (const [d, rows] of byDay) { writeFileSync(join(DATA, `paybill-${d}.csv`), csv(PAYBILL_HEAD, rows)); files.push(`paybill-${d}.csv`) }
  // 2027-01-04 に取り込む 12 月分の明細（2026-12-01〜12-31 の全行）
  writeFileSync(join(DATA, 'paybill-2026-12.csv'), csv(PAYBILL_HEAD, PAYBILL.filter((r) => r[1].startsWith('2026-12'))))
  files.push('paybill-2026-12.csv')
  console.log(files.length, 'files:', files.join(' '))
}
