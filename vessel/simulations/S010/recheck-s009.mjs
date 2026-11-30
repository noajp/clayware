#!/usr/bin/env node
// 前の回の欠けの確かめ直し（ELE_GAP-050 規範の版の来歴、ELE_GAP-051 暦の計算）。
// S009 の Sustainment に、確かめ直しのための小さな機能を足す（S009 の機能と台帳は変えない）。S009 C2 の貸し出しと同じ値で、
// 利息を版つきの利率（KIK：版 1 10%〜2026-10-31、版 2 9% 2026-11-01〜、BIA：3%/月 × 6）で埋め、各回の元の期日を
// addMonths／addDays で、期日を getDayOfWeek と祝日で埋める（候補の年の一覧なしで）。記録の evidence に読んだ利率の版が残るかを見る。
// 使い方: node vessel/simulations/S010/recheck-s009.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim, show, one } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S009 = JSON.parse(readFileSync(join(HERE, '../S009/ids.json'), 'utf8'))
const IDS = join(HERE, 'recheck-s009.ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')

const HOLIDAYS = ['2026-10-10', '2026-10-20', '2026-12-12', '2026-12-25', '2026-12-26', '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-01', '2027-06-01']
const def = {
  intent: '【架空】S009 の確かめ直し：貸し出しの日の利率の版と、予定表の回の期日',
  sections: { things: ['貸付'], commitments: ['予定表の回'], facts: ['貸し出し'], matches: [], norms: ['利率（版つき）', '期日'], time: ['月払いは同じ日、日曜と祝日は次の日'], intake: [], approvals: [] },
  types: [
    { key: 'loan', label: '貸し出し', kind: 'fact', fields: [
      { key: 'loan_no', type: 'text' }, { key: 'product', type: 'choice', options: ['KIK', 'BIA'] }, { key: 'date', type: 'date' },
      { key: 'principal', type: 'money', currency: 'KES' }, { key: 'interest', type: 'money', currency: 'KES' },
    ] },
    { key: 'inst', label: '予定表の回', kind: 'commitment', fields: [
      { key: 'loan_no', type: 'text' }, { key: 'product', type: 'choice', options: ['KIK', 'BIA'] }, { key: 'start', type: 'date' }, { key: 'k', type: 'number' },
      { key: 'orig', type: 'date' }, { key: 'due_date', type: 'date' },
    ] },
  ],
  norms: [
    { key: 'kik_rate', value: { amount: '0.10' }, valid_from: '2026-01-01', valid_to: '2026-10-31', version: 1 },
    { key: 'kik_rate', value: { amount: '0.09' }, valid_from: '2026-11-01', version: 2 },
    { key: 'bia_rate', value: { amount: '0.03' }, valid_from: '2026-01-01', version: 1 },
    { key: 'bia_count', value: { amount: '6' }, version: 1 },
    { key: 'holidays', value: HOLIDAYS.join(' '), version: 1 },
    { key: 'loan_interest', on: 'loan', derive: 'interest', version: 1, expr: 'product == "KIK" ? principal * kik_rate.amount : principal * bia_rate.amount * bia_count.amount' },
    { key: 'inst_orig', on: 'inst', derive: 'orig', version: 1, expr: 'product == "KIK" ? addDays(start, 7 * k) : addMonths(start, k)' },
    { key: 'inst_due', on: 'inst', derive: 'due_date', version: 1,
      expr: 'addDays(orig, [0, 1, 2, 3, 4, 5, 6].filter(i, addDays(orig, i).getDayOfWeek() != 0 && !holidays.contains(addDays(orig, i)))[0])' },
  ],
  intakes: [], approvals: [], matches: [], allocations: [], views: [], closings: [],
}

if (!ids.functionId) {
  const r = sim('create-sustainment-function', S009.sustainmentId, '--json', JSON.stringify({ name: '【架空】確かめ直し（ELE_GAP-050・051）', differences: 'S010 の組み立て係が前の回の欠けを確かめ直すための機能', definition: def }))
  show('function', r, 300)
  if (!r.ok) process.exit(1)
  ids.functionId = r.body.data.id; save()
}
const FN = ids.functionId
if (!ids.published) {
  show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ definition: def })), 100)
  const p = sim('set-sustainment-function-status', FN, '--status', 'published')
  show('publish', p, 1500)
  if (!p.ok) process.exit(1)
  ids.published = true; save()
}
const KES = (a) => ({ amount: String(a), currency: 'KES' })
// S009 C2：L-1003（KIK 2026-10-30）、L-1004（KIK 2026-11-20）、L-1006（BIA 2026-12-03）。L-1001（BIA 2026-10-31）・L-1002（BIA 2026-10-16）は期日だけ
const LOANS = [
  { loan_no: 'L-1003', product: 'KIK', date: '2026-10-30', principal: KES(16000) },
  { loan_no: 'L-1004', product: 'KIK', date: '2026-11-20', principal: KES(20000) },
  { loan_no: 'L-1006', product: 'BIA', date: '2026-12-03', principal: KES(150000) },
]
const INSTS = [
  ['L-1001', 'BIA', '2026-10-31', 3], ['L-1001', 'BIA', '2026-10-31', 4],
  ['L-1002', 'BIA', '2026-10-16', 1],
  ['L-1006', 'BIA', '2026-12-03', 1],
  ['L-1004', 'KIK', '2026-11-20', 4], ['L-1004', 'KIK', '2026-11-20', 5], ['L-1004', 'KIK', '2026-11-20', 6],
]
if (!ids.asserted) {
  for (const l of LOANS) show(`loan ${l.loan_no}`, sim('assert-sustainment-record', FN, '--type-key', 'loan', '--occurred-on', l.date, '--note', 'S010 の確かめ直し', '--fields', JSON.stringify(l)), 200)
  for (const [loan_no, product, start, k] of INSTS) show(`inst ${loan_no} ${k}`, sim('assert-sustainment-record', FN, '--type-key', 'inst', '--occurred-on', start, '--note', 'S010 の確かめ直し', '--fields', JSON.stringify({ loan_no, product, start, k })), 200)
  ids.asserted = true; save()
}
for (const type of ['loan', 'inst']) {
  const r = sim('list-sustainment-records', FN, '--type-key', type, '--limit', '100')
  if (!r.ok) { console.log(one(r.body)); continue }
  for (const x of r.body.data.records) {
    const f = x.fields
    console.log(type, f.loan_no, f.k ?? '', type === 'loan' ? `interest=${f.interest?.amount}` : `orig=${f.orig} due=${f.due_date}`, 'norms=' + JSON.stringify(x.evidence?.norms ?? null).slice(0, 400))
  }
}
