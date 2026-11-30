#!/usr/bin/env node
// S011 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（週の中の割増、前に出した行との差、入金の当てはめ）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S011/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const EUR = (amount) => ({ amount: String(amount), currency: 'EUR' })

// Placement ごとの時給（版つき）。scenario「派遣スタッフと Placement」
const PLACEMENTS = [
  { pl: 'PL-101', pay: [['15.20', '2026-11-30'], ['15.80', '2026-12-07']], bill: [['28.50', '2026-11-30'], ['29.40', '2026-12-10']] },
  { pl: 'PL-102', pay: [['16.00', '2026-11-30'], ['16.60', '2026-12-07']], bill: [['30.00', '2026-11-30'], ['31.00', '2026-12-10']] },
  { pl: 'PL-201', pay: [['19.00', '2026-11-30'], ['19.70', '2026-12-07']], bill: [['36.00', '2026-11-30']] },
]
const ruleKey = (side, pl) => `${side}_${pl.replace('-', '').toLowerCase()}`
const dayBefore = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10)
const rateNorms = []
for (const p of PLACEMENTS) for (const side of ['pay', 'bill']) {
  const versions = p[side]
  versions.forEach(([amount, from], i) => {
    const next = versions[i + 1]
    rateNorms.push({ key: ruleKey(side, p.pl), label: `${p.pl} の${side === 'pay' ? '給与の時給（労働協約）' : '請求の時給（派遣先との契約）'}`, value: EUR(amount), valid_from: from, ...(next ? { valid_to: dayBefore(next[1]) } : {}), version: i + 1 })
  })
}
// その日の時給：稼働の記録の日に有効な版（規範の版は記録の日で選ばれる）
const RATE = (side) => PLACEMENTS.slice(0, -1).map((p) => `pl == "${p.pl}" ? ${ruleKey(side, p.pl)} : `).join('') + ruleKey(side, PLACEMENTS.at(-1).pl)

// 週の中の割増（記録 x の日の区分ごとの時間）。月〜金を日付の順に足し、40 時間を超えた分が残業、土曜はすべて土曜
const PRIOR = (x) => `sum(hours.filter(y, y.pl == ${x}.pl && y.monday == ${x}.monday && y.dow < 6 && y.date < ${x}.date).map(y, y.hours))`
const SPLIT = (x) => `[${PRIOR(x)}].map(p, [${x}.dow == 6 ? 0 : max(0, min(${x}.hours, max(0, week_hours.amount - p)))].map(n, [["Normal", n, 100], ["Overtime", ${x}.dow == 6 ? 0 : ${x}.hours - n, ot_rate.amount], ["Saturday", ${x}.dow == 6 ? ${x}.hours : 0, sat_rate.amount]])[0])[0]`
// 行：今の割増で数えた区分の時間と額 − 前に出した同じ Placement・日・区分の行（差だけが行になる。区分や日をまたいで差し引きしない）。
// 「前に出した」は、この記録より前の日（請求は下書きした日、給与は週）の行だけ。射影と例外は台帳のすべての記録で式を計算し直すので、
// 記録の順で決まる値は、記録が持つ日で前後を決める（build.md「起票しなかったが次に効くもの」）
const LINES = ({ src, prev, before, rate, head }) => `sum(${src}.map(x, ${SPLIT('x')}.map(c, [${prev}.filter(i, ${before} && i.pl == x.pl && i.date == x.date && i.category == c[0])].map(q, {${head}, "pl": x.pl, "date": x.date, "week": x.week, "category": c[0], "pct": c[2], "rate": x.${rate}, "hours": c[1] - sum(q.map(i, i.hours)), "amount": round(x.${rate} * c[1] * c[2] / 100, 2) - sum(q.map(i, i.amount))})[0]))).filter(l, l.hours != 0 || l.amount.amount != 0)`
const INV_LINES = LINES({ src: 'hours.filter(x, x.client == client && x.monday == monday)', prev: 'inv_line', before: 'i.drafted_on < drafted_on', rate: 'bill_rate', head: '"inv_no": inv_no, "client": client, "drafted_on": drafted_on' })
const PAY_LINES = LINES({ src: 'hours.filter(x, x.emp == emp && x.monday == ref_monday)', prev: 'pay_line', before: 'i.pay_monday < monday', rate: 'pay_rate', head: '"pay_no": pay_no, "emp": emp, "ref_week": ref_week, "pay_monday": monday' })

// 請求の額は、請求の記録の項目（excl など）ではなく、その請求の行から数える。射影と例外は記録の派生の項目を今の台帳で計算し直し、
// 後から訂正された稼働を読んで送った請求の額まで変えてしまうが、配分の行は主張したときの行のまま残るため（build.md「起票しなかったが次に効くもの」）
const LX = (no) => `sum(inv_line.filter(l, l.inv_no == ${no}).map(l, l.amount))`
const PARTS = (no, kind) => `[${LX(no)}].map(e, [[round(e * vat_rate.amount / 100, 2), ${kind} == "Invoice" ? round(e * g_rate.amount / 100, 2) : e * 0]].map(t,{"excl": e, "vat": t[0], "total": e + t[0], "g": t[1], "regular": e + t[0] - t[1]})[0])[0]`
// 入金：その口座の分（part）、その入金より前に当たった分
const EARLIER = '(q.date < date || (q.date == date && q.txn < txn))'
const PAIDQ = (i) => `((receipt.exists(q, ${EARLIER} && q.account == account && q.matched && q.reference.contains(${i}.inv_no)) ? part : part * 0) + sum(confirmed(apply).filter(a, a.inv_no == ${i}.inv_no && receipt.exists(q, ${EARLIER} && q.txn == a.txn && q.account == account)).map(a, receipt.filter(q, q.txn == a.txn)[0].amount)))`
const LEFT = (i) => `[${PARTS(`${i}.inv_no`, `${i}.kind`)}].map(p, [account == "G" ? p.g : p.regular].map(part, part - ${PAIDQ(i)})[0])[0]`

// 射影：請求の記録の項目、その行から数えた額（P）、その日までに当たった入金
const I = (f) => `inv.filter(i, i.inv_no == inv_no)[0].${f}`
const P = (f) => `${PARTS('inv_no', I('kind'))}.${f}`
const PAID_DOC = `[${PARTS('inv_no', I('kind'))}].map(p, (receipt.exists(q, q.date <= as_of && q.account == "Regular" && q.matched && q.reference.contains(inv_no)) ? p.regular : p.excl * 0) + (receipt.exists(q, q.date <= as_of && q.account == "G" && q.matched && q.reference.contains(inv_no)) ? p.g : p.excl * 0) + sum(confirmed(apply).filter(a, a.inv_no == inv_no && receipt.exists(q, q.txn == a.txn && q.date <= as_of)).map(a, receipt.filter(q, q.txn == a.txn)[0].amount)))[0]`
const GROSS = (no) => `sum(pay_line.filter(l, l.pay_no == ${no}).map(l, l.amount))`
const RESERVED = `sum(pay.filter(p, p.emp == emp_no && pay_close.exists(c, c.monday == p.monday && c.closed_on <= as_of)).map(p, round(${GROSS('p.pay_no')} * reserve_rate.amount / 100, 2)))`
const MON = (d) => `addDays(${d}, -((${d}.getDayOfWeek() + 6) % 7))`
const WEEK_OF = (m) => `[addDays(${m}, 3)].map(t, string(t.getFullYear()) + "-W" + [int(daysBetween(string(t.getFullYear()) + "-01-01", t) / 7) + 1].map(n, (n < 10 ? "0" : "") + string(n))[0])[0]`
const HOURS_TEXT = (sumExpr) => `string(${sumExpr})`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Kempenstroom Uitzendgroep の Planner・Finance Manager・Director・Payroll が、派遣先から届く 1 日の稼働を確定し、その稼働から派遣先への週の請求（VAT と G 口座の分）と派遣スタッフの週の給与の行を同じ割増で作り、稼働の訂正をクレジットノートと給与の訂正の行に回し、二つの口座の入金を請求に当て、請求・給与・粗利・休暇手当の積み立てを出すために使う',
  sections: {
    things: ['派遣先（短縮名・銀行の明細に出る名前・稼働の届き方）', '派遣スタッフ（社員番号・バッジ）'],
    commitments: ['Placement（派遣スタッフ・派遣先・始まりの日）と、給与の時給・請求の時給の版', '請求とクレジットノート（派遣先・週ごと、番号 F26-nnnn・C26-nnnn）', '請求の行（稼働の日・区分ごと）', '給与の週（派遣スタッフ・週・行の種類ごと）と支払いの行'],
    facts: ['1 日の稼働（Placement と日付、0.5 時間の単位）', '週の稼働の用紙（Hazelaar の PDF、署名者）', '送付', '給与の週の締め（Payroll）', '期首の休暇手当の積み立て', '銀行の入金（Regular と G の口座）', '番号の合わない入金の当てはめ（Payroll）'],
    matches: ['入金 → 請求（参照欄の番号の、その口座の分の残りの和が額に等しいとき、または Payroll の当てはめ）'],
    norms: ['週 40 時間を超えた月〜金の時間は残業 125%、土曜は 150%（40 時間に数えない）', '請求の行は時間 × その日の請求の時給 × 率、支払いの行は時間 × その日の給与の時給 × 率（1 セント未満を四捨五入）', 'VAT 21%、G 口座の分は税抜きの 30%（クレジットノートは G 口座の分を持たない）', '休暇手当の積み立ては総額の 8%'],
    time: ['週は ISO の週（月曜に始まる）', '請求はその週が終わってから。期日は送付の 14 日後', '給与の週は毎週締める。締めた週には行を足せない'],
    intake: ['Koelvers の稼働の CSV（入退場の端末）', 'Hazelaar の署名した週の稼働の PDF（Clay が読む）', '銀行の明細の CSV', '期首の積み立て（給与のソフトから Payroll）'],
    approvals: ['稼働と訂正の確定：Planner', '請求：Finance Manager。クレジットノート：Finance Manager → Director。送付：Finance Manager', '給与の週の締めと、番号の合わない入金の当てはめ：Payroll（理由つき）', '請求とクレジットノートの下書き、割増と額の計算、給与の行の下書き、番号の合う入金の当てはめ：Clay が規程で'],
  },
  types: [
    { key: 'customer', label: '派遣先', kind: 'party', fields: [
      { key: 'name', label: '名前', type: 'text' },
      { key: 'short', label: '短縮名', type: 'text' },
      { key: 'bank_name', label: '明細に出る名前', type: 'text' },
      { key: 'delivery', label: '稼働の届き方', type: 'choice', options: ['CSV', 'PDF'] },
    ] },
    { key: 'staff', label: '派遣スタッフ', kind: 'party', fields: [
      { key: 'emp_no', label: '社員番号', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'badge', label: 'バッジ（Koelvers の CSV）', type: 'text' },
    ] },
    { key: 'placement', label: 'Placement', kind: 'commitment', fields: [
      { key: 'pl', label: '番号', type: 'text' },
      { key: 'emp_no', label: '社員番号', type: 'text' },
      { key: 'client', label: '派遣先（短縮名）', type: 'text' },
      { key: 'start', label: '始まりの日', type: 'date' },
    ] },
    { key: 'timesheet', label: '週の稼働の用紙（署名つき）', kind: 'fact', fields: [
      { key: 'pl', label: 'Placement', type: 'text' },
      { key: 'monday', label: '週の始まり（月曜）', type: 'date' },
      { key: 'signer', label: '署名者', type: 'text' },
      { key: 'mon', label: '月', type: 'number' },
      { key: 'tue', label: '火', type: 'number' },
      { key: 'wed', label: '水', type: 'number' },
      { key: 'thu', label: '木', type: 'number' },
      { key: 'fri', label: '金', type: 'number' },
      { key: 'sat', label: '土', type: 'number' },
    ] },
    { key: 'hours', label: '1 日の稼働', kind: 'fact', fields: [
      { key: 'badge', label: 'バッジ', type: 'text' },
      { key: 'pl', label: 'Placement', type: 'text' },
      { key: 'date', label: '日付', type: 'date' },
      { key: 'hours', label: '時間', type: 'number' },
      { key: 'sheet', label: 'もとの用紙', type: 'ref', ref: 'timesheet' },
      { key: 'signer', label: '署名者', type: 'text' },
      { key: 'emp', label: '社員番号', type: 'text' },
      { key: 'client', label: '派遣先（短縮名）', type: 'text' },
      { key: 'dow', label: '曜日（0 日〜6 土）', type: 'number' },
      { key: 'monday', label: '週の始まり（月曜）', type: 'date' },
      { key: 'week', label: '週（ISO）', type: 'text' },
      { key: 'bill_rate', label: 'その日の請求の時給', type: 'money', currency: 'EUR' },
      { key: 'pay_rate', label: 'その日の給与の時給', type: 'money', currency: 'EUR' },
    ] },
    { key: 'inv', label: '請求とクレジットノート', kind: 'commitment', fields: [
      { key: 'inv_no', label: '番号', type: 'text' },
      { key: 'kind', label: '種類', type: 'choice', options: ['Invoice', 'Credit'] },
      { key: 'client', label: '派遣先（短縮名）', type: 'text' },
      { key: 'week', label: '週', type: 'text' },
      { key: 'monday', label: '週の始まり（月曜）', type: 'date' },
      { key: 'drafted_on', label: '下書きした日', type: 'date' },
      { key: 'excl', label: '税抜きの額', type: 'money', currency: 'EUR' },
      { key: 'vat', label: 'VAT', type: 'money', currency: 'EUR' },
      { key: 'total', label: 'VAT 込みの額', type: 'money', currency: 'EUR' },
      { key: 'g_part', label: 'G 口座の分', type: 'money', currency: 'EUR' },
      { key: 'regular_part', label: '通常の口座の分', type: 'money', currency: 'EUR' },
    ] },
    { key: 'inv_line', label: '請求の行', kind: 'commitment', fields: [
      { key: 'inv', label: '請求', type: 'ref', ref: 'inv' },
      { key: 'inv_no', label: '番号', type: 'text' },
      { key: 'client', label: '派遣先', type: 'text' },
      { key: 'drafted_on', label: '請求を下書きした日', type: 'date' },
      { key: 'pl', label: 'Placement', type: 'text' },
      { key: 'date', label: '稼働の日', type: 'date' },
      { key: 'week', label: '週', type: 'text' },
      { key: 'category', label: '区分', type: 'choice', options: ['Normal', 'Overtime', 'Saturday'] },
      { key: 'pct', label: '率（%）', type: 'number' },
      { key: 'rate', label: '使った請求の時給', type: 'money', currency: 'EUR' },
      { key: 'hours', label: '時間', type: 'number' },
      { key: 'amount', label: '額', type: 'money', currency: 'EUR' },
    ] },
    { key: 'send', label: '送付', kind: 'fact', fields: [
      { key: 'inv_no', label: '番号', type: 'text' },
      { key: 'sent_on', label: '送付の日', type: 'date' },
      { key: 'due_on', label: '期日（クレジットノートは空）', type: 'text' },
    ] },
    { key: 'pay', label: '給与の週の行（派遣スタッフ・週・種類）', kind: 'commitment', fields: [
      { key: 'pay_no', label: '番号', type: 'text' },
      { key: 'emp', label: '社員番号', type: 'text' },
      { key: 'week', label: '週', type: 'text' },
      { key: 'monday', label: '週の始まり（月曜）', type: 'date' },
      { key: 'kind', label: '種類', type: 'choice', options: ['Regular', 'Correction'] },
      { key: 'ref_week', label: '元の週', type: 'text' },
      { key: 'ref_monday', label: '元の週の始まり', type: 'date' },
      { key: 'drafted_on', label: '下書きした日', type: 'date' },
      { key: 'gross', label: '総額', type: 'money', currency: 'EUR' },
      { key: 'reserve', label: '休暇手当の積み立て', type: 'money', currency: 'EUR' },
    ] },
    { key: 'pay_line', label: '支払いの行', kind: 'commitment', fields: [
      { key: 'pay', label: '給与の週の行', type: 'ref', ref: 'pay' },
      { key: 'pay_no', label: '番号', type: 'text' },
      { key: 'emp', label: '社員番号', type: 'text' },
      { key: 'ref_week', label: '元の週', type: 'text' },
      { key: 'pay_monday', label: '行が入った給与の週の始まり', type: 'date' },
      { key: 'pl', label: 'Placement', type: 'text' },
      { key: 'date', label: '稼働の日', type: 'date' },
      { key: 'week', label: '週', type: 'text' },
      { key: 'category', label: '区分', type: 'choice', options: ['Normal', 'Overtime', 'Saturday'] },
      { key: 'pct', label: '率（%）', type: 'number' },
      { key: 'rate', label: '使った給与の時給', type: 'money', currency: 'EUR' },
      { key: 'hours', label: '時間', type: 'number' },
      { key: 'amount', label: '額', type: 'money', currency: 'EUR' },
    ] },
    { key: 'pay_close', label: '給与の週の締め（Payroll）', kind: 'fact', fields: [
      { key: 'week', label: '週', type: 'text' },
      { key: 'monday', label: '週の始まり（月曜）', type: 'date' },
      { key: 'closed_on', label: '締めた日', type: 'date' },
    ] },
    { key: 'opening', label: '期首の休暇手当の積み立て', kind: 'fact', fields: [
      { key: 'emp_no', label: '社員番号', type: 'text' },
      { key: 'amount', label: '残高', type: 'money', currency: 'EUR' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
    { key: 'receipt', label: '銀行の入金', kind: 'fact', fields: [
      { key: 'txn', label: 'Transaction ID', type: 'text' },
      { key: 'account', label: 'Account', type: 'choice', options: ['Regular', 'G'] },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'amount', label: 'Amount', type: 'money', currency: 'EUR' },
      { key: 'counterparty', label: 'Counterparty', type: 'text' },
      { key: 'reference', label: 'Reference', type: 'text' },
      { key: 'matched', label: '参照欄の番号で当たった', type: 'boolean' },
      { key: 'candidate', label: '候補（番号が合わないとき）', type: 'text' },
    ] },
    { key: 'apply', label: '番号の合わない入金の当てはめ', kind: 'fact', fields: [
      { key: 'txn', label: 'Transaction ID', type: 'text' },
      { key: 'inv_no', label: '当てる請求', type: 'text' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
  ],
  norms: [
    // 値（単位つき）
    { key: 'week_hours', label: '週の閾値（月〜金）', value: { amount: '40', unit: 'hour' }, version: 1 },
    { key: 'ot_rate', label: '残業の率', value: { amount: '125', unit: 'percent' }, version: 1 },
    { key: 'sat_rate', label: '土曜の率', value: { amount: '150', unit: 'percent' }, version: 1 },
    { key: 'vat_rate', label: 'VAT', value: { amount: '21', unit: 'percent' }, version: 1 },
    { key: 'g_rate', label: 'G 口座の分（税抜きの額に対して）', value: { amount: '30', unit: 'percent' }, version: 1 },
    { key: 'reserve_rate', label: '休暇手当の積み立て（総額に対して）', value: { amount: '8', unit: 'percent' }, version: 1 },
    { key: 'due_days', label: '請求の期日（送付から）', value: { amount: '14', unit: 'day' }, version: 1 },
    { key: 'hours_unit', label: '稼働の単位', value: { amount: '0.5', unit: 'hour' }, version: 1 },
    { key: 'inv_prefix', label: '請求の番号の頭', value: 'F26-', version: 1 },
    { key: 'inv_start', label: '請求の連番の始まり', value: { amount: '101' }, version: 1 },
    { key: 'cn_prefix', label: 'クレジットノートの番号の頭', value: 'C26-', version: 1 },
    { key: 'cn_start', label: 'クレジットノートの連番の始まり', value: { amount: '1' }, version: 1 },
    ...rateNorms,

    // 稼働：Placement・派遣スタッフ・派遣先を引き、週と曜日、その日の二つの時給を埋める
    { key: 'hours_pl', on: 'hours', derive: 'pl', version: 1, expr: 'placement.filter(p, p.emp_no == staff.filter(s, has(s.badge) && s.badge == badge)[0].emp_no)[0].pl' },
    { key: 'hours_emp', on: 'hours', derive: 'emp', version: 1, expr: 'placement.filter(p, p.pl == pl)[0].emp_no' },
    { key: 'hours_client', on: 'hours', derive: 'client', version: 1, expr: 'placement.filter(p, p.pl == pl)[0].client' },
    { key: 'hours_dow', on: 'hours', derive: 'dow', version: 1, expr: 'date.getDayOfWeek()' },
    { key: 'hours_monday', on: 'hours', derive: 'monday', version: 1, expr: MON('date') },
    { key: 'hours_week', on: 'hours', derive: 'week', version: 1, expr: WEEK_OF('monday') },
    { key: 'hours_signer', on: 'hours', derive: 'signer', version: 1, expr: 'has(sheet) ? sheet.signer : "-"' },
    { key: 'hours_bill_rate', on: 'hours', derive: 'bill_rate', version: 1, expr: RATE('bill') },
    { key: 'hours_pay_rate', on: 'hours', derive: 'pay_rate', version: 1, expr: RATE('pay') },
    { key: 'hours_range', label: '稼働は 0 より大きく 24 時間以下、0.5 時間の単位', on: 'hours', refuse: true, version: 1,
      expr: 'hours > 0 && hours <= 24 && int(hours / hours_unit.amount) * hours_unit.amount == hours' },
    { key: 'hours_placement', label: '稼働は、その日に始まっている Placement に', on: 'hours', refuse: true, version: 1, expr: 'placement.exists(p, p.pl == pl && p.start <= date)' },
    { key: 'hours_weekday', label: '確認待ち：日曜の稼働（届いたら確認する）', on: 'hours', version: 1, expr: 'dow != 0' },

    // 請求とクレジットノート：番号、額、VAT、G 口座の分
    // 番号は下書きした順に Clay が付ける（数え方は inv_prefix・inv_start）。規範は形と重なりを確かめる。番号を式で数えると、
    // 射影が後の記録まで数えて付け直してしまう（build.md「起票しなかったが次に効くもの」）
    { key: 'inv_number', label: '番号は種類の頭 + 4 桁、重ならない', on: 'inv', refuse: true, version: 1,
      expr: '(kind == "Invoice" ? inv_no.startsWith(inv_prefix) : inv_no.startsWith(cn_prefix)) && size(inv_no) == 8 && !inv.exists(i, i.inv_no == inv_no)' },
    { key: 'inv_excl', on: 'inv', derive: 'excl', version: 1, expr: `sum(${INV_LINES}.map(l, l.amount))` },
    { key: 'inv_vat', on: 'inv', derive: 'vat', version: 1, expr: 'round(excl * vat_rate.amount / 100, 2)' },
    { key: 'inv_total', on: 'inv', derive: 'total', version: 1, expr: 'excl + vat' },
    { key: 'inv_g', on: 'inv', derive: 'g_part', version: 1, expr: 'kind == "Invoice" ? round(excl * g_rate.amount / 100, 2) : excl * 0' },
    { key: 'inv_regular', on: 'inv', derive: 'regular_part', version: 1, expr: 'total - g_part' },
    { key: 'inv_week_over', label: '請求はその週が終わってから', on: 'inv', refuse: true, version: 1, expr: 'drafted_on > addDays(monday, 6)' },
    { key: 'inv_one', label: '請求は派遣先・週ごとに 1 通', on: 'inv', refuse: true, version: 1,
      expr: 'kind == "Credit" ? inv.exists(i, i.kind == "Invoice" && i.client == client && i.monday == monday) : !inv.exists(i, i.kind == "Invoice" && i.client == client && i.monday == monday)' },
    { key: 'inv_week', label: '週と週の始まりが合う', on: 'inv', refuse: true, version: 1, expr: `${WEEK_OF('monday')} == week && monday.getDayOfWeek() == 1` },
    { key: 'inv_hours_confirmed', label: '確認待ち：その派遣先のその週に、確定していない稼働がある', on: 'inv', version: 1,
      expr: 'size(confirmed(hours).filter(x, x.client == client && x.monday == monday)) == size(hours.filter(x, x.client == client && x.monday == monday))' },

    // 送付：期日
    { key: 'send_due', on: 'send', derive: 'due_on', version: 1, expr: `${I('kind')} == "Invoice" ? addDays(sent_on, int(due_days.amount)) : ""` },
    { key: 'send_inv', label: '送付するのは下書きのある請求（一度だけ）', on: 'send', refuse: true, version: 1, expr: 'inv.exists(i, i.inv_no == inv_no) && !send.exists(s, s.inv_no == inv_no)' },
    { key: 'send_approved', label: '確認待ち：すべての段階の承認を終えていない請求の送付', on: 'send', version: 1, expr: 'confirmed(inv).exists(i, i.inv_no == inv_no)' },

    // 給与の週の行：締めた週には足せない。訂正の行は、締めた元の週を指す
    { key: 'pay_gross', on: 'pay', derive: 'gross', version: 1, expr: `sum(${PAY_LINES}.map(l, l.amount))` },
    { key: 'pay_reserve', on: 'pay', derive: 'reserve', version: 1, expr: 'round(gross * reserve_rate.amount / 100, 2)' },
    { key: 'pay_open', label: '締めた週には行を足せない', on: 'pay', refuse: true, version: 1, expr: '!pay_close.exists(c, c.monday == monday && c.closed_on < drafted_on)' },
    { key: 'pay_ref', label: '通常の行はその週、訂正の行は締めた前の週を指す', on: 'pay', refuse: true, version: 1,
      expr: 'kind == "Regular" ? ref_monday == monday && ref_week == week : ref_monday < monday && pay_close.exists(c, c.monday == ref_monday && c.closed_on < drafted_on)' },
    { key: 'pay_unique', label: '給与の週の行は派遣スタッフ・週・種類・元の週ごとに 1 つ', on: 'pay', refuse: true, version: 1,
      expr: '!pay.exists(x, x.emp == emp && x.monday == monday && x.kind == kind && x.ref_monday == ref_monday)' },
    { key: 'pay_hours_confirmed', label: '確認待ち：確定していない稼働から作った給与の行', on: 'pay', version: 1,
      expr: 'size(confirmed(hours).filter(x, x.emp == emp && x.monday == ref_monday)) == size(hours.filter(x, x.emp == emp && x.monday == ref_monday))' },
    { key: 'close_once', label: '給与の週は一度だけ締める', on: 'pay_close', refuse: true, version: 1, expr: `!pay_close.exists(c, c.monday == monday) && ${WEEK_OF('monday')} == week` },

    // 期首の積み立て、入金、当てはめ
    { key: 'opening_reason', label: '期首の積み立ては理由つき', on: 'opening', refuse: true, version: 1, expr: 'size(reason) > 0' },
    { key: 'receipt_match', on: 'receipt', derive: 'matched', version: 1,
      expr: `inv.exists(i, reference.contains(i.inv_no)) && sum(inv.filter(i, reference.contains(i.inv_no)).map(i, ${LEFT('i')})) == amount` },
    { key: 'receipt_candidate', on: 'receipt', derive: 'candidate', version: 1,
      expr: `matched ? "-" : [inv.filter(i, customer.exists(k, k.bank_name == counterparty && k.short == i.client) && send.exists(s, s.inv_no == i.inv_no) && ${LEFT('i')} == amount)].map(m, size(m) == 0 ? "-" : m[0].inv_no)[0]` },
    { key: 'receipt_matched', label: '確認待ち：参照欄の番号の残りが額に合わない入金（Payroll が理由つきで当てる）', on: 'receipt', version: 1,
      expr: 'matched || confirmed(apply).exists(a, a.txn == txn)' },
    { key: 'apply_reason', label: '当てはめは理由つき', on: 'apply', refuse: true, version: 1, expr: 'size(reason) > 0' },
    { key: 'apply_target', label: '番号の合わない入金を、送付した請求に当てる', on: 'apply', refuse: true, version: 1,
      expr: 'receipt.exists(r, r.txn == txn && !r.matched) && send.exists(s, s.inv_no == inv_no)' },
  ],
  intakes: [
    { key: 'koelvers_csv', label: 'Koelvers の稼働（入退場の端末の CSV）', type: 'hours',
      columns: { badge: 'Badge', date: 'Date', hours: 'Hours' }, row_key: ['badge', 'date'], on_change: 'restate', occurred: 'date' },
    { key: 'hazelaar_pdf', label: 'Hazelaar の週の稼働の用紙（署名つきの PDF）', reads: 'file', type: 'timesheet',
      columns: { pl: 'Placement', monday: 'Week commencing (Monday)', signer: 'Signed by', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' }, occurred: 'monday' },
    { key: 'bank_csv', label: '銀行の明細', type: 'receipt',
      columns: { txn: 'Transaction ID', account: 'Account', date: 'Date', amount: 'Amount', counterparty: 'Counterparty', reference: 'Reference' }, row_key: ['txn'], occurred: 'date', currency: 'EUR' },
  ],
  approvals: [
    { key: 'customer_confirm', label: '派遣先', type: 'customer', steps: [{ label: 'Director', role: 'owner' }] },
    { key: 'staff_confirm', label: '派遣スタッフ', type: 'staff', steps: [{ label: 'Planner', role: 'member' }] },
    { key: 'placement_confirm', label: 'Placement', type: 'placement', steps: [{ label: 'Finance Manager', role: 'owner' }] },
    { key: 'timesheet_confirm', label: '週の稼働の用紙', type: 'timesheet', steps: [{ label: 'Planner', role: 'member' }] },
    { key: 'hours_confirm', label: '稼働と訂正の確定', type: 'hours', steps: [{ label: 'Planner', role: 'member' }] },
    { key: 'inv_approval', label: '請求とクレジットノートの承認', type: 'inv', steps: [
      { label: 'Finance Manager', role: 'owner' },
      { label: 'Director（クレジットノート）', role: 'owner', when: 'kind == "Credit"' },
    ] },
    { key: 'send_confirm', label: '送付', type: 'send', steps: [{ label: 'Finance Manager', role: 'owner' }] },
    { key: 'pay_confirm', label: '給与の週の行', type: 'pay', steps: [{ label: 'Payroll', role: 'member' }] },
    { key: 'close_confirm', label: '給与の週の締め', type: 'pay_close', steps: [{ label: 'Payroll', role: 'member' }] },
    { key: 'opening_confirm', label: '期首の積み立て', type: 'opening', steps: [{ label: 'Payroll', role: 'member' }] },
    { key: 'receipt_confirm', label: '銀行の明細の行', type: 'receipt', steps: [{ label: '明細の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'apply_confirm', label: '番号の合わない入金の当てはめ', type: 'apply', steps: [{ label: 'Payroll', role: 'member' }] },
  ],
  norm_approvals: [],
  matches: [],
  allocations: [
    { key: 'inv_lines', label: '請求の行（稼働の日・区分ごと、前に請求した行との差）', from: 'inv', amount: 'excl', to: 'inv_line', into: 'amount', ref: 'inv', lines: INV_LINES },
    { key: 'pay_lines', label: '支払いの行（稼働の日・区分ごと、前に出した行との差）', from: 'pay', amount: 'gross', to: 'pay_line', into: 'amount', ref: 'pay', lines: PAY_LINES },
  ],
  views: [
    { key: 'invoices', label: '請求の一覧', type: 'send',
      where: 'sent_on <= as_of',
      columns: {
        Invoice_No: 'inv_no',
        Client: I('client'),
        Week: I('week'),
        Sent: 'sent_on',
        Due_Date: 'has(due_on) ? due_on : ""',
        Excl_VAT: P('excl'),
        VAT: P('vat'),
        Total: P('total'),
        G_Part: P('g'),
        Regular_Part: P('regular'),
        Paid: PAID_DOC,
        Open: `${P('total')} - ${PAID_DOC}`,
        Status: `[${P('total')} - ${PAID_DOC}].map(o, o.amount == 0 ? "Settled" : has(due_on) && as_of > due_on ? "Overdue" : "Open")[0]`,
      },
      order: [{ column: 'Sent' }, { column: 'Invoice_No' }],
      export: { places: 2, columns: [
        { column: 'Invoice_No', name: 'Invoice No' }, { column: 'Client' }, { column: 'Week' }, { column: 'Sent' }, { column: 'Due_Date', name: 'Due Date' },
        { column: 'Excl_VAT', name: 'Excl VAT' }, { column: 'VAT' }, { column: 'Total' }, { column: 'G_Part', name: 'G Part' }, { column: 'Regular_Part', name: 'Regular Part' },
        { column: 'Paid' }, { column: 'Open' }, { column: 'Status' },
      ] } },
    { key: 'payroll', label: '給与の週（給与のソフトに渡す CSV）', type: 'pay',
      where: `monday == ${MON('as_of')}`,
      columns: {
        Week: 'week',
        Employee_No: 'emp',
        Name: 'staff.filter(s, s.emp_no == emp)[0].name',
        Type: 'kind',
        Ref_Week: 'kind == "Correction" ? ref_week : ""',
        Normal_Hours: HOURS_TEXT('sum(pay_line.filter(l, l.pay_no == pay_no && l.category == "Normal").map(l, l.hours))'),
        Overtime_Hours: HOURS_TEXT('sum(pay_line.filter(l, l.pay_no == pay_no && l.category == "Overtime").map(l, l.hours))'),
        Saturday_Hours: HOURS_TEXT('sum(pay_line.filter(l, l.pay_no == pay_no && l.category == "Saturday").map(l, l.hours))'),
        Gross: GROSS('pay_no'),
        Holiday_Reserve: `round(${GROSS('pay_no')} * reserve_rate.amount / 100, 2)`,
        Type_Order: 'kind == "Regular" ? 0 : 1',
      },
      order: [{ column: 'Employee_No' }, { column: 'Type_Order' }, { column: 'Ref_Week' }],
      export: { places: 2, columns: [
        { column: 'Week' }, { column: 'Employee_No', name: 'Employee No' }, { column: 'Name' }, { column: 'Type' }, { column: 'Ref_Week', name: 'Ref Week' },
        { column: 'Normal_Hours', name: 'Normal Hours' }, { column: 'Overtime_Hours', name: 'Overtime Hours' }, { column: 'Saturday_Hours', name: 'Saturday Hours' },
        { column: 'Gross' }, { column: 'Holiday_Reserve', name: 'Holiday Reserve' },
      ] } },
    { key: 'margin', label: '粗利の一覧（稼働した週で数え、後の訂正も元の週に入れる）', type: 'placement',
      columns: {
        Week: `${WEEK_OF(MON('as_of'))}`,
        Placement: 'pl',
        Client: 'client',
        Hours: `[${MON('as_of')}].map(m, ${HOURS_TEXT('sum(hours.filter(x, x.pl == pl && x.monday == m).map(x, x.hours))')})[0]`,
        Billed: `[${MON('as_of')}].map(m, sum(inv_line.filter(l, l.pl == pl && l.date >= m && l.date <= addDays(m, 6)).map(l, l.amount)))[0]`,
        Gross_Pay: `[${MON('as_of')}].map(m, sum(pay_line.filter(l, l.pl == pl && l.date >= m && l.date <= addDays(m, 6)).map(l, l.amount)))[0]`,
        Holiday_Reserve: `[${MON('as_of')}].map(m, round(sum(pay_line.filter(l, l.pl == pl && l.date >= m && l.date <= addDays(m, 6)).map(l, l.amount)) * reserve_rate.amount / 100, 2))[0]`,
        Margin: `[${MON('as_of')}].map(m, [sum(pay_line.filter(l, l.pl == pl && l.date >= m && l.date <= addDays(m, 6)).map(l, l.amount))].map(g, sum(inv_line.filter(l, l.pl == pl && l.date >= m && l.date <= addDays(m, 6)).map(l, l.amount)) - g - round(g * reserve_rate.amount / 100, 2))[0])[0]`,
      },
      order: [{ column: 'Placement' }],
      export: { places: 2, columns: [
        { column: 'Week' }, { column: 'Placement' }, { column: 'Client' }, { column: 'Hours' }, { column: 'Billed' },
        { column: 'Gross_Pay', name: 'Gross Pay' }, { column: 'Holiday_Reserve', name: 'Holiday Reserve' }, { column: 'Margin' },
      ] } },
    { key: 'reserve', label: '休暇手当の積み立て（締めた週の分だけ）', type: 'staff',
      columns: {
        Employee_No: 'emp_no',
        Name: 'name',
        Opening: 'sum(opening.filter(o, o.emp_no == emp_no).map(o, o.amount))',
        Reserved: RESERVED,
        Balance: `sum(opening.filter(o, o.emp_no == emp_no).map(o, o.amount)) + ${RESERVED}`,
      },
      order: [{ column: 'Employee_No' }],
      export: { places: 2, columns: [
        { column: 'Employee_No', name: 'Employee No' }, { column: 'Name' }, { column: 'Opening' }, { column: 'Reserved' }, { column: 'Balance' },
      ] } },
    { key: 'lines', label: '稼働の日ごとの請求の行と支払いの行', type: 'inv_line',
      columns: {
        Inv_No: 'inv_no', Placement: 'pl', Date: 'date', Category: 'category', Pct: 'pct', Bill_Rate: 'rate', Hours: 'hours', Billed: 'amount',
        Pay_Lines: 'pay_line.filter(p, p.pl == pl && p.date == date && p.category == category).map(p, p.pay_no + " " + string(p.hours) + "h " + string(p.rate.amount) + " " + string(p.amount.amount))',
      },
      order: [{ column: 'Date' }, { column: 'Placement' }, { column: 'Inv_No' }] },
  ],
  closings: [
    { key: 'pay_week', label: '給与の週の締め（Payroll）', types: ['pay'], role: 'member' },
  ],
  subjects: [
    { key: 'invoice', label: '請求（番号でつながる記録）', type: 'inv', by: ['inv_no'], related: [
      { type: 'send', on: { inv_no: 'inv_no' } },
      { type: 'apply', on: { inv_no: 'inv_no' } },
      { type: 'receipt', of: 'apply', on: { txn: 'txn' } },
    ] },
    { key: 'sheet', label: '週の稼働の用紙（その用紙から出した 1 日の稼働）', type: 'timesheet', by: ['pl', 'monday'], related: [
      { type: 'hours', on: { sheet: '$id' } },
    ] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
const long = []
for (const n of def.norms) if (n.expr && n.expr.length > 1500) long.push([n.key, n.expr.length])
for (const v of def.views) { for (const [k, e] of Object.entries(v.columns)) if (e.length > 1500) long.push([`${v.key}.${k}`, e.length]); if (v.where?.length > 1500) long.push([`${v.key}.where`, v.where.length]) }
for (const a of def.allocations) long.push([a.key, a.lines.length])
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', 'lengths:', JSON.stringify(long))
