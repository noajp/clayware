#!/usr/bin/env node
// 前の回の欠け ELE_GAP-052（対象の履歴）の確かめ直し。S010 の機能を下書きに戻し、定義書に対象（subjects）を足して公開し直し、
// S010 の C6 の形（P301-PC02 の履歴に、請求・送付・通知・入金・当てはめが時刻の順に出どころつきで並ぶ）を読む。
// 使い方: node vessel/simulations/S011/recheck-s010.mjs
import { sim, one } from './lib.mjs'

const FN = '96e1a451-3875-4c0f-947d-d425e270fc39' // S010 の機能（vessel/simulations/S010/ids.json）
const subjects = [{ key: 'claim', label: '請求（請求番号でつながる記録）', type: 'claim', by: ['claim_no'], related: [
  { type: 'serve', on: { claim_no: 'claim_no' } },
  { type: 'ps', on: { claim_no: 'claim_no' } },
  { type: 'receipt', on: { reference: 'claim_no' } },
  { type: 'apply', on: { claim_no: 'claim_no' } },
  { type: 'receipt', of: 'apply', on: { txn: 'txn' } },
] }]

const got = sim('get-sustainment-function', FN)
if (!got.ok) throw new Error(got.body)
const def = got.body.data.function?.definition ?? got.body.data.definition
if (!def?.subjects?.length) {
  const steps = [
    ['draft', () => sim('set-sustainment-function-status', FN, '--status', 'draft')],
    ['subjects', () => sim('update-sustainment-function', FN, '--json', JSON.stringify({ subjects }))],
    ['publish', () => sim('set-sustainment-function-status', FN, '--status', 'published')],
  ]
  for (const [label, run] of steps) {
    const x = run()
    console.log(label, x.ok ? 'ok' : one(x.body).slice(0, 1500))
    if (!x.ok) process.exit(1)
  }
}
const h = sim('get-sustainment-subject-history', FN, '--subject', 'claim', '--value', 'P301-PC02')
if (!h.ok) { console.log(one(h.body).slice(0, 2000)); process.exit(1) }
console.log(JSON.stringify(h.body.data, null, 1).slice(0, 6000))
