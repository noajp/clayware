#!/usr/bin/env node
// S002 の組み立てを、器の入口（CLI --profile sim）だけで流すスクリプト。
// 機能の作成と公開、11 月の CSV の取り込み（2 回）、支払調書の取り込み、検査の確認、I1 の訂正は
// CLI を手で打った（コマンドは build.md）。ここにあるのはそれ以外の手順。
// 使い方: node vessel/simulations/S002/run.mjs <step>   （step: clients | invoices | deposits | ...）
// 作ったものの id は ids.json に足していく（器が返した値だけ）。
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '../../..')
const IDS = join(HERE, 'ids.json')
const ids = existsSync(IDS) ? JSON.parse(readFileSync(IDS, 'utf8')) : {}
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')

export function sim(command, ...args) {
  try {
    const out = execFileSync('node', [join(REPO, 'sdk/cli/clayware.mjs'), '--profile', 'sim', command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, body: JSON.parse(out) }
  } catch (e) {
    return { ok: false, code: e.status, body: (e.stdout || '') + (e.stderr || '') }
  }
}

const yen = (n) => ({ amount: String(n), currency: 'JPY' })
const FN = ids.functionId

const CLIENTS = {
  soramame: { name: '【架空】株式会社ソラマメ食堂', withholding_target: true, fee_bearer: '当方', payer_alias: 'ソラマメシヨクドウ' },
  nagisa: { name: '【架空】株式会社ナギサ出版', withholding_target: true, fee_bearer: '先方', payer_alias: 'ナギサシユツパン' },
  kawasemi: { name: '【架空】カワセミ住建株式会社', withholding_target: true, fee_bearer: '先方' },
  kirishima: { name: '【架空】霧島 ゆう（個人）', withholding_target: false, fee_bearer: '当方', payer_alias: 'キリシマ ユウ' },
}

// 消費税・源泉・差引の請求額は器が規範から出すはずのものだが、器に規範の評価がないので
// （build.md の C2）、この先の条件を流すために scenario.md の表の値を手で渡す。
const INVOICES = {
  I1: ['soramame', 300000, 30000, 30630, 299370], I2: ['soramame', 145000, 14500, 14804, 144696],
  I3: ['soramame', 80000, 8000, 8168, 79832], I4: ['nagisa', 1200000, 120000, 142940, 1177060],
  I5: ['kawasemi', 400000, 40000, 40840, 399160], I6: ['kirishima', 50000, 5000, 0, 55000],
}
const invoiceFields = ([, net, tax, wh, billed]) => ({ net: yen(net), tax: yen(tax), withholding: yen(wh), billed: yen(billed) })

const steps = {
  clients() {
    ids.clients ??= {}
    for (const [k, fields] of Object.entries(CLIENTS)) {
      if (ids.clients[k]) continue
      const r = sim('assert-sustainment-record', FN, '--type-key', 'client', '--json', JSON.stringify({ fields }))
      console.log(k, r.ok ? r.body.data.id : r.body)
      if (r.ok) ids.clients[k] = r.body.data.id
    }
    save()
  },
  invoices() {
    ids.invoices ??= {}
    for (const [k, row] of Object.entries(INVOICES)) {
      if (ids.invoices[k]) continue
      const fields = { number: k, client: ids.clients[row[0]], ...invoiceFields(row), issued_on: '2026-10-31', due_on: '2026-11-30' }
      const r = sim('assert-sustainment-record', FN, '--type-key', 'invoice', '--occurred-on', '2026-10-31', '--json', JSON.stringify({ fields }))
      console.log(k, r.ok ? JSON.stringify(r.body.data) : r.body)
      if (r.ok) ids.invoices[k] = r.body.data.ids[0]
    }
    save()
  },
  // 依頼人名を取引先の別名と突き合わせ、取引先の候補を AI の主張として言い直す。
  // 別名にない依頼人名（D4）は候補を出さない。器に候補を出す部品はないので、ここで突き合わせる。
  candidates() {
    const r = sim('list-sustainment-records', FN, '--type-key', 'deposit', '--current')
    const deposits = r.body.data.records.filter((x) => x.type === 'deposit')
    ids.deposits ??= {}
    for (const d of deposits) {
      const client = Object.entries(CLIENTS).find(([, c]) => c.payer_alias && c.payer_alias === d.fields.payer_name)?.[0]
      const label = `${d.fields.date} ${d.fields.payer_name} ${d.fields.amount.amount}`
      if (!client) { console.log(label, '候補なし'); ids.deposits[label] = d.id; continue }
      if (d.fields.client) { ids.deposits[label] = d.id; continue }
      const a = sim('assert-sustainment-record', FN, '--type-key', 'deposit', '--restates', d.id, '--occurred-on', d.fields.date,
        '--note', `依頼人名「${d.fields.payer_name}」が取引先の別名にある`, '--json', JSON.stringify({ fields: { ...d.fields, client: ids.clients[client] } }))
      console.log(label, '→', client, a.ok ? JSON.stringify(a.body.data) : a.body)
      if (a.ok) ids.deposits[label] = a.body.data.ids.at(-1)
    }
    save()
  },
  // C4 の対応を、器に対応の部品がないので「消し込み」の型の事実として主張する。
  // 残高は器が出さないので、ここでは記録できるかだけを見る。
  allocations() {
    // 依頼人名に空白があるので、金額はラベルの末尾から取る。
    const D = Object.fromEntries(Object.entries(ids.deposits).map(([label, id]) => [label.split(' ').at(-1), id]))
    const plan = [
      ['500000', 'I4', 500000], ['676620', 'I4', 676620],
      ['523238', 'I1', 299370], ['523238', 'I2', 144696], ['523238', 'I3', 79172],
      ['399160', 'I5', 399160], ['55000', 'I6', 55000],
    ]
    ids.allocations ??= {}
    for (const [dep, inv, amount] of plan) {
      const key = `${dep}->${inv}`
      if (ids.allocations[key]) continue
      const fields = { deposit: D[dep], invoice: ids.invoices[inv], amount: yen(amount), kind: '入金' }
      const r = sim('assert-sustainment-record', FN, '--type-key', 'allocation', '--json', JSON.stringify({ fields }))
      console.log(key, r.ok ? JSON.stringify(r.body.data) : r.body)
      if (r.ok) ids.allocations[key] = r.body.data.ids[0]
    }
    save()
  },
  // C7：I7・I8 を発行し、12 月の CSV を取り込み、D6 を I7 に当ててから I8 に当て直す。
  c7() {
    for (const [k, net, tax, billed] of [['I7', 30000, 3000, 33000], ['I8', 20000, 2000, 22000]]) {
      if (ids.invoices[k]) continue
      const fields = { number: k, client: ids.clients.kirishima, net: yen(net), tax: yen(tax), withholding: yen(0), billed: yen(billed), issued_on: '2026-11-30', due_on: '2026-12-31' }
      const r = sim('assert-sustainment-record', FN, '--type-key', 'invoice', '--occurred-on', '2026-11-30', '--json', JSON.stringify({ fields }))
      console.log(k, r.ok ? JSON.stringify(r.body.data) : r.body)
      if (r.ok) ids.invoices[k] = r.body.data.ids[0]
    }
    save()
    const ing = sim('ingest-sustainment-records', FN, '--intake', 'bank_csv', '--note', 'bank-2026-12.csv', '--csv', `@${join(HERE, 'bank-2026-12.csv')}`)
    console.log('ingest', JSON.stringify(ing.body.data ?? ing.body))
    const list = sim('list-sustainment-records', FN, '--type-key', 'deposit', '--current')
    const d6 = list.body.data.records.find((x) => x.type === 'deposit' && x.fields.date === '2026-12-20')
    if (!d6.fields.client) {
      const a = sim('assert-sustainment-record', FN, '--type-key', 'deposit', '--restates', d6.id, '--occurred-on', d6.fields.date,
        '--note', '依頼人名「キリシマ ユウ」が取引先の別名にある', '--json', JSON.stringify({ fields: { ...d6.fields, client: ids.clients.kirishima } }))
      ids.deposits['2026-12-20 キリシマ ユウ 22000'] = a.body.data.ids.at(-1)
    } else ids.deposits['2026-12-20 キリシマ ユウ 22000'] = d6.id
    save()
    if (!ids.allocations['22000->I7']) {
      const fields = { deposit: ids.deposits['2026-12-20 キリシマ ユウ 22000'], invoice: ids.invoices.I7, amount: yen(22000), kind: '入金' }
      const a = sim('assert-sustainment-record', FN, '--type-key', 'allocation', '--note', 'D6 を誤って I7 に当てる', '--json', JSON.stringify({ fields }))
      ids.allocations['22000->I7'] = a.body.data.ids[0]
      save()
    }
    if (!ids.allocations['22000->I8']) {
      const c = sim('correct-sustainment-record', ids.allocations['22000->I7'], '--note', '当てる請求を I8 に直す', '--json', JSON.stringify({ fields: { invoice: ids.invoices.I8 } }))
      console.log('correct', JSON.stringify(c.body.data ?? c.body))
      ids.allocations['22000->I8'] = c.body.data.ids.at(-1)
      save()
    }
    const h = sim('get-sustainment-record-history', ids.allocations['22000->I8'])
    for (const x of h.body.data) console.log(x.seq, x.action, x.fields?.invoice === ids.invoices.I8 ? 'I8' : x.fields?.invoice === ids.invoices.I7 ? 'I7' : '', x.recorded_by, x.recorded_at, x.note ?? '')
  },
  // 確定を試す。このトークンの確定は AI の記録になるので、確認の流れに人の段階がない型
  // （取引先）だけが確定でき、請求・入金は断られる（build.md の C2・C3）。
  confirm() {
    const group = process.argv[3]
    for (const [k, id] of Object.entries(ids[group] ?? {})) {
      const r = sim('confirm-sustainment-record', id, '--note', process.argv[4] ?? '確定')
      console.log(k, r.ok ? JSON.stringify(r.body.data) : r.body)
    }
  },
}

const step = process.argv[2]
if (steps[step]) steps[step]()
else if (step) console.error(`unknown step ${step}`)
