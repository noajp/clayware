#!/usr/bin/env node
// S006 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（仕入先の表・資金の残高）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S006/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const GBP = (amount) => ({ amount, currency: 'GBP' })
const q = (s) => JSON.stringify(s)

// 仕入先ごとの区分（科目・資金・予算の行）。表にない仕入先は "?"（会計担当の確認待ち）。予算の行のない資金は "-"
const SUPPLIERS = [
  ['【架空】Ryburn Wholesale Foods', '5100', 'FC', 'Food'],
  ['【架空】Copley Lane Community Hall', '5200', 'FC', 'Venue'],
  ['【架空】Brightline Telecom', '5300', 'AL', 'Telephony & IT'],
  ['【架空】Hebble Office Supplies', '5400', 'GEN', '-'],
  ['【架空】Oakhurst Catering Equipment', '5500', 'KIT', '-'],
]
const bySupplier = (col) => SUPPLIERS.reduceRight((rest, s) => `purchase.supplier == ${q(s[0])} ? ${q(s[col])} : ${rest}`, '"?"')
const ACCOUNT = bySupplier(1)
const FUND = bySupplier(2)
const LINE = bySupplier(3)

// 寄付の資金：募金のコードから。空か GENERAL なら GEN、KITCHEN なら KIT、それ以外は "?"
const DONATION_FUND = 'appeal == "KITCHEN" ? "KIT" : appeal == "GENERAL" ? "GEN" : "?"'
// 一覧の中の寄付の資金（空の募金のコードは項目がないので、has で GEN にする）
const donationIn = (o, F) => `(has(${o}.appeal) ? (has(${o}.fund) && ${o}.fund == ${F}) : ${F} == "GEN")`

// 資金 F の、日 D の終わりの残高：期首 + 寄付 + Gift Aid + 助成の入金（対応させたもの） − 付けた支出（区分の行）
// 資金の型は funds（区分の行などの項目 fund と同じ名前だと、式の中で型が項目に隠れる）
const balance = (F, D) => [
  `sum(funds.filter(f, f.code == ${F}).map(f, f.opening))`,
  `sum(donation.filter(o, ${donationIn('o', F)} && o.date <= ${D}).map(o, o.amount))`,
  `sum(donation.filter(o, ${donationIn('o', F)} && o.date <= ${D} && o.gift_aid == "Y").map(o, round(o.amount * gift_aid_rate, 2)))`,
  `sum(grant_match.filter(m, m.fund == ${F} && m.date <= ${D}).map(m, m.amount))`,
].join(' + ') + ` - sum(line.filter(l, l.fund == ${F} && l.date <= ${D}).map(l, l.amount))`

// 給与の区分の行の額：先の行は額 × 割合のペニー未満四捨五入、最後の行（割合の合計が 1 になる行）は総額 − 先の行の合計
const before = 'line.filter(l, l.source == source && l.seq < seq)'
const PAY_AMOUNT = `share + sum(${before}.map(l, l.share)) == 1 ? payroll.gross - sum(${before}.map(l, l.amount)) : round(payroll.gross * share, 2)`
const PAY_SHARE = 'payroll.employee == "Kemi Ashdown" ? (fund == "FC" ? share_kemi_fc : fund == "AL" ? share_kemi_al : 0) : payroll.employee == "Ruth Penhallow" ? (fund == "AL" ? share_ruth_al : 0) : 0'
const RULE_FUND = `(kind == "purchase" ? (${FUND}) : fund)`
const WITHIN = '(fund == "GEN" || fund == "?" || amount <= available)'

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Calderbrook Community Larder の会計担当・事務局長・理事の会計担当が、寄付と助成のお金を使途の制限ごとに分けて持ち、制限つきの資金を残高の中で使い、助成元に予算の行ごとに報告するために使う',
  sections: {
    things: ['資金（GEN 一般・FC・AL・KIT）と期首の残高', '助成元と予算の行'],
    commitments: ['助成の契約（総額・期間）', '契約の回ごとの入金の約束', '予算の行'],
    facts: ['助成の入金（銀行の明細）', '寄付（寄付のサイト）', '給与（給与計算の会社）', '購入（会計ソフト）', '区分の行：支出を科目・資金・予算の行に分けたもの'],
    matches: ['助成の入金 ↔ 契約の回'],
    norms: ['寄付の資金は募金のコードから', 'Gift Aid は宣言のある寄付の 25%（有効期間つき）', '仕入先ごとの区分', '給与の按分（版は対象の月）', '制限つきの資金は支出の日の残高を超えて付けない'],
    time: ['暦の四半期で締める。締めは会計担当'],
    intake: ['銀行の CSV', '寄付のサイトの CSV', '給与計算の会社の CSV', '会計ソフトの購入の CSV'],
    approvals: ['助成の契約：事務局長', '区分の決まらない寄付と購入：会計担当', '上限を超える支出：理事の会計担当', '規範どおりのもの：Clay'],
  },
  types: [
    { key: 'funds', label: '資金', kind: 'resource', fields: [
      { key: 'code', label: '資金', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'restricted', label: '制限つき', type: 'boolean' },
      { key: 'opening', label: '期首の残高', type: 'money', currency: 'GBP' },
    ] },
    { key: 'grant', label: '助成の契約', kind: 'commitment', fields: [
      { key: 'grant_no', label: '契約', type: 'text' },
      { key: 'fund', label: '資金', type: 'text' },
      { key: 'funder', label: '助成元', type: 'text' },
      { key: 'total', label: '総額', type: 'money', currency: 'GBP' },
      { key: 'start', label: '期間の始まり', type: 'date' },
      { key: 'end', label: '期間の終わり', type: 'date' },
    ] },
    // 予算の行の名前は line_name（区分の行の型 line と同じ名前だと、式の中で型が項目に隠れる）
    { key: 'budget', label: '予算の行', kind: 'commitment', fields: [
      { key: 'fund', label: '資金', type: 'text' },
      { key: 'line_name', label: '予算の行', type: 'text' },
      { key: 'budget', label: '予算', type: 'money', currency: 'GBP' },
    ] },
    { key: 'instalment', label: '契約の回', kind: 'commitment', fields: [
      { key: 'grant_no', label: '契約', type: 'text' },
      { key: 'fund', label: '資金', type: 'text' },
      { key: 'n', label: '回', type: 'number' },
      { key: 'due', label: '入金の日', type: 'date' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'bank_ref', label: '振込の参照', type: 'text' },
    ] },
    { key: 'receipt', label: '入金', kind: 'fact', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'ref', label: '参照', type: 'text' },
    ] },
    { key: 'grant_match', label: '入金と回の対応', kind: 'fact', fields: [
      { key: 'instalment', label: '契約の回', type: 'ref', ref: 'instalment' },
      { key: 'receipt', label: '入金', type: 'ref', ref: 'receipt' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'fund', label: '資金', type: 'text' },
      { key: 'date', label: '日付', type: 'date' },
    ] },
    { key: 'donation', label: '寄付', kind: 'fact', fields: [
      { key: 'donation_no', label: '寄付の番号', type: 'text' },
      { key: 'date', label: '日付', type: 'date' },
      { key: 'donor', label: '寄付者', type: 'text' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'appeal', label: '募金のコード', type: 'text' },
      { key: 'gift_aid', label: 'Gift Aid の宣言', type: 'choice', options: ['Y', 'N'] },
      { key: 'fund', label: '資金', type: 'text' },
    ] },
    { key: 'payroll', label: '給与', kind: 'fact', fields: [
      { key: 'employee', label: '職員', type: 'text' },
      { key: 'month', label: '対象の月', type: 'text' },
      { key: 'paid', label: '支払日', type: 'date' },
      { key: 'gross', label: '総額', type: 'money', currency: 'GBP' },
    ] },
    { key: 'purchase', label: '購入', kind: 'fact', fields: [
      { key: 'purchase_no', label: '購入の番号', type: 'text' },
      { key: 'date', label: '日付', type: 'date' },
      { key: 'supplier', label: '仕入先', type: 'text' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'memo', label: '摘要', type: 'text' },
    ] },
    { key: 'line', label: '区分の行', kind: 'fact', fields: [
      { key: 'kind', label: '元', type: 'choice', options: ['purchase', 'payroll'] },
      { key: 'source', label: '元の記録の鍵', type: 'text' },
      { key: 'purchase', label: '購入', type: 'ref', ref: 'purchase' },
      { key: 'payroll', label: '給与', type: 'ref', ref: 'payroll' },
      { key: 'seq', label: '何行目', type: 'number' },
      { key: 'date', label: '日付', type: 'date' },
      { key: 'account', label: '科目', type: 'text' },
      { key: 'fund', label: '資金', type: 'text' },
      { key: 'budget_line', label: '予算の行', type: 'text' },
      { key: 'share', label: '割合', type: 'number' },
      { key: 'amount', label: '額', type: 'money', currency: 'GBP' },
      { key: 'available', label: '支出の日の資金の残高', type: 'money', currency: 'GBP' },
      { key: 'over', label: '残高を超える額', type: 'money', currency: 'GBP' },
    ] },
  ],
  norms: [
    { key: 'gift_aid_rate', label: 'Gift Aid の率', value: { amount: '0.25' }, valid_from: '2008-04-06', version: 1 },
    { key: 'fc_budget_staff', label: 'FC の予算：Staff', value: GBP('24000.00'), valid_from: '2026-10-01', valid_to: '2027-09-30', version: 1 },
    { key: 'fc_budget_food', label: 'FC の予算：Food', value: GBP('9000.00'), valid_from: '2026-10-01', valid_to: '2027-09-30', version: 1 },
    { key: 'fc_budget_venue', label: 'FC の予算：Venue', value: GBP('3000.00'), valid_from: '2026-10-01', valid_to: '2027-09-30', version: 1 },
    { key: 'al_budget_salaries', label: 'AL の予算：Salaries', value: GBP('15000.00'), valid_from: '2026-10-01', valid_to: '2027-09-30', version: 1 },
    { key: 'al_budget_tel', label: 'AL の予算：Telephony & IT', value: GBP('3000.00'), valid_from: '2026-10-01', valid_to: '2027-09-30', version: 1 },
    { key: 'share_kemi_fc', label: 'Kemi Ashdown の按分：FC・Staff', value: { amount: '0.60' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_fc', label: 'Kemi Ashdown の按分：FC・Staff', value: { amount: '0.70' }, valid_from: '2026-12-01', version: 2 },
    { key: 'share_kemi_al', label: 'Kemi Ashdown の按分：AL・Salaries', value: { amount: '0.40' }, valid_from: '2026-10-01', valid_to: '2026-11-30', version: 1 },
    { key: 'share_kemi_al', label: 'Kemi Ashdown の按分：AL・Salaries', value: { amount: '0.30' }, valid_from: '2026-12-01', version: 2 },
    { key: 'share_ruth_al', label: 'Ruth Penhallow の按分：AL・Salaries', value: { amount: '1' }, valid_from: '2026-10-01', version: 1 },
    // 暦の四半期の始まり（器の式は日付から四半期の初めを出せないので、四半期ごとの版で書く）
    { key: 'quarter_start', label: '四半期の始まり', value: '2026-10-01', valid_from: '2026-10-01', valid_to: '2026-12-31', version: 1 },
    { key: 'quarter_start', label: '四半期の始まり', value: '2027-01-01', valid_from: '2027-01-01', valid_to: '2027-03-31', version: 2 },
    { key: 'budget_amount', label: '予算の行の額', on: 'budget', derive: 'budget', refuse: true, version: 1,
      expr: 'fund == "FC" ? (line_name == "Staff" ? fc_budget_staff : line_name == "Food" ? fc_budget_food : fc_budget_venue) : (line_name == "Salaries" ? al_budget_salaries : al_budget_tel)' },
    { key: 'donation_fund', label: '寄付の資金（募金のコードから）', on: 'donation', derive: 'fund', version: 1, expr: DONATION_FUND },
    { key: 'match_ref', label: '入金の参照と額が契約の回と合う', on: 'grant_match', refuse: true, version: 1,
      expr: 'receipt.ref == instalment.bank_ref && amount == receipt.amount' },
    { key: 'match_fund', label: '対応の資金', on: 'grant_match', derive: 'fund', version: 1, expr: 'instalment.fund' },
    { key: 'match_date', label: '対応の日', on: 'grant_match', derive: 'date', version: 1, expr: 'receipt.date' },
    { key: 'line_date', label: '区分の行の日', on: 'line', derive: 'date', version: 1, expr: 'kind == "purchase" ? purchase.date : payroll.paid' },
    { key: 'line_account', label: '科目（仕入先の表、給与は 5000）', on: 'line', derive: 'account', version: 1, expr: `kind == "payroll" ? "5000" : (${ACCOUNT})` },
    // 給与の行は資金と予算の行を按分の行として渡す。規範が自分の項目を読むと循環になり、規範に「この種類の行だけ」の
    // 条件も書けないので、給与の行では購入を指さない項目を読ませて「計算できない」にし、渡した値を残す（回り道）
    { key: 'line_fund', label: '資金（仕入先の表。給与は按分の行で渡す）', on: 'line', derive: 'fund', version: 1, expr: `kind == "purchase" ? (${FUND}) : purchase.supplier` },
    { key: 'line_budget', label: '予算の行（仕入先の表。給与は按分の行で渡す）', on: 'line', derive: 'budget_line', version: 1, expr: `kind == "purchase" ? (${LINE}) : purchase.supplier` },
    { key: 'line_share', label: '割合（給与の按分。版は対象の月）', on: 'line', derive: 'share', version: 1, expr: `kind == "purchase" ? 1 : (${PAY_SHARE})` },
    { key: 'line_amount', label: '区分の行の額', on: 'line', derive: 'amount', version: 1,
      expr: `kind == "purchase" ? purchase.amount - sum(${before}.map(l, l.amount)) : (${PAY_AMOUNT})` },
    { key: 'pay_split', label: '給与の按分の額は規範どおり', on: 'line', refuse: true, version: 1, expr: `kind == "purchase" || (share > 0 && amount == (${PAY_AMOUNT}))` },
    { key: 'line_available', label: '支出の日の資金の残高（制限つきの資金）', on: 'line', derive: 'available', version: 1,
      expr: `fund == "GEN" || fund == "?" ? amount * 0 : ${balance('fund', 'date')}` },
    { key: 'line_over', label: '残高を超える額', on: 'line', derive: 'over', version: 1, expr: 'fund == "GEN" || fund == "?" ? amount * 0 : max(amount - available, amount * 0)' },
    { key: 'payroll_split_whole', label: '給与は区分の行に分け切られている', on: 'payroll', version: 1,
      expr: 'sum(line.filter(l, l.kind == "payroll" && l.source == employee + "|" + month).map(l, l.amount)) == gross' },
    { key: 'purchase_split_whole', label: '購入は区分の行に分け切られている', on: 'purchase', version: 1,
      expr: 'sum(line.filter(l, l.kind == "purchase" && l.source == purchase_no).map(l, l.amount)) == amount' },
  ],
  intakes: [
    { key: 'bank_csv', label: '銀行の明細', type: 'receipt', columns: { date: 'Date', amount: 'Amount', ref: 'Reference' }, row_key: ['date', 'ref'], occurred: 'date', currency: 'GBP', date_format: 'yyyy-MM-dd' },
    { key: 'donations_csv', label: '寄付のサイトの書き出し', type: 'donation', columns: { donation_no: 'Donation ID', date: 'Date', donor: 'Donor ID', amount: 'Amount', appeal: 'Appeal code', gift_aid: 'Gift Aid' }, row_key: ['donation_no'], occurred: 'date', currency: 'GBP', date_format: 'yyyy-MM-dd' },
    { key: 'payroll_csv', label: '給与計算の会社の CSV', type: 'payroll', columns: { employee: 'Employee', month: 'Pay month', paid: 'Pay date', gross: 'Gross cost' }, row_key: ['employee', 'month'], occurred: 'paid', currency: 'GBP', date_format: 'yyyy-MM-dd' },
    { key: 'purchases_csv', label: '会計ソフトの購入の書き出し', type: 'purchase', columns: { purchase_no: 'Ref', date: 'Date', supplier: 'Supplier', amount: 'Net', memo: 'Description' }, row_key: ['purchase_no'], occurred: 'date', currency: 'GBP', date_format: 'yyyy-MM-dd' },
  ],
  approvals: [
    { key: 'fund_confirm', label: '資金と期首の残高', type: 'funds', steps: [{ label: '会計担当', role: 'member' }] },
    { key: 'grant_confirm', label: '助成の契約の確定', type: 'grant', steps: [{ label: '事務局長', role: 'owner' }] },
    { key: 'budget_confirm', label: '予算の行の確定', type: 'budget', steps: [{ label: '事務局長', role: 'owner' }] },
    { key: 'instalment_confirm', label: '契約の回の確定', type: 'instalment', steps: [{ label: '事務局長', role: 'owner' }] },
    { key: 'receipt_confirm', label: '入金', type: 'receipt', steps: [{ label: '銀行の明細（Clay）', role: 'member', ai: true }] },
    { key: 'match_confirm', label: '入金と回の対応', type: 'grant_match', steps: [{ label: '参照と額が合う対応（Clay）', role: 'member', ai: true }] },
    { key: 'payroll_confirm', label: '給与', type: 'payroll', steps: [{ label: '給与計算の会社の明細（Clay）', role: 'member', ai: true }] },
    { key: 'purchase_confirm', label: '購入', type: 'purchase', steps: [{ label: '会計ソフトの明細（Clay）', role: 'member', ai: true }] },
    { key: 'donation_confirm', label: '寄付の資金', type: 'donation', steps: [
      { label: '規範どおりの資金（Clay）', role: 'member', ai: true, when: `fund != "?" && fund == (${DONATION_FUND})` },
      { label: '会計担当の確認', role: 'member', when: `!(fund != "?" && fund == (${DONATION_FUND}))` },
    ] },
    { key: 'line_confirm', label: '支出の区分', type: 'line', steps: [
      { label: '規範どおりの区分（Clay）', role: 'member', ai: true, when: `fund != "?" && account != "?" && fund == ${RULE_FUND} && ${WITHIN}` },
      { label: '会計担当の確認（区分が決まらない）', role: 'member', when: `fund == "?" || account == "?" || fund != ${RULE_FUND}` },
      { label: '理事の会計担当（制限つきの資金の残高を超える）', role: 'owner', when: `!${WITHIN}` },
    ] },
  ],
  matches: [
    { key: 'grant_receipts', label: '助成の入金と契約の回', type: 'grant_match', amount: 'amount', commitment: { field: 'instalment', amount: 'amount' }, fact: { field: 'receipt', amount: 'amount' } },
  ],
  views: [
    { key: 'fund_balance', label: '資金の残高（読む日の終わり）', type: 'funds', columns: {
      FUND: 'code',
      OPENING: 'opening',
      DONATIONS: `sum(donation.filter(o, ${donationIn('o', 'code')} && o.date <= as_of).map(o, o.amount))`,
      GIFT_AID: `sum(donation.filter(o, ${donationIn('o', 'code')} && o.date <= as_of && o.gift_aid == "Y").map(o, round(o.amount * gift_aid_rate, 2)))`,
      GRANTS: 'sum(grant_match.filter(m, m.fund == code && m.date <= as_of).map(m, m.amount))',
      SPENT: 'sum(line.filter(l, l.fund == code && l.date <= as_of).map(l, l.amount))',
      BALANCE: balance('code', 'as_of'),
    } },
    { key: 'fc_report', label: 'FC の報告（四半期の終わりの日で読む）', type: 'budget', where: 'fund == "FC"', columns: {
      Budget_line: 'line_name',
      Budget: 'budget',
      Spent_this_quarter: 'sum(line.filter(l, l.fund == "FC" && l.budget_line == line_name && l.date >= quarter_start && l.date <= as_of).map(l, l.amount))',
      Spent_to_date: 'sum(line.filter(l, l.fund == "FC" && l.budget_line == line_name && l.date <= as_of).map(l, l.amount))',
      Remaining: 'budget - sum(line.filter(l, l.fund == "FC" && l.budget_line == line_name && l.date <= as_of).map(l, l.amount))',
    } },
    { key: 'al_report', label: 'AL の報告（四半期の終わりの日で読む）', type: 'budget', where: 'fund == "AL"', columns: {
      Category: 'line_name',
      Grant_budget: 'budget',
      Actual_to_date: 'sum(line.filter(l, l.fund == "AL" && l.budget_line == line_name && l.date <= as_of).map(l, l.amount))',
      Variance: 'budget - sum(line.filter(l, l.fund == "AL" && l.budget_line == line_name && l.date <= as_of).map(l, l.amount))',
    } },
  ],
  closings: [
    { key: 'quarter', label: '四半期の締め（会計担当）', types: ['receipt', 'grant_match', 'donation', 'payroll', 'purchase', 'line'], role: 'member', requires: ['confirmed'], views: ['fund_balance', 'fc_report', 'al_report'] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms')
