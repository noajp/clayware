#!/usr/bin/env node
// S011 の「たどれる」ことの確かめ（C2・C4・C6・C7）。器の読み出し（記録の一覧・記録の履歴・対象の履歴）だけで読む。
// 使い方: node vessel/simulations/S011/trace.mjs
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, one, flat } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FN = JSON.parse(readFileSync(join(HERE, 'ids.json'), 'utf8')).functionId
const list = (type, all) => sim('list-sustainment-records', FN, '--type-key', type, ...(all ? [] : ['--current']), '--limit', '1000').body.data.records
const rowsOf = (h) => h.body.data.history.map((r) => `${r.recorded_at.slice(0, 19)} ${r.type_key ?? '·'} ${r.action}${r.tie != null ? ' tie' + r.tie : ''} ${r.source}${r.intake_key ? ' ' + r.intake_key : ''}${r.row_key ? ' ' + r.row_key : ''}${r.evidence?.file ? ' file ' + r.evidence.file.name : ''} ${JSON.stringify(Object.fromEntries(Object.entries(r.fields ?? {}).filter(([k]) => ['pl', 'date', 'hours', 'signer', 'inv_no', 'txn', 'sent_on', 'reason'].includes(k)).map(([k, v]) => [k, flat(v)])))} ${(r.note ?? '').slice(0, 80)}`)

// C4：PL-101 の 2026-12-09 と 2026-12-10 の稼働が読んだ時給の版
const hours = list('hours')
for (const date of ['2026-12-09', '2026-12-10']) {
  const h = hours.find((x) => x.fields.pl === 'PL-101' && x.fields.date === date)
  console.log(`C4 PL-101 ${date} bill=${flat(h.fields.bill_rate)} pay=${flat(h.fields.pay_rate)} read=${JSON.stringify(h.evidence?.norms?.derived?.filter((d) => ['bill_rate', 'pay_rate'].includes(d.field)).map((d) => ({ field: d.field, read: d.read })))}`)
}
// C4：F26-0103 の行の、使った時給と率（配分の行は請求の記録の evidence に残る）
const f103 = list('inv').find((x) => x.fields.inv_no === 'F26-0103')
const alloc = f103.evidence?.allocations?.[0]
console.log('C4 F26-0103 lines', alloc?.lines?.length, 'read', JSON.stringify(alloc?.read?.filter((r) => /pl101|ot_rate/.test(r.rule))), JSON.stringify(alloc?.lines?.find((l) => l.fields.pl === 'PL-101' && l.fields.date === '2026-12-11' && l.fields.category === 'Overtime')?.fields))

// C2：Hazelaar の W49 の用紙から出した 5 件（対象の履歴：用紙と、それを指す稼働）
const s = sim('get-sustainment-subject-history', FN, '--subject', 'sheet', '--value', JSON.stringify({ pl: 'PL-201', monday: '2026-11-30' }))
console.log('C2 sheet PL-201 2026-W49', s.ok ? '\n  ' + rowsOf(s).join('\n  ') : one(s.body).slice(0, 600))

// C6：PL-102 の 2026-12-03 の稼働の履歴（打ち消しと記録し直し、訂正の出どころ）
const restated = list('hours', true).find((x) => x.fields.pl === 'PL-102' && x.fields.date === '2026-12-03' && x.stage !== 'reversed')
const h = sim('get-sustainment-record-history', restated.id)
console.log('C6 PL-102 2026-12-03', h.ok ? '\n  ' + JSON.stringify(h.body.data).slice(0, 2500) : one(h.body).slice(0, 600))

// C7：F26-0104 の対象の履歴（請求・送付・候補の当てはめ・入金）
const inv = sim('get-sustainment-subject-history', FN, '--subject', 'invoice', '--value', 'F26-0104')
console.log('C7 F26-0104', inv.ok ? '\n  ' + rowsOf(inv).join('\n  ') : one(inv.body).slice(0, 600))
