#!/usr/bin/env node
// S005 の定義書（function.json）を書き出す。会社の側の定義（scenario.md の「会社の側の定義」）を、
// 器の定義書の形（型・規範・取り込み口・確認の流れ・射影・締め）に入れたもの。
// 式は同じ部分を何度も書くので、ここで組み立てて JSON に書く。器に入るのは function.json だけ。
// 使い方: node vessel/simulations/S005/define.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const usd = (amount) => ({ amount, currency: 'USD' })
const calls = (amount) => ({ amount, unit: 'calls' })

// 暦月：器の式は日付から月の初めを出せないので、月ごとの版として書く（2026-01〜2027-12）
const months = []
for (let y = 2026; y <= 2027; y++) for (let m = 1; m <= 12; m++) {
  const first = `${y}-${String(m).padStart(2, '0')}-01`
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  months.push({ label: first.slice(0, 7), first, last })
}
const monthNorms = months.flatMap((mo, i) => [
  { key: 'month_start', label: '暦月の最初の日', value: mo.first, valid_from: mo.first, valid_to: mo.last, version: i + 1 },
  { key: 'month_label', label: '暦月（yyyy-MM）', value: mo.label, valid_from: mo.first, valid_to: mo.last, version: i + 1 },
])

// --- 射影の式（契約の行の上で読む。as_of はその月の終わりの日） ---
const PREV = 'addDays(month_start, -1)'
const KNOWN = 'contract.exists(c, c.customer_id == customer_id && c.start <= date && date <= c.end)'
const MINE = 'change.filter(m, m.base_no == contract_no)'
// 額 × 経過した日数 ÷ 期間の日数（セント未満は四捨五入）。X の日の終わりまでの累計
const cum = (amount, from, term, X) => `round(${amount} * double(max(min(daysBetween(${from}, ${X}) + 1, ${term}), 0)) / double(${term}), 2)`
const cumContract = (X) => cum('annual', 'start', 'term_days', X)
const cumChanges = (X) => `sum(${MINE}.map(m, ${cum('m.amount', 'm.on', 'm.term_days', X)}))`
const REV_SUB = `${cumContract('as_of')} - ${cumContract(PREV)} + ${cumChanges('as_of')} - ${cumChanges(PREV)}`
const BILLED = `(billed_on <= as_of ? annual : annual * 0) + sum(${MINE}.filter(m, m.on <= as_of).map(m, m.amount))`
const DEFERRED = `${BILLED} - ${cumContract('as_of')} - ${cumChanges('as_of')}`
const USED = 'sum(usage.filter(u, u.customer_id == customer_id && u.date >= month_start && u.date <= as_of && u.date >= start && u.date <= end).map(u, u.calls))'
const QUOTA_OF = (plan) => `(${plan} == "Scale" ? quota_scale : quota_growth)`
const BASE_LAST = `(${MINE}.size() > 0 ? min(${MINE}.map(m, addDays(m.on, -1))) : end)`
const DAYS_BASE = `double(max(daysBetween(max(start, month_start), min(${BASE_LAST}, as_of)) + 1, 0))`
const DAYS_CHANGES = `sum(${MINE}.map(m, ${QUOTA_OF('m.to_plan')} * double(max(daysBetween(max(m.on, month_start), min(m.end, as_of)) + 1, 0))))`
const QUOTA = `floorTo((${QUOTA_OF('plan')} * ${DAYS_BASE} + ${DAYS_CHANGES}) / double(daysBetween(month_start, as_of) + 1), quota_step)`
const OVER = `max(${USED} - ${QUOTA}, 0)`
const BLOCKS = `ceil(${OVER} / overage_block)`
const OVERAGE = `rate * ${BLOCKS}`
const CREDITS = 'sum(credit.filter(k, k.contract_no == contract_no && k.period == month_label).map(k, k.amount))'

const def = {
  name: '【架空】契約・使用量の請求と前受けの配分',
  differences: '年額の基本料金を契約の開始日に前払いで請求し、契約の期間に日割りで売上にする。月の枠を超えた API の呼び出しを翌月の初めに後払いで請求する。超過の単価は契約の開始日で決まる版',
  intent: '契約一覧と計測の CSV を台帳に取り込み、月ごとの売上（基本料金の配分と超過分）と前受けの残高を台帳と規範から出す。既知の顧客で契約の期間の中の計測は Clay が確定し、ほかはカスタマーサクセスの責任者が確かめる。契約と変更は経理、クレジットはカスタマーサクセスの責任者（大きいものは CEO も）が認め、月の締めは経理だけがする',
  sections: {
    things: ['顧客（顧客の識別子 acct_…、顧客名）。契約の行に持つ'],
    commitments: ['契約（契約番号・顧客・プラン・開始日・終わりの日・年額・請求日）', 'プランの変更（元の契約・変更の日・新しいプラン）。元の契約は書き換えず、差額の約束として足す'],
    facts: ['計測（顧客の識別子・日付・回数）', 'クレジット（請求済みの額を顧客に戻す）'],
    matches: [],
    norms: [
      'プラン：Growth 年額 12,000.00 USD・月の枠 200,000 回。Scale 年額 30,000.00 USD・月の枠 1,000,000 回',
      '超過の単価（1,000 回あたり）：版 1 は 2.00 USD（開始日が 2026-09-30 まで）、版 2 は 2.40 USD（2026-10-01 から）。契約の開始日で選び、プランの変更は元の契約の版を引き継ぐ',
      '超過：契約ごと・暦月ごとに使った回数 − その月の枠（0 未満は 0）。1,000 回未満の端数は切り上げ',
      '月の枠の日割り：プランごとに 枠 × その月にそのプランだった日数 ÷ その月の日数 を足し、1,000 回未満を切り捨て',
      'プランの変更の額：（新しい年額 − 今の年額）× 変更の日から終わりの日までの日数 ÷ 元の契約の日数。セント未満は四捨五入',
      '前受けの配分：年額と変更の額を、それぞれの期間に日割り。月の売上 = 月末までの累計（セント未満は四捨五入）− 前の月末までの累計',
      'クレジット：250.00 USD 以下はカスタマーサクセスの責任者、超えればそのあと CEO',
    ],
    time: ['暦月で締める。締めは経理だけ。その月の計測に確認待ちが残れば締めない', '締めた月の売上と残高は変えない。締めた後に分かった差は開いている月に出す'],
    intake: ['契約一覧の CSV（行の鍵は契約番号）', '開発が書き出す計測の CSV（行の鍵は顧客の識別子と日付）'],
    approvals: [
      '契約とプランの変更：経理',
      '計測：既知の顧客で契約の期間の中は Clay。そうでなければカスタマーサクセスの責任者が確定か理由つきの却下',
      'クレジット：250.00 USD 以下はカスタマーサクセスの責任者、超えればそのあと CEO',
      '締め：経理だけ',
    ],
  },
  types: [
    {
      key: 'contract', label: '契約', kind: 'commitment',
      fields: [
        { key: 'contract_no', label: '契約番号', type: 'text' },
        { key: 'customer_id', label: '顧客の識別子', type: 'text' },
        { key: 'customer_name', label: '顧客名', type: 'text' },
        { key: 'plan', label: 'プラン', type: 'choice', options: ['Growth', 'Scale'] },
        { key: 'start', label: '開始日', type: 'date' },
        { key: 'end', label: '終わりの日（含む）', type: 'date' },
        { key: 'annual', label: '年額', type: 'money', currency: 'USD' },
        { key: 'billed_on', label: '請求日', type: 'date' },
        { key: 'term_days', label: '期間の日数', type: 'number' },
        { key: 'rate', label: '超過の単価（1,000 回あたり）', type: 'money', currency: 'USD' },
        { key: 'rate_version', label: '超過の単価の版', type: 'number' },
      ],
    },
    {
      key: 'change', label: 'プランの変更', kind: 'commitment',
      fields: [
        { key: 'change_no', label: '変更の番号', type: 'text' },
        { key: 'base', label: '元の契約', type: 'ref', ref: 'contract' },
        { key: 'base_no', label: '元の契約番号', type: 'text' },
        { key: 'from_plan', label: '今のプラン', type: 'choice', options: ['Growth', 'Scale'] },
        { key: 'to_plan', label: '新しいプラン', type: 'choice', options: ['Growth', 'Scale'] },
        { key: 'on', label: '変更の日（請求日）', type: 'date' },
        { key: 'end', label: '終わりの日（元の契約と同じ）', type: 'date' },
        { key: 'term_days', label: '変更の期間の日数', type: 'number' },
        { key: 'amount', label: '変更の額', type: 'money', currency: 'USD' },
        { key: 'rate', label: '超過の単価（元の契約から）', type: 'money', currency: 'USD' },
        { key: 'rate_version', label: '超過の単価の版（元の契約から）', type: 'number' },
      ],
    },
    {
      key: 'usage', label: '計測', kind: 'fact',
      fields: [
        { key: 'customer_id', label: '顧客の識別子', type: 'text' },
        { key: 'date', label: '日付', type: 'date' },
        { key: 'calls', label: '回数', type: 'quantity', unit: 'calls' },
      ],
    },
    {
      key: 'credit', label: 'クレジット', kind: 'fact',
      fields: [
        { key: 'credit_no', label: 'クレジットの番号', type: 'text' },
        { key: 'customer_id', label: '顧客の識別子', type: 'text' },
        { key: 'contract_no', label: '契約番号', type: 'text' },
        { key: 'period', label: '売上から引く月（yyyy-MM）', type: 'text' },
        { key: 'amount', label: '額', type: 'money', currency: 'USD' },
        { key: 'reason', label: '理由', type: 'text' },
      ],
    },
  ],
  norms: [
    { key: 'plan_growth_annual', label: 'Growth の年額', value: usd('12000.00'), valid_from: '2025-01-01', version: 1 },
    { key: 'plan_scale_annual', label: 'Scale の年額', value: usd('30000.00'), valid_from: '2025-01-01', version: 1 },
    { key: 'quota_growth', label: 'Growth の月の枠', value: calls('200000'), valid_from: '2025-01-01', version: 1 },
    { key: 'quota_scale', label: 'Scale の月の枠', value: calls('1000000'), valid_from: '2025-01-01', version: 1 },
    { key: 'quota_step', label: '月の枠の日割りの切り捨ての単位', value: calls('1000'), valid_from: '2025-01-01', version: 1 },
    { key: 'overage_block', label: '超過の単価の単位（切り上げ）', value: calls('1000'), valid_from: '2025-01-01', version: 1 },
    { key: 'overage_rate', label: '超過の単価（1,000 回あたり）', value: usd('2.00'), valid_from: '2025-01-01', valid_to: '2026-09-30', version: 1 },
    { key: 'overage_rate', label: '超過の単価（1,000 回あたり）', value: usd('2.40'), valid_from: '2026-10-01', version: 2 },
    // 式から規範の版の番号を読めないので、同じ期間の版を数として並べて書いた
    { key: 'overage_rate_version', label: '超過の単価の版の番号', value: { amount: '1' }, valid_from: '2025-01-01', valid_to: '2026-09-30', version: 1 },
    { key: 'overage_rate_version', label: '超過の単価の版の番号', value: { amount: '2' }, valid_from: '2026-10-01', version: 2 },
    { key: 'credit_ceo_threshold', label: 'CEO も認めるクレジットの額（超えたら）', value: usd('250.00'), valid_from: '2025-01-01', version: 1 },
    ...monthNorms,

    { key: 'contract_term', label: '契約の期間の日数', on: 'contract', derive: 'term_days', expr: 'daysBetween(start, end) + 1', valid_from: '2025-01-01', version: 1 },
    { key: 'contract_rate', label: '超過の単価（開始日の版）', on: 'contract', derive: 'rate', expr: 'overage_rate', valid_from: '2025-01-01', version: 1 },
    { key: 'contract_rate_version', label: '超過の単価の版（開始日の版）', on: 'contract', derive: 'rate_version', expr: 'overage_rate_version.amount', valid_from: '2025-01-01', version: 1 },
    { key: 'contract_annual', label: '年額はプランの年額', on: 'contract', expr: `annual == ${'(plan == "Scale" ? plan_scale_annual : plan_growth_annual)'}`, valid_from: '2025-01-01', version: 1 },

    { key: 'change_end', label: '変更の終わりの日は元の契約と同じ', on: 'change', derive: 'end', expr: 'base.end', valid_from: '2025-01-01', version: 1 },
    { key: 'change_term', label: '変更の期間の日数', on: 'change', derive: 'term_days', expr: 'daysBetween(on, end) + 1', valid_from: '2025-01-01', version: 1 },
    { key: 'change_amount', label: 'プランの変更の額', on: 'change', derive: 'amount', expr: 'round(((to_plan == "Scale" ? plan_scale_annual : plan_growth_annual) - (from_plan == "Scale" ? plan_scale_annual : plan_growth_annual)) * double(term_days) / double(base.term_days), 2)', valid_from: '2025-01-01', version: 1 },
    { key: 'change_rate', label: '超過の単価は元の契約の版を引き継ぐ', on: 'change', derive: 'rate', expr: 'base.rate', valid_from: '2025-01-01', version: 1 },
    { key: 'change_rate_version', label: '超過の単価の版は元の契約の版', on: 'change', derive: 'rate_version', expr: 'base.rate_version', valid_from: '2025-01-01', version: 1 },

    { key: 'usage_known', label: '既知の顧客で契約の期間の中', on: 'usage', expr: KNOWN, valid_from: '2025-01-01', version: 1 },
  ],
  intakes: [
    {
      key: 'contracts_csv', label: '契約一覧', type: 'contract',
      columns: { contract_no: '契約番号', customer_id: '顧客の識別子', customer_name: '顧客名', plan: 'プラン', start: '開始日', end: '終わりの日', annual: '年額', billed_on: '請求日' },
      row_key: ['contract_no'], occurred: 'start', currency: 'USD', date_format: 'yyyy-MM-dd',
    },
    {
      key: 'usage_csv', label: '計測の書き出し', type: 'usage',
      columns: { customer_id: '顧客の識別子', date: '日付', calls: '回数' },
      row_key: ['customer_id', 'date'], occurred: 'date', date_format: 'yyyy-MM-dd',
    },
  ],
  approvals: [
    { key: 'contract_confirm', label: '契約の確定', type: 'contract', steps: [{ label: '経理', role: 'owner' }] },
    { key: 'change_confirm', label: 'プランの変更の確定', type: 'change', steps: [{ label: '経理', role: 'owner' }] },
    {
      key: 'usage_confirm', label: '計測の確定', type: 'usage',
      steps: [
        { label: '規範どおりの計測（Clay）', role: 'owner', ai: true, when: KNOWN },
        { label: 'カスタマーサクセスの責任者の確認', role: 'member', when: `!${KNOWN}` },
      ],
    },
    {
      key: 'credit_confirm', label: 'クレジットの承認', type: 'credit',
      steps: [
        { label: 'カスタマーサクセスの責任者', role: 'member' },
        { label: 'CEO', role: 'owner', when: 'amount > credit_ceo_threshold' },
      ],
    },
  ],
  matches: [],
  views: [
    {
      key: 'export', label: '会計ソフトに渡す値（月末の日で読む）', type: 'contract',
      where: 'start <= as_of && end >= month_start',
      columns: {
        PERIOD: 'month_label',
        CUSTOMER_ID: 'customer_id',
        REV_SUBSCRIPTION: REV_SUB,
        REV_USAGE: `${OVERAGE} - ${CREDITS}`,
        DEFERRED_END: DEFERRED,
      },
    },
    {
      key: 'usage_calc', label: '超過の計算（月末の日で読む）', type: 'contract',
      where: 'start <= as_of && end >= month_start',
      columns: {
        contract: 'contract_no', customer: 'customer_id', rate_version: 'rate_version',
        used: USED, quota: QUOTA, over: OVER, billed_calls: `${BLOCKS} * overage_block`, overage: OVERAGE,
      },
    },
    {
      key: 'allocation', label: '月ごとの基本料金の配分（契約ごと、変更を除く）', type: 'contract',
      columns: { contract: 'contract_no', month: 'month_label', revenue: `${cumContract('as_of')} - ${cumContract(PREV)}`, cumulative: cumContract('as_of') },
    },
    {
      key: 'change_allocation', label: 'プランの変更の配分', type: 'change',
      columns: { change: 'change_no', base: 'base_no', month: 'month_label', amount: 'amount', term_days: 'term_days', rate_version: 'rate_version', revenue: `${cum('amount', 'on', 'term_days', 'as_of')} - ${cum('amount', 'on', 'term_days', PREV)}` },
    },
  ],
  closings: [
    { key: 'month', label: '月の締め（経理）', types: ['usage', 'credit'], role: 'owner', requires: ['confirmed'], views: ['export'] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json:', def.types.length, 'types,', def.norms.length, 'norms,', def.views.length, 'views')
