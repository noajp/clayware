#!/usr/bin/env node
// S012 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（数えた額、過不足、入金する額）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S012/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const MXN = (amount) => ({ amount: String(amount), currency: 'MXN' })

// 店・レジごとの Fondo（版つき）。scenario「店と Fondo」
const FONDOS = [
  { store: 'GDL-01', register: 'CAJA-1', versions: [['1500.00', '2026-12-01'], ['2000.00', '2026-12-15']] },
  { store: 'GDL-01', register: 'CAJA-2', versions: [['1500.00', '2026-12-01'], ['2000.00', '2026-12-15']] },
  { store: 'GDL-04', register: 'CAJA-1', versions: [['1000.00', '2026-12-01']] },
  { store: 'GDL-04', register: 'CAJA-2', versions: [['1000.00', '2026-12-01']] },
  { store: 'ZAP-02', register: 'CAJA-1', versions: [['1000.00', '2026-12-01']] },
]
const fondoKey = (f) => `fondo_${f.store.replace('-', '').toLowerCase()}_${f.register.replace('-', '').toLowerCase()}`
const dayBefore = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10)
const fondoNorms = []
for (const f of FONDOS) f.versions.forEach(([amount, from], i) => {
  const next = f.versions[i + 1]
  fondoNorms.push({ key: fondoKey(f), label: `${f.store} ${f.register} の Fondo`, value: MXN(amount), valid_from: from, ...(next ? { valid_to: dayBefore(next[1]) } : {}), version: i + 1 })
})
// その日の Fondo：Corte Z の行の日に有効な版（規範の版は記録の日で選ばれる）
const FONDO = FONDOS.slice(0, -1).map((f) => `store == "${f.store}" && register == "${f.register}" ? ${fondoKey(f)} : `).join('') + fondoKey(FONDOS.at(-1))

// Corte Z の行 c の、数えた額（金種の和が合計と等しい Arqueo の合計。確定は人の操作で流せないので、主張を読む。build.md「人の操作の扱い」）
const SAME = (a, c) => `${a}.store == ${c}store && ${a}.register == ${c}register && ${a}.turno == ${c}turno && ${a}.date == ${c}date`
const CNT = (c) => `sum(arqueo.filter(a, ${SAME('a', c)} && a.denom_sum == a.total).map(a, a.total))`
const HAS_CNT = (c) => `arqueo.exists(a, ${SAME('a', c)} && a.denom_sum == a.total)`
const DIFF = (c) => `(${CNT(c)} - ${c}expected)`
// 店の日の入金する額：その店のその日の（数えた額 − Fondo ＋ Retiros）の和
const DUE = (s, d) => `sum(corte.filter(c, c.store == ${s} && c.date == ${d}).map(c, ${CNT('c.')} - c.fondo + c.retiros))`
const YMD = (d) => `string(${d}.getFullYear()) + (${d}.getMonth() < 10 ? "0" : "") + string(${d}.getMonth()) + (${d}.getDayOfMonth() < 10 ? "0" : "") + string(${d}.getDayOfMonth())`
const REF = (s, d) => `${s} + "-" + ${YMD(d)}`
// 締めの期限：店の日の翌日の 11:00（会社の側の値 close_days・close_time）
const DEADLINE = (d) => `string(addDays(${d}, int(close_days.amount))) + " " + close_time`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Farmacias Los Arcos de Occidente の Cajero・Gerente・地区の Supervisor・Tesorería が、店ごと・レジごとの毎日の現金を、POS の締め（Corte Z）と数えた額（Arqueo）から締め、許容幅を超えた過不足に理由と承認を通し、入金票と銀行の入金を照合し、釣り銭の間違いの Faltante を担当の負担として Recursos Humanos に渡すために使う',
  sections: {
    things: ['店（店の番号・Gerente・地区の Supervisor・レジ）', '社員（社員番号・名前）'],
    commitments: ['入金する額（店の日ごと）'],
    facts: ['Corte Z の行（店・レジ・Turno・日付）', 'Arqueo（数えた額と金種ごとの枚数、写真）', '過不足の理由の申告', '入金票', '店の日の締め', '銀行の入金', '合わない入金の当てはめ（Tesorería）'],
    matches: ['銀行の入金 → 店の日（参照と額が合えば Clay、ほかは Tesorería が理由つきで）'],
    norms: ['あるはずの現金＝Fondo＋現金の売上−現金の返金−Retiros', '過不足＝数えた額−あるはずの現金', '許容幅 20.00 MXN、段階 2 は 500.00 MXN を超えたとき', '金種の和が合計と等しくない Arqueo は確定できない', '入金する額＝数えた額−Fondo＋Retiros の和'],
    time: ['日付と時刻は America/Mexico_City', '店の日の締めの期限は翌日の 11:00', 'Fondo は店・レジごとに有効になる日つきの版'],
    intake: ['Corte Z の CSV（店ごとに 1 日 1 つ）', 'Arqueo の用紙の写真（Clay が読む）', '銀行の明細の CSV'],
    approvals: ['数えた額の確定：そのレジの担当', '理由の承認：段階 1 は Gerente（担当が Gerente なら地区の Supervisor）、500.00 を超えたら段階 2 に地区の Supervisor。担当は承認できない', '店の日の締め：Gerente', '合わない入金の当てはめ：Tesorería（理由つき）', '取り込み・計算・許容幅の中の受け入れ・参照と額が合う入金の当てはめ・候補の主張・期限の知らせ：Clay が規程で'],
  },
  types: [
    { key: 'tienda', label: '店', kind: 'place', fields: [
      { key: 'code', label: '店の番号', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'gerente', label: 'Gerente（社員番号）', type: 'text' },
      { key: 'supervisor', label: '地区の Supervisor（社員番号）', type: 'text' },
      { key: 'registers', label: 'レジ', type: 'text' },
    ] },
    { key: 'empleado', label: '社員', kind: 'party', fields: [
      { key: 'emp_no', label: '社員番号', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'role', label: '役割', type: 'text' },
    ] },
    { key: 'corte', label: 'Corte Z の行', kind: 'fact', fields: [
      { key: 'store', label: 'Sucursal', type: 'text' },
      { key: 'register', label: 'Caja', type: 'text' },
      { key: 'turno', label: 'Turno', type: 'text' },
      { key: 'date', label: 'Fecha', type: 'date' },
      { key: 'cajero', label: 'Cajero', type: 'text' },
      { key: 'efectivo', label: 'Efectivo', type: 'money', currency: 'MXN' },
      { key: 'tarjeta', label: 'Tarjeta（現金の計算に使わない）', type: 'money', currency: 'MXN' },
      { key: 'devol', label: 'Devoluciones Efectivo', type: 'money', currency: 'MXN' },
      { key: 'retiros', label: 'Retiros', type: 'money', currency: 'MXN' },
      { key: 'fondo', label: 'その日の Fondo', type: 'money', currency: 'MXN' },
      { key: 'expected', label: 'あるはずの現金', type: 'money', currency: 'MXN' },
    ] },
    { key: 'arqueo', label: 'Arqueo（数えた額）', kind: 'fact', fields: [
      { key: 'store', label: 'Sucursal', type: 'text' },
      { key: 'register', label: 'Caja', type: 'text' },
      { key: 'turno', label: 'Turno', type: 'text' },
      { key: 'date', label: 'Fecha', type: 'date' },
      { key: 'cajero', label: 'Cajero', type: 'text' },
      { key: 'b500', label: '500 の紙幣', type: 'number' },
      { key: 'b200', label: '200 の紙幣', type: 'number' },
      { key: 'b100', label: '100 の紙幣', type: 'number' },
      { key: 'b50', label: '50 の紙幣', type: 'number' },
      { key: 'b20', label: '20 の紙幣', type: 'number' },
      { key: 'coins', label: '硬貨の合計', type: 'money', currency: 'MXN' },
      { key: 'total', label: '担当が書いた合計', type: 'money', currency: 'MXN' },
      { key: 'denom_sum', label: '金種の和', type: 'money', currency: 'MXN' },
      { key: 'denom_gap', label: '合計と金種の和の差', type: 'money', currency: 'MXN' },
    ] },
    { key: 'reason', label: '過不足の理由の申告', kind: 'fact', fields: [
      { key: 'store', label: '店', type: 'text' },
      { key: 'register', label: 'レジ', type: 'text' },
      { key: 'turno', label: 'Turno', type: 'text' },
      { key: 'date', label: '日付', type: 'date' },
      { key: 'reason', label: '理由', type: 'choice', options: ['Error de cambio', 'Billete falso', 'Venta no registrada', 'Devolución sin registrar', 'Otro'] },
      { key: 'explanation', label: '説明', type: 'text' },
      { key: 'declared_at', label: '申告した時刻', type: 'datetime' },
      { key: 'cajero', label: 'そのレジの担当', type: 'text' },
      { key: 'diff', label: '過不足', type: 'money', currency: 'MXN' },
      { key: 'stage2', label: '段階 2 が要る', type: 'boolean' },
      { key: 'cajero_is_gerente', label: '担当がその店の Gerente', type: 'boolean' },
    ] },
    { key: 'slip', label: '入金票', kind: 'fact', fields: [
      { key: 'store', label: '店', type: 'text' },
      { key: 'date', label: '店の日', type: 'date' },
      { key: 'amount', label: '入金票の額', type: 'money', currency: 'MXN' },
      { key: 'recorded_at', label: '記録した時刻', type: 'datetime' },
      { key: 'ref', label: '参照', type: 'text' },
      { key: 'due', label: '入金する額', type: 'money', currency: 'MXN' },
      { key: 'gap', label: '入金する額との差', type: 'money', currency: 'MXN' },
    ] },
    { key: 'close', label: '店の日の締め', kind: 'fact', fields: [
      { key: 'store', label: '店', type: 'text' },
      { key: 'date', label: '店の日', type: 'date' },
      { key: 'closed_at', label: '締めた時刻', type: 'datetime' },
      { key: 'slip_gap', label: '入金票の額と入金する額の差', type: 'money', currency: 'MXN' },
    ] },
    { key: 'bank', label: '銀行の入金', kind: 'fact', fields: [
      { key: 'mov', label: 'Movimiento', type: 'text' },
      { key: 'fecha', label: 'Fecha', type: 'date' },
      { key: 'importe', label: 'Importe', type: 'money', currency: 'MXN' },
      { key: 'referencia', label: 'Referencia', type: 'text' },
      { key: 'concepto', label: 'Concepto', type: 'text' },
      { key: 'matched', label: '参照と額で当たった', type: 'boolean' },
      { key: 'candidate', label: '候補（当たらないとき）', type: 'text' },
    ] },
    { key: 'aviso', label: '締めの期限の知らせ（地区の Supervisor へ）', kind: 'fact', fields: [
      { key: 'store', label: '店', type: 'text' },
      { key: 'date', label: '店の日', type: 'date' },
      { key: 'deadline', label: '期限', type: 'datetime' },
      { key: 'to', label: '知らせる人（社員番号）', type: 'text' },
    ] },
    { key: 'apply', label: '合わない入金の当てはめ（Tesorería）', kind: 'fact', fields: [
      { key: 'mov', label: 'Movimiento', type: 'text' },
      { key: 'store', label: '店', type: 'text' },
      { key: 'date', label: '店の日', type: 'date' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
  ],
  norms: [
    // 値
    { key: 'tolerance', label: '許容幅（過不足の絶対値）', value: MXN('20.00'), version: 1 },
    { key: 'stage2_threshold', label: '段階 2（地区の Supervisor）が要る過不足の絶対値（これを超えたら）', value: MXN('500.00'), version: 1 },
    { key: 'close_days', label: '締めの期限（店の日から）', value: { amount: '1', unit: 'day' }, version: 1 },
    { key: 'close_time', label: '締めの期限の時刻（America/Mexico_City）', value: '11:00', version: 1 },
    { key: 'cent', label: '過不足の単位', value: MXN('0.01'), version: 1 },
    { key: 'd500', label: '金種 500', value: MXN('500'), version: 1 },
    { key: 'd200', label: '金種 200', value: MXN('200'), version: 1 },
    { key: 'd100', label: '金種 100', value: MXN('100'), version: 1 },
    { key: 'd50', label: '金種 50', value: MXN('50'), version: 1 },
    { key: 'd20', label: '金種 20', value: MXN('20'), version: 1 },
    ...fondoNorms,

    // Corte Z：その日の Fondo とあるはずの現金。締めた店の日には行を足せない
    { key: 'corte_fondo', on: 'corte', derive: 'fondo', version: 1, expr: FONDO },
    { key: 'corte_expected', on: 'corte', derive: 'expected', version: 1, expr: 'fondo + efectivo - devol - retiros' },
    { key: 'corte_open', label: '締めた店の日の Corte Z の行は受け付けない', on: 'corte', refuse: true, version: 1,
      expr: '!close.exists(k, k.store == store && k.date == date)' },
    { key: 'corte_reason', label: '確認待ち：許容幅を超えた過不足に理由がない（店の日を締める前に、そのレジの担当が申告する）', on: 'corte', version: 1,
      expr: `!${HAS_CNT('')} || abs(${DIFF('')}.amount) <= tolerance.amount || reason.exists(r, ${SAME('r', '')})` },
    { key: 'corte_store', label: 'Corte Z の行は店のレジのもの', on: 'corte', refuse: true, version: 1,
      expr: 'tienda.exists(s, s.code == store && s.registers.contains(register))' },

    // Arqueo：金種の和。合計と等しくないものは確認待ち（確定できないことは ELE_GAP-027）
    { key: 'arqueo_sum', on: 'arqueo', derive: 'denom_sum', version: 1, expr: 'd500 * b500 + d200 * b200 + d100 * b100 + d50 * b50 + d20 * b20 + coins' },
    { key: 'arqueo_gap', on: 'arqueo', derive: 'denom_gap', version: 1, expr: 'total - denom_sum' },
    { key: 'arqueo_balanced', label: '確認待ち：金種の和が合計と等しくない（担当が数え直して送り直す）', on: 'arqueo', version: 1, expr: 'denom_sum == total' },
    { key: 'arqueo_open', label: '締めた店の日の Arqueo は受け付けない', on: 'arqueo', refuse: true, version: 1,
      expr: '!close.exists(k, k.store == store && k.date == date)' },

    // 理由：過不足、段階 2、担当が Gerente か。Otro は説明が要る。締めた日の理由は変えられない
    { key: 'reason_cajero', on: 'reason', derive: 'cajero', version: 1, expr: `corte.filter(c, ${SAME('c', '')})[0].cajero` },
    { key: 'reason_diff', on: 'reason', derive: 'diff', version: 1, expr: `[corte.filter(c, ${SAME('c', '')})[0]].map(c, ${DIFF('c.')})[0]` },
    { key: 'reason_stage2', on: 'reason', derive: 'stage2', version: 1, expr: 'abs(diff.amount) > stage2_threshold.amount' },
    { key: 'reason_gerente', on: 'reason', derive: 'cajero_is_gerente', version: 1, expr: 'tienda.filter(s, s.code == store)[0].gerente == cajero' },
    { key: 'reason_explained', label: '理由が Otro なら説明の文が要る', on: 'reason', refuse: true, version: 1,
      expr: 'reason != "Otro" || (has(explanation) && size(explanation) > 0)' },
    { key: 'reason_needed', label: '理由は許容幅を超えた過不足に申告する', on: 'reason', refuse: true, version: 1,
      expr: 'abs(diff.amount) > tolerance.amount' },
    { key: 'reason_open', label: '締めた店の日の理由は申告も変更もできない', on: 'reason', refuse: true, version: 1,
      expr: '!close.exists(k, k.store == store && k.date == date)' },

    // 入金票：参照、入金する額、差
    { key: 'slip_ref', on: 'slip', derive: 'ref', version: 1, expr: REF('store', 'date') },
    { key: 'slip_due', on: 'slip', derive: 'due', version: 1, expr: DUE('store', 'date') },
    { key: 'slip_gap', on: 'slip', derive: 'gap', version: 1, expr: 'amount - due' },
    { key: 'slip_open', label: '締めた店の日の入金票は変えられない', on: 'slip', refuse: true, version: 1,
      expr: '!close.exists(k, k.store == store && k.date == date)' },

    // 店の日の締め：すべての数えた額・許容幅を超えた過不足の理由・入金票の額が揃ってから
    { key: 'close_slip_gap', on: 'close', derive: 'slip_gap', version: 1,
      expr: `[slip.filter(s, s.store == store && s.date == date)].map(ss, size(ss) == 0 ? ${DUE('store', 'date')} * -1 : ss[0].amount - ${DUE('store', 'date')})[0]` },
    { key: 'close_counts', label: '締めるには、その店のその日の Corte Z のすべての行に数えた額が要る', on: 'close', refuse: true, version: 1,
      expr: `corte.filter(c, c.store == store && c.date == date).all(c, ${HAS_CNT('c.')})` },
    { key: 'close_reasons', label: '締めるには、許容幅を超えた過不足のすべてに理由が要る', on: 'close', refuse: true, version: 1,
      expr: `corte.filter(c, c.store == store && c.date == date && abs(${DIFF('c.')}.amount) > tolerance.amount).all(c, reason.exists(r, ${SAME('r', 'c.')}))` },
    { key: 'close_slip', label: '締めるには、入金票の額が入金する額と等しいこと', on: 'close', refuse: true, version: 1,
      expr: 'slip_gap.amount == 0 && slip.exists(s, s.store == store && s.date == date)' },
    { key: 'close_once', label: '店の日は一度だけ締める（Corte Z の届いた日だけ）', on: 'close', refuse: true, version: 1,
      expr: '!close.exists(k, k.store == store && k.date == date) && corte.exists(c, c.store == store && c.date == date)' },
    { key: 'close_approved', label: '確認待ち：許容幅を超えた過不足の理由が、すべての段階の承認を通っていない', on: 'close', version: 1,
      expr: `corte.filter(c, c.store == store && c.date == date && abs(${DIFF('c.')}.amount) > tolerance.amount).all(c, confirmed(reason).exists(r, ${SAME('r', 'c.')}))` },

    // 銀行の入金：参照と額が合えば当たる。合わなければ候補（参照か額が合う店の日）
    { key: 'bank_matched', on: 'bank', derive: 'matched', version: 1,
      expr: `slip.exists(s, s.ref == referencia) && [slip.filter(s, s.ref == referencia)[0]].map(s, ${DUE('s.store', 's.date')} == importe)[0]` },
    { key: 'bank_candidate', on: 'bank', derive: 'candidate', version: 1,
      expr: `matched ? "-" : [slip.filter(s, s.ref == referencia || ${DUE('s.store', 's.date')} == importe)].map(m, size(m) == 0 ? "-" : m[0].ref + " (diferencia " + string((importe - ${DUE('m[0].store', 'm[0].date')}).amount) + ")")[0]` },
    { key: 'bank_settled', label: '確認待ち：参照か額が合わない入金（Tesorería が理由つきで当てる）', on: 'bank', version: 1,
      expr: 'matched || confirmed(apply).exists(a, a.mov == mov)' },
    { key: 'aviso_due', label: '知らせは、期限を過ぎて締めていない店の日にだけ', on: 'aviso', refuse: true, version: 1,
      expr: `deadline == ${DEADLINE('date')} && corte.exists(c, c.store == store && c.date == date) && !close.exists(k, k.store == store && k.date == date)` },
    { key: 'aviso_to', on: 'aviso', derive: 'to', version: 1, expr: 'tienda.filter(s, s.code == store)[0].supervisor' },
    { key: 'apply_reason', label: '当てはめは理由つき', on: 'apply', refuse: true, version: 1, expr: 'size(reason) > 0' },
    { key: 'apply_target', label: '当たっていない入金を、入金票のある店の日に当てる', on: 'apply', refuse: true, version: 1,
      expr: 'bank.exists(b, b.mov == mov && !b.matched) && slip.exists(s, s.store == store && s.date == date)' },
  ],
  intakes: [
    { key: 'corte_csv', label: 'Corte Z（POS の締めの CSV、店ごとに 1 日 1 つ）', type: 'corte',
      columns: { store: 'Sucursal', register: 'Caja', turno: 'Turno', date: 'Fecha', cajero: 'Cajero', efectivo: 'Efectivo', tarjeta: 'Tarjeta', devol: 'Devoluciones Efectivo', retiros: 'Retiros' },
      row_key: ['store', 'register', 'turno', 'date'], occurred: 'date', currency: 'MXN' },
    { key: 'arqueo_foto', label: 'Arqueo（担当が送る用紙の写真。Clay が読む）', reads: 'file', type: 'arqueo',
      columns: { store: 'Sucursal', register: 'Caja', turno: 'Turno', date: 'Fecha', cajero: 'Cajero', b500: 'Billetes de 500', b200: 'Billetes de 200', b100: 'Billetes de 100', b50: 'Billetes de 50', b20: 'Billetes de 20', coins: 'Monedas (importe)', total: 'Total contado' },
      occurred: 'date', currency: 'MXN' },
    { key: 'aviso_rows', label: '締めの期限の知らせ（Clay が期限に日の締めの一覧から出す。同じ店の日には一度だけ）', type: 'aviso',
      columns: { store: 'Store', date: 'Date', deadline: 'Deadline' }, row_key: ['store', 'date'], occurred: 'date' },
    { key: 'bank_csv', label: '銀行の明細', type: 'bank',
      columns: { mov: 'Movimiento', fecha: 'Fecha', importe: 'Importe', referencia: 'Referencia', concepto: 'Concepto' }, row_key: ['mov'], occurred: 'fecha', currency: 'MXN' },
  ],
  approvals: [
    { key: 'tienda_confirm', label: '店', type: 'tienda', steps: [{ label: 'Dirección', role: 'owner' }] },
    { key: 'empleado_confirm', label: '社員', type: 'empleado', steps: [{ label: 'Recursos Humanos', role: 'member' }] },
    { key: 'corte_confirm', label: 'Corte Z の行', type: 'corte', steps: [{ label: 'Corte Z の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'arqueo_confirm', label: '数えた額の確定', type: 'arqueo', steps: [{ label: 'そのレジの担当', role: 'member' }] },
    { key: 'reason_approval', label: '過不足の理由の承認', type: 'reason', steps: [
      { label: 'Gerente', role: 'member', when: '!cajero_is_gerente', not_by: ['claimant'] },
      { label: '地区の Supervisor（担当が Gerente のとき）', role: 'owner', when: 'cajero_is_gerente', not_by: ['claimant'] },
      { label: '地区の Supervisor（段階 2）', role: 'owner', when: 'stage2', not_by: ['claimant'] },
    ] },
    { key: 'slip_confirm', label: '入金票', type: 'slip', steps: [{ label: 'Gerente', role: 'member' }] },
    { key: 'close_confirm', label: '店の日の締め', type: 'close', steps: [{ label: 'Gerente', role: 'member' }] },
    { key: 'bank_confirm', label: '銀行の明細の行', type: 'bank', steps: [{ label: '明細の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'aviso_confirm', label: '締めの期限の知らせ（地区の Supervisor の Inbox に出る）', type: 'aviso', steps: [{ label: '地区の Supervisor', role: 'owner' }] },
    { key: 'apply_confirm', label: '合わない入金の当てはめ', type: 'apply', steps: [{ label: 'Tesorería', role: 'member' }] },
  ],
  norm_approvals: [],
  matches: [],
  allocations: [],
  views: [],
  closings: [],
  subjects: [
    { key: 'caja_dia', label: 'レジの日（Corte Z の行と、その Arqueo・理由・入金票・締め）', type: 'corte', by: ['store', 'register', 'date'], related: [
      { type: 'arqueo', on: { store: 'store', register: 'register', turno: 'turno', date: 'date' } },
      { type: 'reason', on: { store: 'store', register: 'register', turno: 'turno', date: 'date' } },
      { type: 'slip', on: { store: 'store', date: 'date' } },
      { type: 'close', on: { store: 'store', date: 'date' } },
    ] },
  ],
}

// 報告
const D = 'addDays(as_of, -1)'
const CS = (d) => `corte.filter(c, c.store == code && c.date == ${d})`
const SIGNED = (cmp) => `sum(${CS('d')}.map(c, [${DIFF('c.')}].map(x, x.amount ${cmp} 0 ? x : x * 0)[0]))`
const atD = (e) => `[${D}].map(d, ${e})[0]`
const R = `reason.filter(r, ${SAME('r', '')})`
const CHARGED_ROWS = 'corte.filter(c, c.cajero == emp_no && c.date.getFullYear() == as_of.getFullYear() && c.date.getMonth() == as_of.getMonth() && confirmed(reason).exists(r, ' + SAME('r', 'c.') + ' && r.reason == "Error de cambio") && ' + DIFF('c.') + '.amount < 0)'
def.views = [
  { key: 'cierre', label: '日の締めの一覧（見る日の前日の店の日。見る時刻は渡せないので、締めていない店の日は見る日には Atrasado）', type: 'tienda',
    where: `corte.exists(c, c.store == code && c.date == ${D})`,
    columns: {
      Store: 'code',
      Date: D,
      Shifts: atD(`string(size(${CS('d')}))`),
      Expected: atD(`sum(${CS('d')}.map(c, c.expected))`),
      Counted: atD(`sum(${CS('d')}.map(c, ${CNT('c.')}))`),
      Difference: atD(`sum(${CS('d')}.map(c, ${DIFF('c.')}))`),
      Over: atD(SIGNED('>')),
      Short: atD(SIGNED('<')),
      Deposit: atD(DUE('code', 'd')),
      Status: atD(`[close.filter(k, k.store == code && k.date == d)].map(ks, size(ks) > 0 ? (minutesBetween(${DEADLINE('d')}, ks[0].closed_at) > 0 ? "Cerrado tarde" : "Cerrado") : (as_of > d ? "Atrasado" : "Abierto"))[0]`),
      Closed_At: atD('[close.filter(k, k.store == code && k.date == d)].map(ks, size(ks) > 0 ? ks[0].closed_at : "")[0]'),
    },
    order: [{ column: 'Store' }],
    export: { places: 2, columns: [
      { column: 'Store' }, { column: 'Date' }, { column: 'Shifts' }, { column: 'Expected' }, { column: 'Counted' }, { column: 'Difference' },
      { column: 'Over' }, { column: 'Short' }, { column: 'Deposit' }, { column: 'Status' }, { column: 'Closed_At', name: 'Closed At' },
    ] } },
  { key: 'diferencias', label: '過不足の一覧（見る日までのすべての日。期間の始まりは渡せない）', type: 'corte',
    where: `date <= as_of && ${HAS_CNT('')} && ${DIFF('')}.amount != 0`,
    columns: {
      Date: 'date', Store: 'store', Register: 'register', Employee_No: 'cajero',
      Cashier: 'empleado.filter(e, e.emp_no == cajero)[0].name',
      Expected: 'expected', Counted: CNT(''), Difference: DIFF(''),
      Reason: `abs(${DIFF('')}.amount) <= tolerance.amount ? "Dentro de tolerancia" : [${R}].map(rs, size(rs) == 0 ? "" : rs[0].reason)[0]`,
      Approved_By: '""',
      Charged: `size(confirmed(reason).filter(r, ${SAME('r', '')} && r.reason == "Error de cambio")) > 0 && ${DIFF('')}.amount < 0 ? ${DIFF('')} * -1 : expected * 0`,
    },
    order: [{ column: 'Date' }, { column: 'Store' }, { column: 'Register' }],
    export: { places: 2, columns: [
      { column: 'Date' }, { column: 'Store' }, { column: 'Register' }, { column: 'Employee_No', name: 'Employee No' }, { column: 'Cashier' },
      { column: 'Expected' }, { column: 'Counted' }, { column: 'Difference' }, { column: 'Reason' }, { column: 'Approved_By', name: 'Approved By' }, { column: 'Charged' },
    ] } },
  { key: 'conciliacion', label: '入金の照合（締めた店の日）', type: 'close',
    columns: {
      Date: 'date', Store: 'store', Deposit: DUE('store', 'date'),
      Movement: `[bank.filter(b, b.matched && b.referencia == ${REF('store', 'date')}).map(b, b.mov) + confirmed(apply).filter(a, a.store == store && a.date == date).map(a, a.mov)].map(ms, size(ms) == 0 ? "" : ms[0])[0]`,
      Banked: `[bank.filter(b, b.matched && b.referencia == ${REF('store', 'date')}).map(b, b.importe) + confirmed(apply).filter(a, a.store == store && a.date == date).map(a, bank.filter(b, b.mov == a.mov)[0].importe)].map(xs, size(xs) == 0 ? "" : sum(xs))[0]`,
      Bank_Difference: `[bank.filter(b, b.matched && b.referencia == ${REF('store', 'date')}).map(b, b.importe) + confirmed(apply).filter(a, a.store == store && a.date == date).map(a, bank.filter(b, b.mov == a.mov)[0].importe)].map(xs, size(xs) == 0 ? "" : sum(xs) - ${DUE('store', 'date')})[0]`,
      Status: `[bank.filter(b, b.matched && b.referencia == ${REF('store', 'date')}).map(b, b.importe) + confirmed(apply).filter(a, a.store == store && a.date == date).map(a, bank.filter(b, b.mov == a.mov)[0].importe)].map(xs, size(xs) == 0 ? "Pendiente" : sum(xs) == ${DUE('store', 'date')} ? "Conciliado" : "Con diferencia")[0]`,
    },
    order: [{ column: 'Date' }, { column: 'Store' }],
    export: { places: 2, columns: [
      { column: 'Date' }, { column: 'Store' }, { column: 'Deposit' }, { column: 'Banked' }, { column: 'Bank_Difference', name: 'Bank Difference' }, { column: 'Movement' }, { column: 'Status' },
    ] } },
  { key: 'cargos', label: '担当の負担（見る日の月）', type: 'empleado',
    where: `size(${CHARGED_ROWS}) > 0`,
    columns: {
      Employee_No: 'emp_no', Name: 'name',
      Shifts: `string(size(${CHARGED_ROWS}))`,
      Charged: `sum(${CHARGED_ROWS}.map(c, ${DIFF('c.')} * -1))`,
    },
    order: [{ column: 'Employee_No' }],
    export: { places: 2, columns: [{ column: 'Employee_No', name: 'Employee No' }, { column: 'Name' }, { column: 'Shifts' }, { column: 'Charged' }] } },
]

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views')
