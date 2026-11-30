#!/usr/bin/env node
// 前の回の欠け（ELE_GAP-026・028）を、S003 の台帳でもう一度確かめる（S004 の組み立ての手順 3）。
// 欠けの Element に書かれた受け入れ条件だけを見て流す（PR は読まない）。
// 使い方: node vessel/simulations/S004/recheck-s003.mjs <step>
//   views     S003 の機能を下書きに戻し、射影（views）を足して公開し直す
//   gap026    C2・C3 の未入荷と未請求、C4 の例外の一覧、C6 の支払いの候補
//   units     S003 の Sustainment に、数量を単位つきで持つ確かめ直しの機能を作って公開する
//   gap028    入荷の CSV を単位の列ごと取り込み、発注・明細ごとの合計を単位つきで読む
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '../../..')
const S003 = JSON.parse(readFileSync(join(HERE, '../S003/ids.json'), 'utf8'))
const IDS = join(HERE, 'recheck-ids.json')
let ids = {}
try { ids = JSON.parse(readFileSync(IDS, 'utf8')) } catch { /* first run */ }
const save = () => writeFileSync(IDS, JSON.stringify(ids, null, 2) + '\n')

function sim(command, ...args) {
  try {
    const out = execFileSync('node', [join(REPO, 'sdk/cli/clayware.mjs'), '--profile', 'sim', command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, body: JSON.parse(out) }
  } catch (e) {
    return { ok: false, code: e.status, body: (e.stdout || '') + (e.stderr || '') }
  }
}
const show = (label, r, n = 1500) => console.log(label, r.ok ? JSON.stringify(r.body.data).slice(0, n) : r.body.slice(0, 1500))
const FN = S003.functionId

const VIEWS = [
  {
    key: 'po_open', label: '発注の明細ごとの未入荷と未請求', type: 'po_line',
    columns: {
      line: 'line_ref',
      received: 'sum(receipt.filter(r, has(r.po_ref) && r.po_ref == line_ref).map(r, r.qty))',
      open: 'qty - sum(receipt.filter(r, has(r.po_ref) && r.po_ref == line_ref).map(r, r.qty))',
      unbilled: 'sum(receipt.filter(r, has(r.po_ref) && r.po_ref == line_ref).map(r, r.qty)) - sum(invoice_line.filter(l, l.po_ref == line_ref && l.kind == "基本").map(l, l.qty))',
    },
  },
  {
    key: 'payment', label: '支払いの候補', type: 'supplier_invoice',
    where: 'doc == "請求書" && stage == "confirmed"',
    columns: {
      number: 'number',
      discount_until: 'addDays(date, int(supplier.skonto_rate == 0 ? 0 : supplier.skonto_days))',
      pay: 'as_of <= addDays(date, int(supplier.skonto_days)) && supplier.skonto_rate > 0 ? round(gross * (1 - supplier.skonto_rate), 2) : gross',
    },
  },
]

const steps = {
  views() {
    const cur = sim('get-sustainment-function', FN)
    if (!cur.ok) return show('get', cur)
    show('draft', sim('set-sustainment-function-status', FN, '--status', 'draft'), 200)
    show('update', sim('update-sustainment-function', FN, '--json', JSON.stringify({ views: VIEWS })), 300)
    show('publish', sim('set-sustainment-function-status', FN, '--status', 'published'), 300)
  },
  gap026() {
    const po = sim('get-sustainment-projection', FN, '--view', 'po_open', '--day', '2026-11-30')
    show('po_open', po, 3000)
    for (const day of ['2026-11-20', '2026-11-21']) show(`payment ${day}`, sim('get-sustainment-projection', FN, '--view', 'payment', '--day', day), 3000)
    const ex = sim('get-sustainment-projection', FN, '--exceptions')
    show('exceptions', ex, 4000)
  },
  units() {
    if (ids.unitsFunctionId) return console.log('already', ids.unitsFunctionId)
    const def = {
      name: '【架空】確かめ直し：数量の単位（S004 の組み立てから）',
      intent: 'S003 の発注の明細と入荷を、数量を単位つきの一つの項目で持って読み直す（ELE_GAP-028 の確かめ直し）',
      sections: { things: [], commitments: ['発注の明細（数量と単位）'], facts: ['入荷（数量と単位）'], matches: [], norms: ['kg の上限との比較（単位の違う比較が止まるか）'], time: [], intake: ['倉庫の入荷一覧の CSV'], approvals: [] },
      types: [
        { key: 'po_line', label: '発注の明細', kind: 'commitment', fields: [
          { key: 'line_ref', label: '発注・明細', type: 'text' },
          { key: 'qty', label: '数量', type: 'quantity', units: ['kg', 'Stk'] },
        ] },
        { key: 'receipt', label: '入荷', kind: 'fact', fields: [
          { key: 'date', label: '入荷日', type: 'date' },
          { key: 'delivery_note', label: '納品書', type: 'text' },
          { key: 'po_ref', label: '発注・明細', type: 'text' },
          { key: 'qty', label: '数量', type: 'quantity', units: ['kg', 'Stk'] },
        ] },
      ],
      norms: [
        { key: 'kg_limit', label: 'kg の上限', value: { amount: '1000', unit: 'kg' }, valid_from: '2026-01-01', version: 1 },
        { key: 'within_kg_limit', label: 'kg の上限以下', on: 'receipt', expr: 'qty <= kg_limit', valid_from: '2026-01-01', version: 1 },
      ],
      intakes: [
        { key: 'receipts_csv', label: '倉庫の入荷一覧', type: 'receipt', columns: { date: '日付', delivery_note: '納品書', po_ref: '発注・明細', qty: '数量', 'qty.unit': '単位' }, row_key: ['delivery_note', 'po_ref'], occurred: 'date', date_format: 'yyyy-MM-dd' },
      ],
      approvals: [], matches: [], views: [],
    }
    const r = sim('create-sustainment-function', S003.sustainmentId, '--json', JSON.stringify(def))
    show('create', r, 600)
    if (!r.ok) return
    ids.unitsFunctionId = r.body.data.id ?? r.body.data.function?.id
    save()
    show('publish', sim('set-sustainment-function-status', ids.unitsFunctionId, '--status', 'published'), 600)
  },
  gap028() {
    const F = ids.unitsFunctionId
    show('ingest', sim('ingest-sustainment-records', F, '--intake', 'receipts_csv', '--note', 'S003 receipts-2026-11.csv（確かめ直し）', '--csv', `@${join(HERE, '../S003/receipts-2026-11.csv')}`), 1500)
    show('totals', sim('get-sustainment-projection', F, '--total-type', 'receipt', '--total-sum', 'qty', '--total-by', 'po_ref'), 2000)
    const recs = sim('list-sustainment-records', F, '--type-key', 'receipt', '--current')
    if (recs.ok) for (const r of recs.body.data.records) console.log(r.fields.po_ref, JSON.stringify(r.fields.qty), JSON.stringify(r.evidence?.norms?.unevaluated ?? []), JSON.stringify((r.evidence?.norms?.broken ?? []).map((b) => b.rule)))
  },
}

const step = process.argv[2]
if (!steps[step]) { console.error(`step: ${Object.keys(steps).join(' | ')}`); process.exit(1) }
steps[step]()
