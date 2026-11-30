#!/usr/bin/env node
// S011 で見つけた「射影が記録の派生の値を今の台帳で計算し直す」ことが、S007 でも起きるかを確かめる。
// S007 の機能を下書きに戻し、売掛の請求の SGD の額をそのまま並べる射影を足して公開し直し、記録が持つ値と射影の値を比べる。
// 使い方: node vessel/simulations/S011/probe-s007.mjs
import { sim, one, flat } from './lib.mjs'

const FN = '34d9e6e6-c690-441a-b740-37b1c65183fc' // S007 の機能（vessel/simulations/S007/ids.json）
const probe = { key: 'probe_sgd', label: '売掛の請求の SGD の額（S011 の確かめ）', type: 'sales_inv', columns: { No: 'inv_no', Rate_Date: 'rate_date', Rate: 'rate', SGD: 'sgd' } }

const got = sim('get-sustainment-function', FN)
if (!got.ok) throw new Error(got.body)
const views = got.body.data.definition.views
if (!views.some((v) => v.key === probe.key)) {
  const steps = [
    ['draft', () => sim('set-sustainment-function-status', FN, '--status', 'draft')],
    ['views', () => sim('update-sustainment-function', FN, '--json', JSON.stringify({ views: [...views, probe] }))],
    ['publish', () => sim('set-sustainment-function-status', FN, '--status', 'published')],
  ]
  for (const [label, run] of steps) {
    const x = run()
    console.log(label, x.ok ? 'ok' : one(x.body).slice(0, 1500))
    if (!x.ok) process.exit(1)
  }
}
const stored = sim('list-sustainment-records', FN, '--type-key', 'sales_inv', '--current', '--limit', '1000')
const byNo = new Map(stored.body.data.records.map((r) => [r.fields.inv_no, r]))
const v = sim('get-sustainment-projection', FN, '--view', probe.key, '--day', '2026-12-31')
if (!v.ok) { console.log(one(v.body).slice(0, 1500)); process.exit(1) }
for (const row of v.body.data.view.rows) {
  const c = row.columns
  const r = byNo.get(c.No)
  console.log(c.No, `[${r?.stage}]`, 'stored', r?.fields.rate_date, r?.fields.rate, flat(r?.fields.sgd), '| view', c.Rate_Date, flat(c.Rate), flat(c.SGD), row.unevaluated ? JSON.stringify(row.unevaluated) : '')
}
