#!/usr/bin/env node
// S010 の試験のデータを、scenario の表から data/ に書き出す：銀行の明細（その日の明細として 1 日 1 ファイル）と、
// P301-PC03 の支払いの通知の文面（Clay が読んで下書きする元。PDF の代わりの文字のファイル）。
// 使い方: node vessel/simulations/S010/data.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data')
mkdirSync(DATA, { recursive: true })

const BANK = [
  ['T-9001', '2026-09-22', '67320.00', 'CORVAN CONSTRUCTIONS', 'P301-PC01'],
  ['T-9002', '2026-10-23', '134640.00', 'CORVAN CONSTRUCTIONS', 'WATTLEGROVE SEP'],
  ['T-9003', '2026-11-23', '160380.00', 'CORVAN CONSTRUCTIONS', 'P301-PC03'],
  ['T-9004', '2026-12-23', '100000.00', 'CORVAN CONSTRUCTIONS', 'P301-PC04'],
  ['T-9005', '2027-01-15', '9900.00', 'MERIDIAN BUILD GROUP', 'P287-RR01'],
]
for (const row of BANK) writeFileSync(join(DATA, `bank-${row[1]}.csv`), `Transaction ID,Date,Amount,Description,Reference\n${row.join(',')}\n`)

writeFileSync(join(DATA, 'ps-P301-PC03.txt'), `【架空】Corvan Constructions Pty Ltd
PAYMENT SCHEDULE

To: 【架空】Wattlegrove Interiors Pty Ltd
Project: 【架空】Harbourline House Level 12 (P-301)
Claim No: P301-PC03
Date Received: 2026-11-06
Claimed Amount (incl. GST): 175,780.00
Scheduled Amount (incl. GST): 160,380.00
Reasons for withholding: Joinery assessed at 50% — reception desk not installed
`)
console.log('data', BANK.length, 'bank files, 1 payment schedule')
