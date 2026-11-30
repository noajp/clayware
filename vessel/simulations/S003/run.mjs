#!/usr/bin/env node
// S003 の組み立てを、器の入口（CLI --profile sim）だけで流すスクリプト。
// Sustainment と機能の作成・公開は CLI を手で打った（コマンドは build.md）。
// 使い方: node vessel/simulations/S003/run.mjs <step>
//   suppliers | orders | receipts | invoices | headers | credit | confirm <型の key>（receipt・supplier_invoice）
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

const eur = (n) => ({ amount: String(n), currency: 'EUR' })
const FN = ids.functionId
const show = (label, r) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, 400) : r.body.slice(0, 1500))

const SUPPLIERS = {
  wiesgrund: { name: '【架空】Stahlhandel Wiesgrund GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0.02', skonto_days: '10', net_days: '30', metal_surcharge: false },
  ebersfeld: { name: '【架空】Messingwerk Ebersfeld GmbH', country: 'DE', tax_treatment: '国内', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: true },
  rautenfeld: { name: '【架空】Galvanik Rautenfeld KG', country: 'DE', tax_treatment: '国内', skonto_rate: '0.03', skonto_days: '14', net_days: '30', metal_surcharge: false },
  pfannberg: { name: '【架空】Werkzeughandel Pfannberg GmbH', country: 'AT', tax_treatment: 'リバースチャージ', skonto_rate: '0', skonto_days: '0', net_days: '30', metal_surcharge: false },
}

// 発注の明細：[発注・明細, 発注, 日付, 仕入先, 品目, 数量, 単位, 単価]
const ORDERS = [
  ['B1-1', 'B1', '2026-11-02', 'wiesgrund', '快削鋼の丸棒 Ø20', '2000', 'kg', '1.42'],
  ['B1-2', 'B1', '2026-11-02', 'wiesgrund', '快削鋼の丸棒 Ø32', '1500', 'kg', '1.38'],
  ['B2-1', 'B2', '2026-11-03', 'ebersfeld', '真鍮の丸棒 Ø16（基本の単価）', '800', 'kg', '2.10'],
  ['B3-1', 'B3', '2026-11-05', 'rautenfeld', 'スリーブ H-220 の亜鉛めっき', '5000', 'Stk', '0.18'],
  ['B4-1', 'B4', '2026-11-06', 'pfannberg', '旋削のチップ CNMG 120408', '200', 'Stk', '6.40'],
]

const ingest = (intake, file) => sim('ingest-sustainment-records', FN, '--intake', intake, '--note', file, '--csv', `@${join(HERE, file)}`)

const steps = {
  suppliers() {
    ids.suppliers ??= {}
    for (const [k, fields] of Object.entries(SUPPLIERS)) {
      if (ids.suppliers[k]) continue
      const r = sim('assert-sustainment-record', FN, '--type-key', 'supplier', '--json', JSON.stringify({ fields }))
      show(k, r)
      if (r.ok) ids.suppliers[k] = r.body.data.ids[0]
    }
    save()
  },
  orders() {
    ids.orders ??= {}
    for (const [ref, po, day, sup, item, qty, unit, price] of ORDERS) {
      if (ids.orders[ref]) continue
      const fields = { line_ref: ref, po, ordered_on: day, supplier: ids.suppliers[sup], item, qty, unit, price: eur(price) }
      const r = sim('assert-sustainment-record', FN, '--type-key', 'po_line', '--occurred-on', day, '--json', JSON.stringify({ fields }))
      show(ref, r)
      if (r.ok) ids.orders[ref] = r.body.data.ids[0]
    }
    save()
  },
  receipts() {
    for (const n of [1, 2]) show(`receipts #${n}`, ingest('receipts_csv', 'receipts-2026-11.csv'))
  },
  invoices() {
    for (const n of [1, 2]) show(`invoice lines #${n}`, ingest('invoice_lines_csv', 'invoice-lines-2026-11.csv'))
  },
  headers() {
    for (const n of [1, 2]) show(`invoice headers #${n}`, ingest('invoice_headers_csv', 'invoice-headers-2026-11.csv'))
  },
  // Clay（このトークンは AI として記録される）が確定を試す。型の記録すべてに対して。
  confirm() {
    const type = process.argv[3]
    const list = sim('list-sustainment-records', FN, '--type-key', type)
    if (!list.ok) return show('list', list)
    for (const r of list.body.data.records.filter((x) => x.current && x.stage === 'claim')) {
      const label = r.fields.delivery_note ?? `${r.fields.supplier_name ?? ''} ${r.fields.number ?? ''}`
      show(`confirm ${label} ${r.fields.po_ref ?? ''} route=${JSON.stringify(r.evidence?.route?.steps ?? null)}`, sim('confirm-sustainment-record', r.id, '--note', 'S003：規範どおりなら Clay が確定する'))
    }
  },
  credit() {
    show('credit lines', ingest('credit_lines_csv', 'credit-lines-gs1.csv'))
    show('credit header', ingest('invoice_headers_csv', 'credit-header-gs1.csv'))
  },
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const step = process.argv[2]
  if (!steps[step]) {
    console.error(`step: ${Object.keys(steps).join(' | ')}`)
    process.exit(1)
  }
  steps[step]()
}
