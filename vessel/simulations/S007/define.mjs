#!/usr/bin/env node
// S007 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（その日に有効なレート・開いている外貨の額）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S007/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

// 外貨の額は、通貨を単位にした数量で持つ（器の金額は、取り込みで通貨を行の列から読めない。build.md「気づいたこと」）
const CURRENCIES = ['SGD', 'USD', 'EUR', 'JPY', 'MYR', 'AUD']
const fcField = (key, label) => ({ key, label, type: 'quantity', units: CURRENCIES })

// 通貨 C の、日 D に有効なレート（1 単位あたりの SGD）。一つの日付のレートは、その通貨の次の日付のレートの前の日まで有効
const RD = (C, D) => `max(fx_rate.filter(x, x.ccy == ${C} && x.date <= ${D}).map(x, x.date))`
const RATE = (C, D) => `(${C} == "SGD" ? 1 : fx_rate.filter(y, y.ccy == ${C} && y.date == ${RD(C, D)}).map(y, y.rate / y.unit)[0])`

// 扱う通貨：日 D に有効な扱う通貨の版のうち、いちばん新しい版に通貨 C があるか
const KNOWN = (C, D) => `ccy_policy.filter(p, p.valid_from <= ${D} && p.version == max(ccy_policy.filter(q, q.valid_from <= ${D}).map(q, q.version))).exists(p, p.list.contains(${C}))`

// 請求の型（売上・仕入で同じ形）
const invoiceType = (key, label, partyLabel) => ({ key, label, kind: 'commitment', fields: [
  { key: 'inv_no', label: '請求の番号', type: 'text' },
  { key: 'date', label: '日付', type: 'date' },
  { key: 'party', label: partyLabel, type: 'text' },
  { key: 'ccy', label: '通貨', type: 'text' },
  fcField('fc', '額（外貨）'),
  { key: 'known', label: '扱う通貨か', type: 'boolean' },
  { key: 'hold', label: '確認待ちの理由', type: 'text' },
  { key: 'rate_date', label: '当てたレートの日付', type: 'date' },
  { key: 'rate', label: '当てたレート（1 単位あたり）', type: 'number' },
  { key: 'sgd', label: '額（SGD）', type: 'money', currency: 'SGD' },
] })
const invoiceNorms = (type) => [
  { key: `${type}_known`, label: '扱う通貨か（請求の日に有効な、いちばん新しい版）', on: type, derive: 'known', version: 1, expr: KNOWN('ccy', 'date') },
  { key: `${type}_hold`, label: '確認待ちの理由', on: type, derive: 'hold', version: 1, expr: 'known ? "-" : "定義にない通貨 " + ccy' },
  { key: `${type}_rate_date`, label: '当てたレートの日付', on: type, derive: 'rate_date', version: 1, expr: `ccy == "SGD" ? date : ${RD('ccy', 'date')}` },
  { key: `${type}_rate`, label: '当てたレート', on: type, derive: 'rate', version: 1, expr: RATE('ccy', 'date') },
  { key: `${type}_sgd`, label: 'SGD への換算（セント未満を四捨五入）', on: type, derive: 'sgd', version: 1, expr: 'round(fc.amount * rate, 2)' },
  { key: `${type}_ccy`, label: '通貨の列と額の単位が同じ', on: type, refuse: true, version: 1, expr: 'fc.unit == ccy' },
]
const invoiceApproval = (key, type, label) => ({ key, label, type, steps: [
  { label: '定義にある通貨の換算（Clay）', role: 'member', ai: true, when: 'known && has(sgd)' },
  { label: '会計担当の確認（定義にない通貨・換算できない）', role: 'member', when: '!(known && has(sgd))' },
] })

// 入金と支払いの対応。実現の為替差損益は、対応させた外貨の額について、明細の日のレートと請求の日のレートで換算した額の差
const settleType = (key, label, invType) => ({ key, label, kind: 'fact', fields: [
  { key: 'inv', label: '請求', type: 'ref', ref: invType },
  { key: 'bank', label: '銀行の明細', type: 'ref', ref: 'bank_line' },
  fcField('amount', '対応させた額（外貨）'),
  { key: 'date', label: '日付（明細の日）', type: 'date' },
  { key: 'gain', label: '為替差損益（実現）', type: 'money', currency: 'SGD' },
] })
const settleNorms = (type, dir, gain) => [
  { key: `${type}_ref`, label: '明細の参照・通貨・入出金が請求と合う', on: type, refuse: true, version: 1, expr: `bank.ref == inv.inv_no && bank.ccy == inv.ccy && bank.dir == "${dir}" && amount.unit == inv.ccy` },
  { key: `${type}_date`, label: '対応の日は明細の日', on: type, derive: 'date', version: 1, expr: 'bank.date' },
  { key: `${type}_gain`, label: '実現の為替差損益', on: type, derive: 'gain', version: 1, expr: gain },
]

// 開いている外貨の額（日 D の終わり）：通貨 C の請求の額 − 対応させた額
const OPEN = (inv, settle, C, D) => `(sum(${inv}.filter(i, i.ccy == ${C} && i.date <= ${D}).map(i, i.fc.amount)) - sum(${settle}.filter(s, s.inv.ccy == ${C} && s.date <= ${D}).map(s, s.amount.amount)))`
const balanceView = (key, label, inv, settle) => ({ key, label, type: 'currency', where: `code != "SGD" && ${OPEN(inv, settle, 'code', 'as_of')} != 0`, columns: {
  Currency: 'code',
  // 外貨の額とレートは通貨ごとに単位が違うので、合計の行で足さないように文字で出す
  Open_FC: `string(${OPEN(inv, settle, 'code', 'as_of')})`,
  Closing_rate: `string(${RATE('code', 'as_of')} * (code == "JPY" ? 100 : 1))`,
  Open_SGD: `round(${OPEN(inv, settle, 'code', 'as_of')} * ${RATE('code', 'as_of')}, 2)`,
}, export: { columns: [{ column: 'Currency' }, { column: 'Open_FC', name: 'Open (FC)' }, { column: 'Closing_rate', name: 'Closing rate' }, { column: 'Open_SGD', name: 'Open (SGD)' }], places: 2, total: { label: 'Total', column: 'Currency' } } })

// 評価替え：請求ごとに、月の最後の日に開いている外貨の額を、その日のレートと請求の日のレートで換算した額の差
const INV = '(has(ar) ? ar : ap)'
const OPEN_ONE = `(has(ar) ? ar.fc.amount - sum(ar_settle.filter(s, s.inv.inv_no == ar.inv_no && s.date <= month_end).map(s, s.amount.amount)) : ap.fc.amount - sum(ap_settle.filter(s, s.inv.inv_no == ap.inv_no && s.date <= month_end).map(s, s.amount.amount)))`

const REALISED = (from, to) => `sum(ar_settle.filter(s, s.date >= ${from} && s.date <= ${to}).map(s, s.gain)) + sum(ap_settle.filter(s, s.date >= ${from} && s.date <= ${to}).map(s, s.gain))`
const UNREALISED = (from, to) => `sum(reval.filter(v, v.date >= ${from} && v.date <= ${to}).map(v, v.diff))`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Meranti Bay Trading の会計担当・財務部長・取締役が、外貨の売掛・買掛を、その日に有効な銀行のレートで SGD に換算して持ち、入金と支払いの実現の為替差損益と、月末の評価替えを出し、支払いを SGD の額で承認するために使う',
  sections: {
    things: ['通貨（SGD・USD・EUR・JPY・MYR・AUD）', '扱う通貨の版', '月'],
    commitments: ['売上の請求（売掛）', '仕入の請求（買掛）', '支払いの申請'],
    facts: ['銀行のレート（営業日ごと）', '多通貨口座の明細', '入金・支払いと請求の対応', '評価替えと戻し'],
    matches: ['入金 ↔ 売上の請求', '支払い ↔ 仕入の請求'],
    norms: ['その日に有効なレート（次の日付の前の日まで）', 'SGD への換算（セント未満を四捨五入）', '扱う通貨の版', '実現の為替差損益', '評価替え', '支払いの段階 2 の閾値 50,000.00 SGD'],
    time: ['月ごとに締める。締めは会計担当', '評価替えは月の最後の日、戻しは翌月 1 日'],
    intake: ['銀行のレートの CSV', '販売の仕組みの請求の CSV', '購買の担当の請求の CSV', '多通貨口座の明細の CSV'],
    approvals: ['定義にある通貨の換算・対応・戻し：Clay', '定義にない通貨の請求・レートの訂正の当て直し：会計担当', '評価替えの確定：財務部長', '支払い：財務部長、50,000.00 SGD を超えるとさらに取締役', '扱う通貨の版：財務部長'],
  },
  types: [
    { key: 'currency', label: '通貨', kind: 'resource', fields: [{ key: 'code', label: '通貨', type: 'text' }] },
    { key: 'month', label: '月', kind: 'resource', fields: [
      { key: 'month', label: '月', type: 'text' }, { key: 'start', label: '最初の日', type: 'date' }, { key: 'end', label: '最後の日', type: 'date' } ] },
    { key: 'ccy_policy', label: '扱う通貨の版', kind: 'document', fields: [
      { key: 'version', label: '版', type: 'number' },
      { key: 'valid_from', label: '有効になる日', type: 'date' },
      { key: 'list', label: '扱う通貨（カンマ区切り）', type: 'text' },
      { key: 'issued', label: '出した日', type: 'date' } ] },
    { key: 'fx_rate', label: '銀行のレート', kind: 'document', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'ccy', label: '通貨', type: 'text' },
      { key: 'unit', label: '単位', type: 'number' },
      { key: 'rate', label: 'レート（単位あたりの SGD）', type: 'number' } ] },
    invoiceType('sales_inv', '売上の請求', '得意先'),
    invoiceType('purch_inv', '仕入の請求', '仕入先'),
    { key: 'bank_line', label: '多通貨口座の明細', kind: 'fact', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'ccy', label: '通貨', type: 'text' },
      { key: 'dir', label: '入出金', type: 'choice', options: ['IN', 'OUT'] },
      fcField('fc', '額（外貨）'),
      { key: 'party', label: '相手', type: 'text' },
      { key: 'ref', label: '参照（請求の番号）', type: 'text' },
      { key: 'rate', label: '明細の日のレート', type: 'number' },
      { key: 'sgd', label: '額（SGD）', type: 'money', currency: 'SGD' } ] },
    settleType('ar_settle', '入金と売上の請求の対応', 'sales_inv'),
    settleType('ap_settle', '支払いと仕入の請求の対応', 'purch_inv'),
    { key: 'reval', label: '評価替え', kind: 'fact', fields: [
      { key: 'kind', label: '種類', type: 'choice', options: ['reval', 'reverse'] },
      { key: 'ar', label: '売上の請求', type: 'ref', ref: 'sales_inv' },
      { key: 'ap', label: '仕入の請求', type: 'ref', ref: 'purch_inv' },
      { key: 'reverses', label: '戻す評価替え', type: 'ref', ref: 'reval' },
      { key: 'month_end', label: '月の最後の日', type: 'date' },
      { key: 'date', label: '記録の日', type: 'date' },
      { key: 'open', label: '開いている外貨の額', type: 'number' },
      { key: 'close_rate', label: '月末のレート', type: 'number' },
      { key: 'diff', label: '為替差損益（評価替え）', type: 'money', currency: 'SGD' } ] },
    { key: 'payment', label: '支払いの申請', kind: 'commitment', fields: [
      { key: 'inv', label: '仕入の請求', type: 'ref', ref: 'purch_inv' },
      fcField('fc', '額（外貨）'),
      { key: 'planned', label: '支払いの予定日', type: 'date' },
      { key: 'rate', label: '予定日のレート', type: 'number' },
      { key: 'sgd', label: '額（SGD）', type: 'money', currency: 'SGD' } ] },
  ],
  norms: [
    { key: 'pay_threshold', label: '支払いの段階 2（取締役）の閾値', value: { amount: '50000.00', currency: 'SGD' }, valid_from: '2026-11-01', version: 1 },
    { key: 'rate_positive', label: 'レートと単位は正', on: 'fx_rate', refuse: true, version: 1, expr: 'rate > 0 && unit > 0' },
    ...invoiceNorms('sales_inv'),
    ...invoiceNorms('purch_inv'),
    { key: 'bank_rate', label: '明細の日のレート', on: 'bank_line', derive: 'rate', version: 1, expr: RATE('ccy', 'date') },
    { key: 'bank_sgd', label: '明細の SGD の額', on: 'bank_line', derive: 'sgd', version: 1, expr: 'round(fc.amount * rate, 2)' },
    // 売掛は増えれば益、買掛は減れば益
    ...settleNorms('ar_settle', 'IN', 'round(amount.amount * bank.rate, 2) - round(amount.amount * inv.rate, 2)'),
    ...settleNorms('ap_settle', 'OUT', 'round(amount.amount * inv.rate, 2) - round(amount.amount * bank.rate, 2)'),
    { key: 'reval_one', label: '評価替えは請求一つ、戻しは評価替え一つを指す', on: 'reval', refuse: true, version: 1,
      expr: 'kind == "reval" ? (has(ar) != has(ap)) && !has(reverses) : has(reverses) && !has(ar) && !has(ap) && reverses.kind == "reval"' },
    { key: 'reval_date', label: '評価替えは月の最後の日、戻しは翌月 1 日', on: 'reval', derive: 'date', version: 1, expr: 'kind == "reval" ? month_end : addDays(reverses.month_end, 1)' },
    { key: 'reval_open', label: '月の最後の日に開いている外貨の額', on: 'reval', derive: 'open', version: 1, expr: `kind == "reval" ? ${OPEN_ONE} : reverses.open` },
    { key: 'reval_rate', label: '月の最後の日のレート', on: 'reval', derive: 'close_rate', version: 1, expr: `kind == "reval" ? ${RATE(`${INV}.ccy`, 'month_end')} : reverses.close_rate` },
    { key: 'reval_diff', label: '評価替えの差（売掛は増えれば益、買掛は減れば益）。戻しは符号を変える', on: 'reval', derive: 'diff', version: 1,
      expr: `kind == "reverse" ? -reverses.diff : (has(ar) ? round(open * close_rate, 2) - round(open * ar.rate, 2) : round(open * ap.rate, 2) - round(open * close_rate, 2))` },
    { key: 'pay_rate', label: '予定日のレート', on: 'payment', derive: 'rate', version: 1, expr: RATE('fc.unit', 'planned') },
    { key: 'pay_sgd', label: '支払いの SGD の額', on: 'payment', derive: 'sgd', version: 1, expr: 'round(fc.amount * rate, 2)' },
    { key: 'pay_matches_inv', label: '支払いの通貨は請求の通貨', on: 'payment', refuse: true, version: 1, expr: 'fc.unit == inv.ccy' },
  ],
  intakes: [
    { key: 'rates_csv', label: '銀行のレートの CSV', type: 'fx_rate', columns: { date: 'Date', ccy: 'Currency', unit: 'Unit', rate: 'Rate' }, row_key: ['date', 'ccy'], on_change: 'restate', occurred: 'date', date_format: 'yyyy-MM-dd' },
    { key: 'sales_csv', label: '販売の仕組みの請求の書き出し', type: 'sales_inv', columns: { inv_no: 'Invoice', date: 'Date', party: 'Customer', ccy: 'Currency', fc: 'Amount', 'fc.unit': 'Currency' }, row_key: ['inv_no'], occurred: 'date', date_format: 'yyyy-MM-dd' },
    { key: 'purchases_csv', label: '購買の担当の請求の一覧', type: 'purch_inv', columns: { inv_no: 'Invoice', date: 'Date', party: 'Supplier', ccy: 'Currency', fc: 'Amount', 'fc.unit': 'Currency' }, row_key: ['inv_no'], occurred: 'date', date_format: 'yyyy-MM-dd' },
    { key: 'bank_csv', label: '多通貨口座の明細', type: 'bank_line', columns: { date: 'Date', ccy: 'Currency', dir: 'In/Out', fc: 'Amount', 'fc.unit': 'Currency', party: 'Counterparty', ref: 'Reference' }, row_key: ['date', 'ccy', 'dir', 'ref'], occurred: 'date', date_format: 'yyyy-MM-dd' },
  ],
  approvals: [
    { key: 'policy_confirm', label: '扱う通貨の版', type: 'ccy_policy', steps: [{ label: '財務部長', role: 'owner' }] },
    { key: 'currency_confirm', label: '通貨', type: 'currency', steps: [{ label: '会計担当', role: 'member' }] },
    { key: 'month_confirm', label: '月', type: 'month', steps: [{ label: '会計担当', role: 'member' }] },
    { key: 'rate_confirm', label: '銀行のレート', type: 'fx_rate', steps: [{ label: '銀行の CSV（Clay）', role: 'member', ai: true }] },
    invoiceApproval('sales_confirm', 'sales_inv', '売上の請求の換算'),
    invoiceApproval('purch_confirm', 'purch_inv', '仕入の請求の換算'),
    { key: 'bank_confirm', label: '明細', type: 'bank_line', steps: [{ label: '銀行の明細（Clay）', role: 'member', ai: true }] },
    { key: 'ar_settle_confirm', label: '入金の対応', type: 'ar_settle', steps: [{ label: '参照の請求への対応（Clay）', role: 'member', ai: true }] },
    { key: 'ap_settle_confirm', label: '支払いの対応', type: 'ap_settle', steps: [{ label: '参照の請求への対応（Clay）', role: 'member', ai: true }] },
    { key: 'reval_confirm', label: '評価替え', type: 'reval', steps: [
      { label: '財務部長（評価替えの確定）', role: 'owner', when: 'kind == "reval"' },
      { label: '戻し（Clay）', role: 'member', ai: true, when: 'kind == "reverse"' },
    ] },
    { key: 'payment_confirm', label: '支払いの承認', type: 'payment', steps: [
      { label: '財務部長', role: 'owner' },
      { label: '取締役（SGD で閾値を超える）', role: 'owner', when: 'sgd > pay_threshold' },
    ] },
  ],
  matches: [
    { key: 'receivables', label: '入金と売上の請求', type: 'ar_settle', amount: 'amount', commitment: { field: 'inv', amount: 'fc' }, fact: { field: 'bank', amount: 'fc' } },
    { key: 'payables', label: '支払いと仕入の請求', type: 'ap_settle', amount: 'amount', commitment: { field: 'inv', amount: 'fc' }, fact: { field: 'bank', amount: 'fc' } },
  ],
  allocations: [],
  views: [
    { key: 'rates', label: 'その日に有効なレート', type: 'currency', where: 'code != "SGD"', columns: { Currency: 'code', Rate_date: RD('code', 'as_of'), Rate: RATE('code', 'as_of') } },
    balanceView('ar_report', '月末の外貨の売掛', 'sales_inv', 'ar_settle'),
    balanceView('ap_report', '月末の外貨の買掛', 'purch_inv', 'ap_settle'),
    { key: 'fx_pl', label: '為替差損益（月ごと）', type: 'month', where: 'end <= as_of', columns: {
      Month: 'month',
      Realised: REALISED('start', 'end'),
      Unrealised: UNREALISED('start', 'end'),
      Total: `${REALISED('start', 'end')} + ${UNREALISED('start', 'end')}`,
    }, export: { columns: [{ column: 'Month' }, { column: 'Realised' }, { column: 'Unrealised' }, { column: 'Total' }], places: 2 } },
  ],
  closings: [
    { key: 'month', label: '月の締め（会計担当）', types: ['sales_inv', 'purch_inv', 'bank_line', 'ar_settle', 'ap_settle', 'reval'], role: 'member', requires: ['confirmed'], views: ['ar_report', 'ap_report', 'fx_pl'] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms')
