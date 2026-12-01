#!/usr/bin/env node
// S014 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 車両の状態（CoF・Licence disc・整備・運行停止・超過の許可）は、割り当て・差し替え・超過の許可の三つの型に
// 同じ規範の鎖（stateChain）を、その記録の車両と日で当てるので、JSON を手で書かずにここで組み立てる。
// 使い方: node vessel/simulations/S014/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ZAR = (amount) => ({ amount: String(amount), currency: 'ZAR' })
const Q = (amount, unit) => ({ amount: String(amount), unit })
const money = (key, label) => ({ key, label, type: 'money', currency: 'ZAR' })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const date = (key, label) => ({ key, label, type: 'date' })
const time = (key, label) => ({ key, label, type: 'datetime' })
const MES = (d) => `(string(${d}.getFullYear()) + "-" + (${d}.getMonth() < 10 ? "0" : "") + string(${d}.getMonth()))`
const ZERO = 'zero_zar'

// ---- 車両の状態（F：車両番号の式、D：日の式）。どれも短い式に分け、記録の項目に順に埋める
const VEH = (F) => `vehicle.filter(vv, vv.fleet == ${F})[0]`
const LATEST = (list) => `[${list}].map(ds, ds.filter(d1, !ds.exists(d2, d2 > d1))[0])[0]`
const SVC_LIST = (F, D) => `[{"d": string(${VEH(F)}.svc_date), "k": ${VEH(F)}.svc_km}] + jc_close.filter(cc, cc.fleet == ${F} && has(cc.odometer) && cc.close_date <= ${D}).map(cc, {"d": string(cc.close_date), "k": cc.odometer})`
const SVC_LAST = (F, D) => `[${SVC_LIST(F, D)}].map(ss, ss.filter(s1, !ss.exists(s2, s2.d > s1.d))[0])[0]`
function stateChain(on, F, D) {
  // 空の文は「値がない」と読まれ、次の規範が読めないので、「ない」は "-" で書く
  const n = (k, expr) => ({ key: `${on}_${k}`, on, derive: k, version: 1, expr: expr.replaceAll('""', '"-"') })
  return [
    n('s_cls', `${VEH(F)}.cls`),
    n('s_cof_last', `s_cls == "HEAVY" ? string(addDays(addMonths(${LATEST(`cof.filter(cc, cc.fleet == ${F} && cc.result == "Pass" && cc.test_date <= ${D}).map(cc, string(cc.test_date))`)}, int(cof_valid.amount)), -1)) : ""`),
    n('s_lic_exp', `[licence.filter(ll, ll.fleet == ${F} && ll.recorded_on <= ${D})].map(ls, string(ls.filter(l1, !ls.exists(l2, l2.recorded_on > l1.recorded_on))[0].expiry))[0]`),
    n('s_svc_due', `[${SVC_LAST(F, D)}].map(sv, string(addMonths(sv.d, int((s_cls == "HEAVY" ? svc_months_heavy : svc_months_light).amount))))[0]`),
    n('s_svc_km', `[${SVC_LAST(F, D)}].map(sv, sv.k + int((s_cls == "HEAVY" ? svc_km_heavy : svc_km_light).amount))[0]`),
    n('s_odo', `[confirmed(odo).filter(oo, oo.fleet == ${F} && oo.date < ${D})].map(os, size(os) == 0 ? 0 : os.filter(o1, !os.exists(o2, o2.date > o1.date))[0].km)[0]`),
    n('s_cof_state', `s_cls != "HEAVY" ? "" : s_cof_last < string(${D}) ? "Expired" : daysBetween(${D}, s_cof_last) <= int(notice_days.amount) ? "Due soon" : "OK"`),
    n('s_lic_state', `string(${D}) <= s_lic_exp ? (daysBetween(${D}, s_lic_exp) <= int(notice_days.amount) ? "Due soon" : "OK") : string(${D}) <= string(addDays(s_lic_exp, int(lic_grace.amount))) ? "Grace" : "Expired"`),
    n('s_svc_state', `s_svc_due < string(${D}) || s_odo > s_svc_km ? "Overdue" : daysBetween(${D}, s_svc_due) <= int(notice_days.amount) || s_svc_km - s_odo <= int(notice_km.amount) ? "Due soon" : "OK"`),
    n('s_defect', `[defect.filter(xx, xx.fleet == ${F} && xx.severity == "Critical" && xx.reported_at < string(addDays(${D}, 1)) && !jc_close.exists(cc, cc.close_date <= ${D} && jobcard.exists(jj, jj.jc == cc.jc && jj.defect == xx.no)))].map(xs, size(xs) == 0 ? "" : "DEFECT " + xs[0].no + " " + xs[0].item)[0]`),
    n('s_waiver', `[waiver.filter(ww, ww.fleet == ${F} && ww.from <= ${D} && ${D} <= ww.to)].map(ws, size(ws) == 0 ? "" : string(ws[0].to))[0]`),
    n('s_reasons', `[[s_cof_state == "Expired" ? "COF expired " + s_cof_last : "", s_lic_state == "Expired" ? "LICENCE expired " + s_lic_exp : "", s_defect, s_svc_state == "Overdue" && s_waiver == "" ? "SERVICE overdue" : ""].filter(p, p != "")].map(qs, size(qs) == 0 ? "" : size(qs) == 1 ? qs[0] : size(qs) == 2 ? qs[0] + "; " + qs[1] : size(qs) == 3 ? qs[0] + "; " + qs[1] + "; " + qs[2] : qs[0] + "; " + qs[1] + "; " + qs[2] + "; " + qs[3])[0]`),
    n('s_result', `s_reasons != "" ? "Blocked" : s_lic_state == "Grace" ? "Grace" : s_svc_state == "Overdue" ? "Waiver" : "OK"`),
    n('s_reason', `s_result == "Blocked" ? s_reasons : s_result == "Grace" ? "LICENCE grace until " + string(addDays(s_lic_exp, int(lic_grace.amount))) : s_result == "Waiver" ? "SERVICE overdue; waiver until " + s_waiver : ""`),
  ]
}
const STATE_FIELDS = [
  text('s_cls', '種類'), text('s_cof_last', 'CoF の有効の最後の日'), text('s_lic_exp', 'Licence disc の期限'), text('s_svc_due', '整備の期日'), number('s_svc_km', '整備の期日の距離'),
  number('s_odo', '判定に使うオドメーター'), text('s_cof_state', 'COF の状態'), text('s_lic_state', 'LICENCE の状態'), text('s_svc_state', 'SERVICE の状態'),
  text('s_defect', '運行停止（不具合）'), text('s_waiver', '超過の許可の終わりの日'), text('s_reasons', '止めた理由'), text('s_result', '配車の結果'), text('s_reason', 'Reason'),
]

// ---- 規範の値
const V = (key, label, value, from = '2026-12-01') => ({ key, label, value, valid_from: from, version: 1 })
const RULES = [
  V('svc_km_heavy', '整備の間隔 HEAVY（距離）', Q('20000', 'km')),
  V('svc_months_heavy', '整備の間隔 HEAVY（月）', Q('6', 'month')),
  V('svc_km_light', '整備の間隔 LIGHT（距離）', Q('15000', 'km')),
  V('svc_months_light', '整備の間隔 LIGHT（月）', Q('12', 'month')),
  V('cof_valid', 'CoF の有効の長さ', Q('12', 'month')),
  V('lic_grace', 'Licence disc の猶予', Q('21', 'day')),
  V('notice_days', '期限の知らせ（日数）', Q('30', 'day')),
  V('notice_km', '期限の知らせ（残りの距離）', Q('2000', 'km')),
  V('critical_items', '運行停止にする不具合の項目（Critical）', 'Brakes,Steering,Tyres,Lights'),
  V('quote_threshold', '見積りの承認の閾値（税抜き）', ZAR('15000.00')),
  V('invoice_tolerance', '請求書の許容（承認した見積りに対する割合）', Q('105', '%')),
  V('vat_rate', 'VAT', Q('15', '%')),
  V('vat_tolerance', 'VAT の差の許容', ZAR('0.01')),
  V('waiver_max', '超過の許可の上限（続けて）', Q('3', 'day')),
  V('labour_rate', '工賃の単価（社内の時間単価）', ZAR('480.00'), '2026-01-01'),
  V('zero_zar', 'ゼロ（空の和）', ZAR('0.00')),
]

const JC_FLEET = 'jobcard.filter(jj, jj.jc == jc)[0].fleet'
const CLOSED = (m) => `month_close.exists(mc, mc.month == ${m})`
const PENDING_ODO = (m) => `odo.filter(oo, ${MES('oo.date')} == ${m} && !confirmed(odo).exists(c1, c1.fleet == oo.fleet && c1.date == oo.date) && !odo_check.exists(k1, k1.fleet == oo.fleet && k1.date == oo.date))`
const PENDING_INV = (m) => `invoice.filter(iv, !iv.within && !invoice_decision.exists(dd, dd.invoice_no == iv.invoice_no) && ${MES('iv.received')} == ${m})`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Highveld Route Logistics の Fleet Controller・Workshop Foreman・Dispatcher・Operations Manager・経理が、車両の CoF・Licence disc・予防の整備の期限をテレマティクスの距離と台帳から日ごとに計算し、期限の知らせを鍵ごとに一度だけ出し、Critical の不具合で車両を止め、TMS の割り当てを車両の状態で検査し、作業票の費用（版つきの工賃・部品・外の整備の請求書）を月ごとに締めるために使う',
  sections: {
    things: ['車両（車両番号・登録番号・種類・GVM・前回の整備）', '人（番号・名前・役割）', '点検の項目（車両ごとに SERVICE・COF・LICENCE）'],
    commitments: ['TMS の割り当て（日付・ルートごと）'],
    facts: ['オドメーター（車両・日付ごと）と、Fleet Controller の確かめ', 'CoF の検査', 'Licence disc の更新', '不具合の報告', '作業票と行（工賃・部品）、閉じた記録', '見積り・承認・発注、外の整備会社の請求書と判断', '差し替え', '超過の許可', '期限の知らせ', '月の締め'],
    matches: [],
    norms: ['整備の間隔（距離か月の早い方）', 'CoF は合格の日から 12 か月後の前の日まで', 'Licence disc の猶予 21 日', '状態と期限の知らせ（30 日・2,000 km）', 'Critical の項目で運行停止、結び付いた作業票を閉じて解除', '配車の検査', '工賃の単価（版つき）', '見積りの承認の閾値、請求書の許容 105%・VAT 15%', '超過の許可は SERVICE の Overdue だけ、3 日まで、同じ期日に 1 回'],
    time: ['日付と時刻は Africa/Johannesburg', '距離で判定するときは、判定する日より前の日付の確定した値のうち一番新しいもの', '作業票の費用は閉じた日付の月', '工賃は作業の日付に有効な版'],
    intake: ['車両の台帳の CSV（Fleet Controller）と、Clay が台帳から作る点検の項目・CoF・Licence disc の行', 'テレマティクスのオドメーターの CSV', '点検のアプリの不具合の報告', 'TMS の割り当ての CSV', '外の整備会社の請求書の PDF', '期限の知らせ（Clay が点検の予定から）'],
    approvals: ['取り込み・状態・知らせ・配車の検査・照合・許容の中の請求書：Clay が規程で', '台帳・CoF・Licence disc・オドメーターの確かめ：Fleet Controller', '作業票・見積り・発注・運行停止の解除：Workshop Foreman', '割り当てと差し替え：Dispatcher', '見積りの承認・超過の許可・規範の版の承認・月の締め：Operations Manager'],
  },
  types: [
    { key: 'vehicle', label: '車両', kind: 'resource', fields: [text('fleet', '車両番号'), text('reg', '登録番号'), { key: 'cls', label: '種類', type: 'choice', options: ['HEAVY', 'LIGHT'] }, { key: 'gvm', label: 'GVM', type: 'quantity', unit: 'kg' }, date('svc_date', '前回の整備の日付'), number('svc_km', '前回の整備のオドメーター')] },
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割')] },
    { key: 'check', label: '点検の項目', kind: 'resource', fields: [text('fleet', '車両番号'), { key: 'item', label: '項目', type: 'choice', options: ['SERVICE', 'COF', 'LICENCE'] }] },
    { key: 'cof', label: 'CoF の検査', kind: 'fact', fields: [text('fleet', '車両番号'), date('test_date', '検査の日付'), { key: 'result', label: '結果', type: 'choice', options: ['Pass', 'Fail'] }, text('reason', '理由')] },
    { key: 'licence', label: 'Licence disc', kind: 'fact', fields: [text('fleet', '車両番号'), date('expiry', '期限'), date('recorded_on', '記録した日（台帳か更新）')] },
    { key: 'odo', label: 'オドメーター', kind: 'fact', fields: [date('date', '日付（その日の終わり）'), text('fleet', '車両番号'), number('km', 'オドメーター（km）'), { key: 'lower', label: '確定した一番新しい値より小さい', type: 'boolean' }] },
    { key: 'odo_check', label: 'オドメーターの確かめ（Fleet Controller）', kind: 'fact', fields: [text('fleet', '車両番号'), date('date', '値の日付'), { key: 'decision', label: '確かめ', type: 'choice', options: ['Confirm', 'Void'] }, text('reason', '理由'), time('at', '時刻')] },
    { key: 'defect', label: '不具合の報告', kind: 'fact', fields: [text('no', '番号'), time('reported_at', '報告の時刻'), text('fleet', '車両番号'), text('driver', '運転手の番号'), text('item', '項目'), text('text', '内容'), { key: 'severity', label: '重さ', type: 'choice', options: ['Critical', 'Minor'] }] },
    { key: 'jobcard', label: '作業票', kind: 'fact', fields: [text('jc', '作業票'), text('fleet', '車両番号'), text('reason', '理由'), text('defect', '元になった不具合'), time('opened_at', '開いた時刻')] },
    { key: 'jc_line', label: '作業票の行', kind: 'fact', fields: [text('jc', '作業票'), { key: 'kind', label: '行', type: 'choice', options: ['Labour', 'Part'] }, date('work_date', '作業の日付'), number('hours', '時間'), text('part', '部品'), money('amount', '部品の額（税抜き）'), money('rate', '工賃の単価'), money('cost', '費用'), text('fleet', '車両番号')] },
    { key: 'jc_close', label: '作業票を閉じる', kind: 'fact', fields: [text('jc', '作業票'), time('closed_at', '閉じた時刻'), date('close_date', '閉じた日付'), text('reason', '理由'), number('odometer', '整備の記録のオドメーター'), text('by', '閉じた人'), text('fleet', '車両番号'), text('period', '月が開いているか')] },
    { key: 'quote', label: '外の整備の見積り', kind: 'fact', fields: [text('jc', '作業票'), text('supplier', '外の整備会社'), money('amount', '見積り（税抜き）'), time('at', '時刻')] },
    { key: 'quote_ok', label: '見積りの承認（Operations Manager）', kind: 'fact', fields: [text('jc', '作業票'), text('by', '承認した人'), time('at', '時刻')] },
    { key: 'order', label: '発注', kind: 'fact', fields: [text('jc', '作業票'), time('at', '時刻'), text('check', '発注できるか')] },
    { key: 'invoice', label: '外の整備会社の請求書', kind: 'document', fields: [text('invoice_no', '請求書番号'), text('jc', '宛先の作業票'), text('work', '作業'), money('net', '税抜き'), money('vat', 'VAT'), money('total', '合計'), date('received', '届いた日'),
      money('quote_amt', '見積り'), money('limit', '許容の上限'), { key: 'vat_ok', label: 'VAT が 15%', type: 'boolean' }, { key: 'within', label: '許容の中', type: 'boolean' }, text('fleet', '車両番号')] },
    { key: 'invoice_decision', label: '請求書の判断（Operations Manager）', kind: 'fact', fields: [text('invoice_no', '請求書番号'), text('decision', '判断'), text('reason', '理由')] },
    { key: 'assign', label: 'TMS の割り当て', kind: 'commitment', fields: [date('date', '日付'), text('route', 'ルート'), text('fleet', '車両番号（TMS）'), text('driver', '運転手の番号'), text('cur', '今の車両'), ...STATE_FIELDS] },
    { key: 'swap', label: '差し替え（Dispatcher）', kind: 'fact', fields: [date('date', '日付'), text('route', 'ルート'), text('fleet', '新しい車両'), time('at', '時刻'), text('ok', '差し替えられるか'), ...STATE_FIELDS] },
    { key: 'waiver', label: '整備の期限の超過の許可（Operations Manager）', kind: 'fact', fields: [text('fleet', '車両番号'), text('item', '項目'), date('from', '始めの日'), date('to', '終わりの日'), text('reason', '理由'), time('at', '時刻'), text('due_key', '許可した期日'), ...STATE_FIELDS] },
    { key: 'notice', label: '期限の知らせ', kind: 'fact', fields: [text('fleet', '車両番号'), text('item', '項目'), text('due_date', '有効の最後の日（SERVICE は期日）'), text('due_km', '期日の距離'), text('state', '状態'), text('at', '計算した時刻')] },
    { key: 'month_close', label: '月の締め（Operations Manager）', kind: 'fact', fields: [text('month', '月（yyyy-MM）'), time('at', '締めた時刻'), text('by', '締めた人'), text('missing', '足りないもの')] },
  ],
  norms: [
    ...RULES,
    // オドメーター：その車両の、この値より前の日付の確定した値のうち一番新しいものより小さいか
    { key: 'odo_lower', on: 'odo', derive: 'lower', version: 1, expr: `[confirmed(odo).filter(oo, oo.fleet == fleet && oo.date < date)].map(os, size(os) > 0 && os.filter(o1, !os.exists(o2, o2.date > o1.date))[0].km > km)[0]` },
    { key: 'odo_check_reason', label: '確かめには理由の文が要る', on: 'odo_check', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    // 不具合の重さは項目で決まる
    { key: 'defect_severity', on: 'defect', derive: 'severity', version: 1, expr: 'critical_items.contains(item) ? "Critical" : "Minor"' },
    // 作業票
    { key: 'jobcard_defect', label: '結び付ける不具合は、その車両の報告であること', on: 'jobcard', refuse: true, version: 1, expr: '!has(defect) || defect.exists(xx, xx.no == defect && xx.fleet == fleet)' },
    { key: 'jc_line_fleet', on: 'jc_line', derive: 'fleet', version: 1, expr: JC_FLEET },
    { key: 'jc_line_rate', on: 'jc_line', derive: 'rate', version: 1, expr: 'labour_rate' },
    { key: 'jc_line_cost', on: 'jc_line', derive: 'cost', version: 1, expr: 'kind == "Labour" ? round(rate * hours, 2) : amount' },
    { key: 'jc_line_open', label: '締めた月の日付の行は足せない', on: 'jc_line', refuse: true, version: 1, expr: `!${CLOSED(MES('work_date'))}` },
    { key: 'jc_line_jc', label: '行は、開いていて閉じていない作業票にだけ', on: 'jc_line', refuse: true, version: 1, expr: 'jobcard.exists(jj, jj.jc == jc) && !jc_close.exists(cc, cc.jc == jc)' },
    { key: 'jc_close_fleet', on: 'jc_close', derive: 'fleet', version: 1, expr: JC_FLEET },
    { key: 'jc_close_reason', label: '作業票を閉じるには理由の文が要る', on: 'jc_close', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    { key: 'jc_close_once', label: '作業票は開いていて、まだ閉じていないこと', on: 'jc_close', refuse: true, version: 1, expr: 'jobcard.exists(jj, jj.jc == jc) && !jc_close.exists(cc, cc.jc == jc)' },
    // 締めた月を答えに出すため、月が開いているか（period）を規範が埋める値と比べる
    { key: 'jc_close_period', label: '締めた月の日付で作業票を閉じることはできない', on: 'jc_close', derive: 'period', refuse: true, version: 1,
      expr: `[month_close.filter(mc, mc.month == ${MES('close_date')})].map(ms, size(ms) == 0 ? "open" : ms[0].month + " は締めた月（" + string(ms[0].at) + "）")[0]` },
    // 発注：見積りが閾値を超えるなら Operations Manager の承認があること。断るときに見積りと閾値を答えに出す
    { key: 'order_check', label: '閾値を超える見積りは、Operations Manager の承認がないと発注できない', on: 'order', derive: 'check', refuse: true, version: 1,
      expr: `[quote.filter(qq, qq.jc == jc)].map(qs, size(qs) == 0 ? "見積りがない" : qs[0].amount <= quote_threshold || quote_ok.exists(ok, ok.jc == jc) ? "OK" : "見積り " + string(qs[0].amount.amount) + " ZAR が閾値 " + string(quote_threshold.amount) + " ZAR を超え、Operations Manager の承認がない")[0]` },
    { key: 'order_once', label: '発注は作業票ごとに一度', on: 'order', refuse: true, version: 1, expr: '!order.exists(oo, oo.jc == jc)' },
    // 請求書：発注した作業票に当て、承認した見積りの 105% 以下で VAT が 15% なら許容の中
    { key: 'invoice_ordered', label: '請求書は発注した作業票にだけ当てる', on: 'invoice', refuse: true, version: 1, expr: 'order.exists(oo, oo.jc == jc)' },
    { key: 'invoice_fleet', on: 'invoice', derive: 'fleet', version: 1, expr: JC_FLEET },
    { key: 'invoice_quote', on: 'invoice', derive: 'quote_amt', version: 1, expr: 'quote.filter(qq, qq.jc == jc)[0].amount' },
    { key: 'invoice_limit', on: 'invoice', derive: 'limit', version: 1, expr: 'round(quote_amt * int(invoice_tolerance.amount) / 100, 2)' },
    { key: 'invoice_vat_ok', on: 'invoice', derive: 'vat_ok', version: 1, expr: 'abs((vat - round(net * int(vat_rate.amount) / 100, 2)).amount) <= vat_tolerance.amount' },
    { key: 'invoice_within', on: 'invoice', derive: 'within', version: 1, expr: 'net <= limit && vat_ok' },
    // 割り当て：今の車両（最後の差し替え）と、その日の車両の状態
    { key: 'assign_cur', on: 'assign', derive: 'cur', version: 1, expr: '[swap.filter(sw, sw.date == date && sw.route == route)].map(ws, size(ws) == 0 ? fleet : ws.filter(w1, !ws.exists(w2, w2.at > w1.at))[0].fleet)[0]' },
    ...stateChain('assign', 'cur', 'date'),
    // 差し替え：止める理由のある車両には差し替えられない。理由を答えに出す
    ...stateChain('swap', 'fleet', 'date'),
    { key: 'swap_ok', label: '止める理由（切れた証明・運行停止・許可のない整備の超過）のある車両には差し替えられない', on: 'swap', derive: 'ok', refuse: true, version: 1, expr: 's_reasons == "-" ? "OK" : s_reasons' },
    { key: 'swap_assign', label: '差し替えは、その日のルートの割り当てにだけ', on: 'swap', refuse: true, version: 1, expr: 'assign.exists(aa, aa.date == date && aa.route == route)' },
    // 超過の許可
    { key: 'waiver_item', label: '超過の許可は SERVICE にだけ出せる（COF・LICENCE・運行停止には出せない）', on: 'waiver', refuse: true, version: 1, expr: 'item == "SERVICE"' },
    { key: 'waiver_days', label: '超過の許可は続けて 3 日まで', on: 'waiver', refuse: true, version: 1, expr: 'from <= to && daysBetween(from, to) + 1 <= int(waiver_max.amount)' },
    { key: 'waiver_reason', label: '超過の許可には理由の文が要る', on: 'waiver', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    ...stateChain('waiver', 'fleet', 'from'),
    { key: 'waiver_overdue', label: '超過の許可は、始めの日に SERVICE が Overdue の車両にだけ', on: 'waiver', refuse: true, version: 1, expr: 's_svc_state == "Overdue"' },
    { key: 'waiver_due', on: 'waiver', derive: 'due_key', version: 1, expr: 's_svc_due + "/" + string(s_svc_km)' },
    { key: 'waiver_once', label: '同じ期日の整備に出せる許可は 1 回', on: 'waiver', refuse: true, version: 1, expr: '!waiver.exists(ww, ww.fleet == fleet && ww.due_key == due_key)' },
    // 期限の知らせ：鍵ごとに一度（取り込み口の行の鍵）
    // 月の締め：確かめを待つオドメーターと判断を待つ請求書がないこと。足りないものを答えに出す
    { key: 'month_close_missing', label: '確かめを待つオドメーターの値と、判断を待つ請求書がある月は締められない', on: 'month_close', derive: 'missing', refuse: true, version: 1,
      expr: `[${PENDING_ODO('month')}.map(oo, oo.fleet + " " + string(oo.date) + " のオドメーター " + string(oo.km) + "（確かめ待ち）") + ${PENDING_INV('month')}.map(iv, iv.invoice_no + "（判断待ち）")].map(ms, size(ms) == 0 ? "なし" : size(ms) == 1 ? ms[0] : ms[0] + "; " + ms[1])[0]` },
    { key: 'month_close_once', label: '月は一度だけ締める', on: 'month_close', refuse: true, version: 1, expr: '!month_close.exists(mc, mc.month == month)' },
  ],
  intakes: [
    { key: 'register', label: '車両の台帳（Fleet Controller の CSV）', type: 'vehicle', columns: { fleet: 'Fleet No', reg: 'Registration', cls: 'Class', gvm: 'GVM', svc_date: 'Last Service Date', svc_km: 'Last Service Odometer' }, row_key: ['fleet'] },
    { key: 'register_checks', label: '点検の項目（Clay が台帳の種類から行にする）', type: 'check', columns: { fleet: 'Fleet No', item: 'Item' }, row_key: ['fleet', 'item'] },
    { key: 'register_cof', label: '台帳の CoF の検査（Clay が台帳の列から行にする。HEAVY だけ）', type: 'cof', columns: { fleet: 'Fleet No', test_date: 'CoF Test Date', result: 'Result' }, row_key: ['fleet', 'test_date'], occurred: 'test_date' },
    { key: 'register_licence', label: '台帳の Licence disc（Clay が台帳の列から行にする）', type: 'licence', columns: { fleet: 'Fleet No', expiry: 'Licence Expiry', recorded_on: 'Recorded On' }, row_key: ['fleet', 'expiry'], occurred: 'recorded_on' },
    { key: 'telematics', label: 'テレマティクスのオドメーター（CSV）', type: 'odo', columns: { date: 'Date', fleet: 'Fleet No', km: 'Odometer' }, row_key: ['fleet', 'date'], occurred: 'date' },
    { key: 'defects', label: '点検のアプリの不具合の報告', type: 'defect', columns: { no: 'Report No', reported_at: 'Reported At', fleet: 'Fleet No', driver: 'Driver No', item: 'Item', text: 'Description' }, row_key: ['no'], occurred: 'reported_at' },
    { key: 'tms', label: 'TMS の割り当て（CSV）', type: 'assign', columns: { date: 'Date', route: 'Route', fleet: 'Fleet No', driver: 'Driver No' }, row_key: ['date', 'route'], occurred: 'date' },
    { key: 'invoice_pdf', label: '外の整備会社の請求書（PDF。Clay が読む）', reads: 'file', type: 'invoice', currency: 'ZAR',
      columns: { invoice_no: 'Invoice No', jc: 'Your Ref / Job Card', work: 'Description', net: 'Subtotal (excl. VAT)', vat: 'VAT 15%', total: 'Total (incl. VAT)', received: 'Received' } },
    { key: 'notices', label: '期限の知らせ（Clay が点検の予定から。同じ鍵は一度）', type: 'notice', columns: { fleet: 'Fleet No', item: 'Item', due_date: 'Due Date', due_km: 'Due Km', state: 'State', at: 'At' }, row_key: ['fleet', 'item', 'due_date', 'due_km', 'state'] },
  ],
  approvals: [
    { key: 'vehicle_confirm', label: '車両の台帳', type: 'vehicle', steps: [{ label: 'Fleet Controller', role: 'member' }] },
    { key: 'person_confirm', label: '人', type: 'person', steps: [{ label: 'Operations Manager', role: 'owner' }] },
    { key: 'check_confirm', label: '点検の項目', type: 'check', steps: [{ label: '台帳から（Clay の規程）', role: 'member', ai: true }] },
    { key: 'cof_confirm', label: 'CoF の結果', type: 'cof', steps: [{ label: 'Fleet Controller', role: 'member' }] },
    { key: 'licence_confirm', label: 'Licence disc', type: 'licence', steps: [{ label: 'Fleet Controller', role: 'member' }] },
    { key: 'odo_confirm', label: 'オドメーター', type: 'odo', steps: [
      { label: '取り込み（Clay の規程）', role: 'member', ai: true, when: '!lower' },
      { label: 'Fleet Controller の確かめ', role: 'member', when: 'lower' },
    ] },
    { key: 'odo_check_confirm', label: 'オドメーターの確かめ', type: 'odo_check', steps: [{ label: 'Fleet Controller', role: 'member' }] },
    { key: 'defect_confirm', label: '不具合の報告', type: 'defect', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'jobcard_confirm', label: '作業票', type: 'jobcard', steps: [{ label: 'Workshop Foreman', role: 'member' }] },
    { key: 'jc_line_confirm', label: '作業票の行', type: 'jc_line', steps: [{ label: 'Workshop Foreman', role: 'member' }] },
    { key: 'jc_close_confirm', label: '作業票を閉じる（運行停止の解除）', type: 'jc_close', steps: [{ label: 'Workshop Foreman', role: 'member' }] },
    { key: 'quote_confirm', label: '見積り', type: 'quote', steps: [{ label: 'Workshop Foreman', role: 'member' }] },
    { key: 'quote_ok_confirm', label: '見積りの承認', type: 'quote_ok', steps: [{ label: 'Operations Manager', role: 'owner' }] },
    { key: 'order_confirm', label: '発注', type: 'order', steps: [{ label: 'Workshop Foreman', role: 'member' }] },
    { key: 'invoice_confirm', label: '請求書', type: 'invoice', steps: [
      { label: '照合（Clay の規程）', role: 'member', ai: true, when: 'within' },
      { label: 'Operations Manager の判断', role: 'owner', when: '!within' },
    ] },
    { key: 'invoice_decision_confirm', label: '請求書の判断', type: 'invoice_decision', steps: [{ label: 'Operations Manager', role: 'owner' }] },
    { key: 'assign_confirm', label: 'TMS の割り当て', type: 'assign', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'swap_confirm', label: '差し替え', type: 'swap', steps: [{ label: 'Dispatcher', role: 'member' }] },
    { key: 'waiver_confirm', label: '超過の許可', type: 'waiver', steps: [{ label: 'Operations Manager', role: 'owner' }] },
    { key: 'notice_confirm', label: '期限の知らせ', type: 'notice', steps: [{ label: 'Fleet Controller', role: 'member' }] },
    { key: 'month_close_confirm', label: '月の締め', type: 'month_close', steps: [{ label: 'Operations Manager', role: 'owner' }] },
  ],
  norm_approvals: [{ key: 'labour_rate_version', label: '工賃の単価の新しい版（経理が出し、Operations Manager が承認）', norm: 'labour_rate', steps: [{ label: 'Operations Manager', role: 'owner', not_by: ['claimant'] }] }],
  matches: [],
  allocations: [],
  closings: [],
  subjects: [
    { key: 'fleet', label: '車両（台帳・CoF・Licence disc・オドメーター・不具合・作業票）', type: 'vehicle', by: ['fleet'], related: [
      { type: 'cof', on: { fleet: 'fleet' } }, { type: 'licence', on: { fleet: 'fleet' } }, { type: 'odo', on: { fleet: 'fleet' } }, { type: 'odo_check', on: { fleet: 'fleet' } },
      { type: 'defect', on: { fleet: 'fleet' } }, { type: 'jobcard', on: { fleet: 'fleet' } }, { type: 'jc_line', of: 'jobcard', on: { jc: 'jc' } }, { type: 'jc_close', on: { fleet: 'fleet' } },
    ] },
    { key: 'route_day', label: '日付とルート（割り当てと差し替え）', type: 'assign', by: ['date', 'route'], related: [{ type: 'swap', on: { date: 'date', route: 'route' } }] },
    { key: 'job', label: '作業票（行・見積り・承認・発注・請求書・閉じた記録）', type: 'jobcard', by: ['jc'], related: [
      { type: 'jc_line', on: { jc: 'jc' } }, { type: 'quote', on: { jc: 'jc' } }, { type: 'quote_ok', on: { jc: 'jc' } }, { type: 'order', on: { jc: 'jc' } },
      { type: 'invoice', on: { jc: 'jc' } }, { type: 'jc_close', on: { jc: 'jc' } },
    ] },
  ],
}

// ---- 報告
const D = 'as_of'
const F = 'fleet'
const VV = VEH(F)
const SVC_DUE = `[${SVC_LAST(F, D)}].map(sv, string(addMonths(sv.d, int((${VV}.cls == "HEAVY" ? svc_months_heavy : svc_months_light).amount))))[0]`
const SVC_KM = `[${SVC_LAST(F, D)}].map(sv, sv.k + int((${VV}.cls == "HEAVY" ? svc_km_heavy : svc_km_light).amount))[0]`
const ODO = `[confirmed(odo).filter(oo, oo.fleet == ${F} && oo.date < ${D})].map(os, size(os) == 0 ? 0 : os.filter(o1, !os.exists(o2, o2.date > o1.date))[0].km)[0]`
const COF_LAST = `string(addDays(addMonths(${LATEST(`cof.filter(cc, cc.fleet == ${F} && cc.result == "Pass" && cc.test_date <= ${D}).map(cc, string(cc.test_date))`)}, int(cof_valid.amount)), -1))`
const LIC_EXP = `[licence.filter(ll, ll.fleet == ${F} && ll.recorded_on <= ${D})].map(ls, string(ls.filter(l1, !ls.exists(l2, l2.recorded_on > l1.recorded_on))[0].expiry))[0]`
const DUE = `item == "SERVICE" ? ${SVC_DUE} : item == "COF" ? ${COF_LAST} : ${LIC_EXP}`
const STATE = (`item == "SERVICE" ? [[${SVC_DUE}, string(${SVC_KM}), string(${ODO})]].map(x, x[0] < string(${D}) || int(x[2]) > int(x[1]) ? "Overdue" : daysBetween(${D}, x[0]) <= int(notice_days.amount) || int(x[1]) - int(x[2]) <= int(notice_km.amount) ? "Due soon" : "OK")[0]`
  + ` : item == "COF" ? [${COF_LAST}].map(c, c < string(${D}) ? "Expired" : daysBetween(${D}, c) <= int(notice_days.amount) ? "Due soon" : "OK")[0]`
  + ` : [${LIC_EXP}].map(e, string(${D}) <= e ? (daysBetween(${D}, e) <= int(notice_days.amount) ? "Due soon" : "OK") : string(${D}) <= string(addDays(e, int(lic_grace.amount))) ? "Grace" : "Expired")[0]`).replaceAll(`string(${D})`, D)
const M = MES('as_of')
const CLOSES = `jc_close.filter(cc, cc.fleet == fleet && ${MES('cc.close_date')} == ${M})`
const LAB = `sum([${ZERO}] + jc_line.filter(ll, ll.kind == "Labour" && ${CLOSES}.exists(cc, cc.jc == ll.jc)).map(ll, ll.cost))`
const PAR = `sum([${ZERO}] + jc_line.filter(ll, ll.kind == "Part" && ${CLOSES}.exists(cc, cc.jc == ll.jc)).map(ll, ll.cost))`
const EXT = `sum([${ZERO}] + invoice.filter(iv, ${CLOSES}.exists(cc, cc.jc == iv.jc)).map(iv, iv.net))`
const LASTKM = (cond) => `[confirmed(odo).filter(oo, oo.fleet == fleet && ${cond})].map(os, size(os) == 0 ? 0 : os.filter(o1, !os.exists(o2, o2.date > o1.date))[0].km)[0]`
const KM = `[${LASTKM(`${MES('oo.date')} == ${M}`)}].map(a, a == 0 ? 0 : a - ${LASTKM(`${MES('oo.date')} < ${M}`)})[0]`
def.views = [
  { key: 'plan', label: '点検の予定（見る日の時点。状態が OK でない項目）', type: 'check', where: `(${STATE}) != "OK"`,
    columns: {
      Fleet_No: 'fleet', Registration: `${VV}.reg`, Class: `${VV}.cls`, Item: 'item', Due_Date: DUE, Days_Left: `string(daysBetween(${D}, ${DUE}))`,
      Due_Km: `item == "SERVICE" ? string(${SVC_KM}) : ""`, Km_Left: `item == "SERVICE" ? string(${SVC_KM} - ${ODO}) : ""`, State: STATE,
    },
    order: [{ column: 'Due_Date' }, { column: 'Fleet_No' }],
    export: { columns: [{ column: 'Fleet_No', name: 'Fleet No' }, { column: 'Registration' }, { column: 'Class' }, { column: 'Item' }, { column: 'Due_Date', name: 'Due Date' }, { column: 'Days_Left', name: 'Days Left' }, { column: 'Due_Km', name: 'Due Km' }, { column: 'Km_Left', name: 'Km Left' }, { column: 'State' }] } },
  { key: 'dispatch', label: '配車の検査（見る日の割り当て。その日の車両の状態で）', type: 'assign', where: `date == ${D}`,
    columns: { Date: 'date', Route: 'route', Fleet_No: 'cur', Driver: 'driver', Result: 's_result', Reason: 's_reason == "-" ? "" : s_reason' },
    order: [{ column: 'Route' }],
    export: { columns: [{ column: 'Date' }, { column: 'Route' }, { column: 'Fleet_No', name: 'Fleet No' }, { column: 'Driver' }, { column: 'Result' }, { column: 'Reason' }] } },
  { key: 'status', label: '車両の状態（見る日）', type: 'vehicle',
    columns: { Fleet_No: 'fleet', COF_Last: `cls == "HEAVY" ? ${COF_LAST} : ""`, Licence_Expiry: LIC_EXP, Service_Due: SVC_DUE, Service_Km: `string(${SVC_KM})`, Odometer: `string(${ODO})`,
      Stopped: `[defect.filter(xx, xx.fleet == fleet && xx.severity == "Critical" && xx.reported_at < string(addDays(${D}, 1)) && !jc_close.exists(cc, cc.close_date <= ${D} && jobcard.exists(jj, jj.jc == cc.jc && jj.defect == xx.no)))].map(xs, size(xs) == 0 ? "" : xs[0].no)[0]` },
    order: [{ column: 'Fleet_No' }] },
  { key: 'cost', label: '費用の報告（見る日の月。作業票は閉じた日付の月）', type: 'vehicle',
    columns: { Fleet_No: 'fleet', Registration: 'reg', Month: M, Job_Cards: `string(size(${CLOSES}))`, Labour: LAB, Parts: PAR, External: EXT, Total: `${LAB} + ${PAR} + ${EXT}`, Km: `string(${KM})`,
      Cost_per_Km: `[${KM}].map(k, k == 0 ? ${ZERO} : round((${LAB} + ${PAR} + ${EXT}) / k, 2))[0]` },
    order: [{ column: 'Fleet_No' }],
    export: { places: 2, total: { label: 'TOTAL', column: 'Fleet_No' }, columns: [{ column: 'Fleet_No', name: 'Fleet No' }, { column: 'Registration' }, { column: 'Month' }, { column: 'Job_Cards', name: 'Job Cards' }, { column: 'Labour' }, { column: 'Parts' }, { column: 'External' }, { column: 'Total' }, { column: 'Km' }, { column: 'Cost_per_Km', name: 'Cost per Km' }] } },
  { key: 'pending', label: '締めの前に片付いていないもの（見る日の月のオドメーター）', type: 'odo',
    where: `${MES('date')} == ${M} && !confirmed(odo).exists(c1, c1.fleet == fleet && c1.date == date) && !odo_check.exists(k1, k1.fleet == fleet && k1.date == date)`,
    columns: { Fleet_No: 'fleet', Date: 'date', Km: 'string(km)' } },
]

const long = []
for (const n of def.norms) if (n.expr && n.expr.length > 2000) long.push(`${n.key} ${n.expr.length}`)
for (const v of def.views) for (const [c, e] of Object.entries(v.columns)) if (e.length > 2000) long.push(`${v.key}.${c} ${e.length}`)
if (def.views[0].where.length > 2000) long.push(`plan.where ${def.views[0].where.length}`)
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
