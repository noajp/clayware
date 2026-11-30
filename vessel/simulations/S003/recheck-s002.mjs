#!/usr/bin/env node
// 前の回の欠け（ELE_GAP-021・022・025）を、S002 の台帳でもう一度確かめる（S003 の組み立ての手順 3）。
// S002 の機能「請求と入金消込」に、対応（matches）と、消費税・源泉・差引を出す規範（derive）を足して公開し直し、
// S002 の条件をそのまま流す。使い方: node vessel/simulations/S003/recheck-s002.mjs <step>
//   define | gap021 | gap022 | gap025
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sim } from './run.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const S002 = JSON.parse(readFileSync(join(HERE, '../S002/ids.json'), 'utf8'))
const FN = S002.functionId
const yen = (n) => ({ amount: String(n), currency: 'JPY' })
const show = (label, r) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, 1200) : r.body.slice(0, 1500))

const steps = {
  define() {
    const cur = sim('get-sustainment-function', FN)
    const def = cur.body.data.definition
    const norms = def.norms.filter((n) => !['tax_amount', 'billed_amount', 'withholding_amount'].includes(n.key))
    norms.push(
      { key: 'tax_amount', label: '消費税の計算', on: 'invoice', derive: 'tax', expr: 'floor(net * consumption_tax_rate)', valid_from: '2019-10-01', version: 1 },
      { key: 'withholding_amount', label: '源泉の計算', on: 'invoice', derive: 'withholding', expr: 'client.withholding_target ? floor(min(net, withholding_threshold) * withholding_rate_low + max(net - withholding_threshold, 0) * withholding_rate_high) : 0', valid_from: '2013-01-01', version: 1 },
      { key: 'billed_amount', label: '差引の請求額の計算', on: 'invoice', derive: 'billed', expr: 'net + tax - withholding', valid_from: '2013-01-01', version: 1 },
    )
    const matches = [{ key: 'receivable', label: '入金を請求に当てる', type: 'allocation', amount: 'amount', commitment: { field: 'invoice', amount: 'billed' }, fact: { field: 'deposit', amount: 'amount' } }]
    show('draft', sim('set-sustainment-function-status', FN, '--status', 'draft'))
    show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ norms, matches })))
    show('publish', sim('set-sustainment-function-status', FN, '--status', 'published'))
  },
  // S002 C2：税抜の額だけで主張すると、消費税・源泉・差引の請求額が表と 1 円も違わずに入る。確かめた後で打ち消す。
  gap021() {
    const table = { I1: ['soramame', 300000, 30000, 30630, 299370], I2: ['soramame', 145000, 14500, 14804, 144696], I4: ['nagisa', 1200000, 120000, 142940, 1177060], I6: ['kirishima', 50000, 5000, 0, 55000] }
    for (const [k, [client, net, tax, wh, billed]] of Object.entries(table)) {
      const fields = { number: `${k}-確かめ直し`, client: S002.clients[client], net: yen(net), issued_on: '2026-10-31', due_on: '2026-11-30' }
      const r = sim('assert-sustainment-record', FN, '--type-key', 'invoice', '--occurred-on', '2026-10-31', '--note', 'S003 の確かめ直し（ELE_GAP-021）', '--json', JSON.stringify({ fields }))
      if (!r.ok) { show(k, r); continue }
      const f = r.body.data.fields
      const ok = f.tax.amount == tax && f.withholding.amount == wh && f.billed.amount == billed
      console.log(k, ok ? '一致' : '不一致', f.tax.amount, f.withholding.amount, f.billed.amount)
      sim('reverse-sustainment-record', r.body.data.ids[0], '--note', '確かめ直しの記録を消す')
    }
    const bad = sim('assert-sustainment-record', FN, '--type-key', 'invoice', '--occurred-on', '2026-10-31', '--note', 'S003 の確かめ直し（誤った税額）',
      '--json', JSON.stringify({ fields: { number: 'I3-誤り', client: S002.clients.soramame, net: yen(80000), tax: yen(9000) } }))
    show('誤った税額', bad)
    if (bad.ok) sim('reverse-sustainment-record', bad.body.data.ids[0], '--note', '確かめ直しの記録を消す')
  },
  // S002 C4・C7：請求ごとの残り（I3 660、I4 440、合計 1,100 ＋ C7 の I7 33,000・I8 0）。超過の対応は断られる。
  gap022() {
    const p = sim('get-sustainment-projection', FN, '--match', 'receivable')
    if (!p.ok) return show('projection', p)
    const name = Object.fromEntries(Object.entries(S002.invoices).map(([k, id]) => [id, k]))
    const m = p.body.data.matches[0]
    for (const c of m.commitments) console.log(name[c.id] ?? c.fields.number, 'billed', c.whole?.amount, 'matched', c.matched?.amount, 'left', c.left?.amount)
    console.log('left total', JSON.stringify(m.left.commitments), 'unresolved', m.unresolved.length)
    show('超過の対応（I1 にもう 1 円）', sim('assert-sustainment-record', FN, '--type-key', 'allocation', '--note', 'S003 の確かめ直し（超過）',
      '--json', JSON.stringify({ fields: { deposit: S002.deposits['2026-11-30 ソラマメシヨクドウ 523238'], invoice: S002.invoices.I1, amount: yen(1), kind: '入金' } })))
  },
  // ELE_GAP-025：当てた額より小さい額への側の訂正は断られる（I1 は 299,370 を当ててある）。
  gap025() {
    show('I1 の billed を 200,000 に訂正', sim('correct-sustainment-record', S002.invoices.I1, '--note', 'S003 の確かめ直し（側の訂正）', '--json', JSON.stringify({ fields: { billed: yen(200000) } })))
  },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
