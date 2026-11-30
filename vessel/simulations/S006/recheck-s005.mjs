#!/usr/bin/env node
// 前の回の欠け（ELE_GAP-037 却下・ELE_GAP-038 訂正の取り込み・ELE_GAP-039 確定済みだけを数える）を、
// S005 の台帳で確かめ直す。器の入口（CLI --profile sim、area sustainment のコマンドだけ）で流す。
// 使い方: node vessel/simulations/S006/recheck-s005.mjs <step>
//   reject    Clay が、確認の流れで待っているクレジット CR1 を打ち消そうとする（ELE_GAP-037：S005 C4・C6）
//   changed   計測の訂正の CSV を、on_change が既定（skip）の取り込み口で取り込む（ELE_GAP-038）
//   redefine  S005 の機能を下書きに戻し、取り込み口を restate に、射影 export を confirmed(…) に直して公開し直す
//   restate   同じ訂正の CSV を restate の取り込み口で 2 回取り込み、10-14 の履歴を読む（ELE_GAP-038）
//   view      射影 export を 2026-11-30 で読む（ELE_GAP-039：CR1・M1 が確定されていないので引かれない・入らない）
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim } from '../S005/run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S005 = join(HERE, '../S005')
const ids = JSON.parse(readFileSync(join(S005, 'ids.json'), 'utf8'))
const FN = ids.functionId
const show = (label, r, n = 3000) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : r.body.replace(/\s+/g, ' ').slice(0, 1500))
const ingestFix = () => sim('ingest-sustainment-records', FN, '--intake', 'usage_csv', '--note', 'S006 の確かめ直し：計測の訂正', '--csv', `@${join(S005, 'usage-fix-2026-11-20.csv')}`)

const steps = {
  reject() {
    show('reverse CR1 (Clay)', sim('reverse-sustainment-record', ids.credits.C1, '--note', 'S006 の確かめ直し：Clay がクレジットを却下しようとする'))
  },
  changed() { show('fix (skip)', ingestFix()) },
  redefine() {
    const def = JSON.parse(readFileSync(join(S005, 'function.json'), 'utf8'))
    const intakes = def.intakes.map((i) => (i.key === 'usage_csv' ? { ...i, on_change: 'restate' } : i))
    // 射影がほかの型を読む所を、確定済みの記録だけにする
    const views = def.views.map((v) => ({
      ...v,
      columns: Object.fromEntries(Object.entries(v.columns).map(([k, e]) => [k, e.replaceAll('credit.filter(', 'confirmed(credit).filter(').replaceAll('change.filter(', 'confirmed(change).filter(')])),
    }))
    show('draft', sim('set-sustainment-function-status', FN, '--status', 'draft'), 100)
    show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ intakes, views })), 300)
    show('publish', sim('set-sustainment-function-status', FN, '--status', 'published'), 300)
  },
  restate() {
    for (const n of [1, 2]) show(`fix (restate) #${n}`, ingestFix())
    const r = sim('list-sustainment-records', FN, '--type-key', 'usage', '--current', '--limit', '1000')
    const rec = r.body.data.records.find((x) => x.fields.customer_id === 'acct_1002' && x.fields.date === '2026-10-14')
    console.log('10-14 now', rec?.id, rec?.stage, JSON.stringify(rec?.fields))
    if (rec) show('history 10-14', sim('get-sustainment-record-history', rec.id), 4000)
  },
  view() {
    const r = sim('get-sustainment-projection', FN, '--view', 'export', '--day', '2026-11-30')
    if (!r.ok) return show('export', r)
    for (const row of r.body.data.view.rows) console.log(row.columns.CUSTOMER_ID, 'REV_SUBSCRIPTION', row.columns.REV_SUBSCRIPTION?.amount, 'REV_USAGE', row.columns.REV_USAGE?.amount, row.unevaluated ? 'UNEVALUATED ' + JSON.stringify(row.unevaluated).slice(0, 300) : '')
  },
}
const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
