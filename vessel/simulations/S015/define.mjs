#!/usr/bin/env node
// S015 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 系譜（投入がつなぐロット → バッチ → バッチ）は、器の式に再帰がないので、投入の記録から「上流の節点の一覧」を
// 段ごとに広げる式（UPN）と「下流の節点の一覧」（DNN）を DEPTH 段まで書き出して作る。段の数は会社の側の上限。
// 使い方: node vessel/simulations/S015/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEPTH = 8 // 系譜をたどる段の数（投入の記録の段。会社の工程は 3 段で、前の日の余りを足しても 4 段に収まる）
const PATH_DEPTH = 5 // 回収の範囲の道（ロットから製品のロットまでのバッチの並び）を書き出す段の数
const Q = (amount, unit) => ({ amount: String(amount), unit })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const date = (key, label) => ({ key, label, type: 'date' })
const time = (key, label) => ({ key, label, type: 'datetime' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })
const FAR = '"9999-12-31 23:59"'

// ---- 系譜
// B（バッチの式）から上流へ、DEPTH 段までの節点（入荷番号とバッチ）の一覧。打ち消した投入は台帳の今の記録に入らない
function UPN(B) {
  let e = `s${DEPTH}`
  for (let k = DEPTH - 1; k >= 1; k--) e = `[s${k} + use.filter(y${k}, s${k}.exists(x${k}, x${k} == y${k}.dst)).map(y${k}, y${k}.src)].map(s${k + 1}, ${e})[0]`
  return `[use.filter(y0, y0.dst == ${B}).map(y0, y0.src)].map(s1, ${e})[0]`
}
// L（ロットかバッチの式）から下流へ、DEPTH 段までのバッチの一覧
function DNN(L) {
  let e = `t${DEPTH}`
  for (let k = DEPTH - 1; k >= 1; k--) e = `[t${k} + use.filter(z${k}, t${k}.exists(w${k}, w${k} == z${k}.src)).map(z${k}, z${k}.dst)].map(t${k + 1}, ${e})[0]`
  return `[use.filter(z0, z0.src == ${L}).map(z0, z0.dst)].map(t1, ${e})[0]`
}
// L から下流の道（{"p": "L > … > X", "b": X}）を PATH_DEPTH 段まで。バッチは産出の記録の順
function PATHS(L) {
  const step = (k, from, pre) => {
    const o = `o${k}`, q = `q${k}`
    const inner = k < PATH_DEPTH ? ` + ${step(k + 1, `${q}.b`, `${q}.p`)}` : ''
    return `sum([[]] + output.filter(${o}, use.exists(v${k}, v${k}.src == ${from} && v${k}.dst == ${o}.batch)).map(${o}, [{"p": ${pre} + " > " + ${o}.batch, "b": ${o}.batch}].map(${q}, [${q}]${inner})[0]))`
  }
  return step(1, L, L)
}
// ロットの状態（T の時点）。不合格は QC 팀장 の確定の記録（reject）か試験室の Positive。合格は Clay が確定した検査
const REJ = (L, T) => `(reject.exists(j, j.lot == ${L} && j.at <= ${T}) || lab.exists(t, t.lot == ${L} && t.result == "Positive" && t.at <= ${T}))`
const STATUS = (L, T) => `(${REJ(L, T)} ? "Rejected" : confirmed(inspection).exists(i, i.lot == ${L} && i.result == "Pass" && i.at <= ${T}) ? (lab_materials.contains(receipt.filter(r, r.lot == ${L})[0].material) && !lab.exists(t, t.lot == ${L} && t.result == "Negative" && t.at <= ${T}) ? "Conditional" : "Accepted") : "Hold")`
// バッチの保留の理由（T の時点）：前の系譜にある Rejected のロットを入荷番号の順に ", " でつなぐ。なければ "-"
const JOIN = (list, sep) => `[${list}].map(ls, size(ls) == 0 ? "-" : ls[0] + sum([""] + ls.filter(lz, lz != ls[0]).map(lz, "${sep}" + lz)))[0]`
const HOLD = (B, T) => `[${UPN(B)}].map(un, ${JOIN(`receipt.filter(rr, un.exists(n, n == rr.lot) && ${REJ('rr.lot', T)}).map(rr, rr.lot)`, ', ')})[0]`
// 投入と出荷の前後：同じ時刻なら計量番号の順
const BEFORE = (u) => `(${u}.at < at || (${u}.at == at && ${u}.wno < wno))`
const LOT_LEFT = (L) => `receipt.filter(r, r.lot == ${L})[0].qty - sum([0] + use.filter(u, u.src == ${L} && ${BEFORE('u')}).map(u, u.qty))`
const BATCH_LEFT = (B, shipCond) => `output.filter(o, o.batch == ${B})[0].qty - sum([0] + use.filter(u, u.src == ${B} && ${BEFORE('u')}).map(u, u.qty)) - sum([0] + ship.filter(s, s.product == ${B} && ${shipCond}).map(s, s.boxes))`
const UNIT = (kind) => `(${kind} == "PRODUCT" ? unit_product : ${kind} == "DOUGH" ? unit_dough : unit_fill)`
const F1 = (x) => `string(int(${x})) + "." + string(int(${x} * 10) - int(${x}) * 10)`
const DAY = (t) => `string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()) + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth())`

// ---- 規範の値（原材料ごとの受け入れの決まり、バッチの単位）
const V = (key, label, value) => ({ key, label, value, valid_from: '2026-12-01', version: 1 })
const MATERIALS = [
  { code: 'M-PORK', k: 'm_pork', tmax: '5.0', shelf: 3 },
  { code: 'M-CABB', k: 'm_cabb', tmax: '10.0', shelf: 2 },
  { code: 'M-TOFU', k: 'm_tofu', tmax: '5.0', shelf: 3 },
  { code: 'M-FLOUR', k: 'm_flour', tmax: null, shelf: 60 },
]
const RULES = [
  ...MATERIALS.filter((m) => m.tmax).map((m) => V(`tmax_${m.k}`, `${m.code} の温度の上限`, Q(m.tmax, '°C'))),
  ...MATERIALS.map((m) => V(`shelf_${m.k}`, `${m.code} の受け入れに要る残りの消費期限`, Q(m.shelf, 'day'))),
  V('lab_materials', '試験室の検査（Salmonella spp.）が要る原材料', 'M-PORK'),
  V('unit_fill', 'FILL（具）の単位', 'kg'),
  V('unit_dough', 'DOUGH（生地）の単位', 'kg'),
  V('unit_product', 'PRODUCT（製品のロット）の単位', 'box'),
]
const TEMP_RULE = MATERIALS.filter((m) => m.tmax).reduceRight((rest, m) =>
  `material == "${m.code}" ? (has(temp) && temp > double(tmax_${m.k}.amount) ? "TEMP " + ${F1('temp')} + " > " + ${F1(`double(tmax_${m.k}.amount)`)} : "-") : ${rest}`, '"-"')
const SHELF = MATERIALS.reduceRight((rest, m) => `material == "${m.code}" ? int(shelf_${m.k}.amount) : ${rest}`, '0')

// 回収の範囲（Recall scope の CSV）：lot から前にたどって届く製品のロットごとに、取引先ごとの出荷の箱と倉庫の残り、最後に TOTAL
const SHIPPED = (P, C) => `ship.filter(s, s.product == ${P} && ${C} && s.at <= at)`
const SCOPE = `[${PATHS('lot')}].map(pa, [output.filter(o, o.kind == "PRODUCT" && pa.exists(q, q.b == o.batch))].map(ps, "Source Lot,Product Lot,Path,Holder,Boxes\\n" + sum([""] + ps.map(o, [${JOIN('pa.filter(q, q.b == o.batch).map(q, q.p)', '; ')}].map(pp, sum([""] + customer.filter(c, ${SHIPPED('o.batch', 's.customer == c.code')}.size() > 0).map(c, lot + "," + o.batch + "," + pp + "," + c.code + "," + string(sum(${SHIPPED('o.batch', 's.customer == c.code')}.map(s, s.boxes))) + "\\n")) + [o.qty - sum([0] + ${SHIPPED('o.batch', 'true')}.map(s, s.boxes))].map(wh, wh > 0 ? lot + "," + o.batch + "," + pp + ",WAREHOUSE," + string(wh) + "\\n" : "")[0])[0])) + "TOTAL,,,," + string(sum([0] + ps.map(o, o.qty))))[0])[0]`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Gaon Haneul Foods の QC 팀장・QC 검사원・생산 반장 が、原材料のロットの受け入れの検査を規範で判定し、MES の投入と産出から系譜（分割・合流・前の日の余りの再使用）をたどり、不合格のロットの下流を保留にし、回収の範囲（どの製品のロットが、どの取引先に何箱、倉庫に何箱）を 4 時間以内に出すために使う',
  sections: {
    things: ['原材料の受け入れの決まり（温度の上限・残りの消費期限・試験室の検査）', '人（番号・名前・役割）', '取引先', '仕入先'],
    commitments: [],
    facts: ['入荷（入荷番号ごとに一つのロット）', '受け入れの検査（温度・官能）と判定', '不合格の確定（QC 팀장）', '試験室の結果', 'バッチの産出（FILL・DOUGH・PRODUCT）', '投入（計量）', '出荷', '回収の知らせ', '回収の範囲を引く・原材料を逆引きする'],
    matches: [],
    norms: ['受け入れの判定（TEMP・SHELF・COA・SENSORY）', 'ロットの状態（Hold・Conditional・Accepted・Rejected）', '投入できるのは Conditional か Accepted のロットと、産出を記録した Hold でないバッチだけ、残りの量まで', '保留は系譜と状態から計算する', '出荷できるのは Hold でない製品のロットだけ、残りの箱まで', '回収の知らせは使われたロットが Rejected になったとき、ロットごとに一度'],
    time: ['日付と時刻は Asia/Seoul', '同じ時刻の投入は計量番号の順'],
    intake: ['ERP の入荷の CSV', 'MES の投入の CSV と産出の CSV', 'ERP の出荷の CSV', '回収の知らせ（Clay がロットの状態から）'],
    approvals: ['取り込み・判定・合格の確定・不合格の主張・残りの量・系譜・保留・回収の範囲・知らせ：Clay が規範で', '温度と官能・試験室の結果：QC 검사원', '不合格の確定・回収の知らせを受ける：QC 팀장', '計量の記録の訂正：생산 반장'],
  },
  types: [
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割')] },
    { key: 'customer', label: '取引先', kind: 'party', fields: [text('code', '取引先のコード'), text('name', '名前')] },
    { key: 'supplier', label: '仕入先', kind: 'party', fields: [text('name', '名前')] },
    { key: 'receipt', label: '入荷（ロット）', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '入荷の時刻'), text('material', '原材料のコード'), text('supplier', '仕入先'), text('supplier_lot', '仕入先のロットの番号'), number('qty', '数量（kg）'), date('expiry', '消費期限'), choice('coa', '成績書', ['Y', 'N']), text('day', '入荷の日')] },
    { key: 'inspection', label: '受け入れの検査', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '検査の時刻'), number('temp', '温度（°C）'), choice('sensory', '官能', ['Pass', 'Fail']), text('by', '記録した人'),
      text('material', '原材料'), number('shelf_left', '残りの日数'), text('r_temp', 'TEMP'), text('r_shelf', 'SHELF'), text('r_coa', 'COA'), text('r_sensory', 'SENSORY'), text('reason', '理由'), choice('result', '判定', ['Pass', 'Fail'])] },
    { key: 'reject', label: '不合格の確定（QC 팀장）', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '時刻'), text('reason', '理由'), text('by', '確定した人')] },
    { key: 'lab', label: '試験室の結果', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '結果の時刻'), text('item', '検査の項目'), choice('result', '結果', ['Negative', 'Positive']), text('by', '記録した人')] },
    { key: 'output', label: 'バッチの産出', kind: 'fact', fields: [text('batch', 'バッチ'), choice('kind', '種類', ['FILL', 'DOUGH', 'PRODUCT']), time('at', '時刻'), number('qty', '産出の量'), text('unit', '単位')] },
    { key: 'use', label: '投入（計量）', kind: 'fact', fields: [text('wno', '計量番号'), time('at', '時刻'), text('dst', '投入先のバッチ'), text('src', '投入するもの'), number('qty', '数量'), text('src_state', '投入するものの状態'), text('check', '投入できるか')] },
    { key: 'ship', label: '出荷', kind: 'fact', fields: [text('sno', '出荷番号'), time('at', '時刻'), text('product', '製品のロット'), text('customer', '取引先のコード'), number('boxes', '箱'), text('check', '出荷できるか')] },
    { key: 'notice', label: '回収の知らせ（QC 팀장 へ）', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '時刻'), text('check', '知らせるか'), text('scope', '回収の範囲')] },
    { key: 'recall_query', label: '回収の範囲を引く', kind: 'fact', fields: [text('lot', '入荷番号'), time('at', '時刻'), text('by', '引いた人'), text('scope', '回収の範囲')] },
    { key: 'trace_query', label: '原材料を逆引きする', kind: 'fact', fields: [text('product', '製品のロット'), time('at', '時刻'), text('by', '引いた人')] },
  ],
  norms: [
    ...RULES,
    { key: 'receipt_day', on: 'receipt', derive: 'day', version: 1, expr: DAY('at') },
    // 受け入れの検査：Clay が判定する。理由は TEMP・SHELF・COA・SENSORY の順に "; " でつなぐ
    { key: 'insp_material', on: 'inspection', derive: 'material', version: 1, expr: 'receipt.filter(r, r.lot == lot)[0].material' },
    { key: 'insp_shelf_left', on: 'inspection', derive: 'shelf_left', version: 1, expr: '[receipt.filter(r, r.lot == lot)[0]].map(r, daysBetween(r.day, r.expiry))[0]' },
    { key: 'insp_r_temp', on: 'inspection', derive: 'r_temp', version: 1, expr: TEMP_RULE },
    { key: 'insp_r_shelf', on: 'inspection', derive: 'r_shelf', version: 1, expr: `[${SHELF}].map(need, shelf_left < need ? "SHELF " + string(shelf_left) + " < " + string(need) : "-")[0]` },
    { key: 'insp_r_coa', on: 'inspection', derive: 'r_coa', version: 1, expr: 'receipt.filter(r, r.lot == lot)[0].coa == "N" ? "COA missing" : "-"' },
    { key: 'insp_r_sensory', on: 'inspection', derive: 'r_sensory', version: 1, expr: 'sensory == "Fail" ? "SENSORY fail" : "-"' },
    { key: 'insp_reason', label: '理由は規範が決める（渡すなら同じ値）', on: 'inspection', derive: 'reason', refuse: true, version: 1, expr: JOIN('[r_temp, r_shelf, r_coa, r_sensory].filter(p, p != "-")', '; ') },
    { key: 'insp_result', label: '判定は規範が決める（渡すなら同じ値）', on: 'inspection', derive: 'result', refuse: true, version: 1, expr: 'reason == "-" ? "Pass" : "Fail"' },
    { key: 'insp_lot', label: '検査するのは入荷したロット', on: 'inspection', refuse: true, version: 1, expr: 'receipt.exists(r, r.lot == lot)' },
    // 不合格の確定：不合格の判定のあるロットに、理由の文つきで
    { key: 'reject_reason', label: '不合格の確定には理由の文が要る', on: 'reject', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    { key: 'reject_fail', label: '不合格を確定できるのは、不合格の判定（Clay の主張）があるロットだけ', on: 'reject', refuse: true, version: 1, expr: 'inspection.exists(i, i.lot == lot && i.result == "Fail")' },
    // 試験室の結果：検査が要る原材料のロットだけ
    { key: 'lab_needed', label: '試験室の結果を記録できるのは、試験室の検査が要る原材料のロットだけ', on: 'lab', refuse: true, version: 1, expr: 'receipt.exists(r, r.lot == lot && lab_materials.contains(r.material))' },
    // 産出の単位
    { key: 'output_unit', on: 'output', derive: 'unit', version: 1, expr: UNIT('kind') },
    // 投入：使えるロットとバッチから、残りの量まで。断るときは理由を答えに出す
    // 投入するものの状態（ロットは状態、バッチは保留の理由か "-"、どちらでもなければ "none"）
    { key: 'use_src_state', on: 'use', derive: 'src_state', version: 1,
      expr: `receipt.exists(r, r.lot == src) ? ${STATUS('src', 'at')} : output.exists(o, o.batch == src) ? ${HOLD('src', 'at')} : "none"` },
    { key: 'use_check', label: '投入できるのは Conditional か Accepted のロットと、産出を記録した Hold でないバッチだけで、残りの量まで', on: 'use', derive: 'check', refuse: true, version: 1,
      expr: `src_state == "none" ? src + " has no output" : receipt.exists(r, r.lot == src) ? (src_state != "Conditional" && src_state != "Accepted" ? src + " is " + src_state : [${LOT_LEFT('src')}].map(left, qty <= left ? "OK" : src + " remaining " + string(left) + " kg")[0])`
        + ` : src_state != "-" ? src + " is Hold (" + src_state + ")" : [${BATCH_LEFT('src', 's.at <= at')}].map(left, qty <= left ? "OK" : src + " remaining " + string(left) + " " + output.filter(o, o.batch == src)[0].unit)[0]` },
    { key: 'use_dst', label: '投入先はロットではなくバッチ', on: 'use', refuse: true, version: 1, expr: '!receipt.exists(r, r.lot == dst)' },
    // 出荷：Hold でない製品のロットだけ、残りの箱まで
    { key: 'ship_check', label: '出荷できるのは Hold でない製品のロットだけで、残りの箱まで', on: 'ship', derive: 'check', refuse: true, version: 1,
      expr: `!output.exists(o, o.batch == product && o.kind == "PRODUCT") ? product + " is not a product lot" : [${HOLD('product', 'at')}].map(h, h != "-" ? "HOLD " + h : [output.filter(o, o.batch == product)[0].qty - sum([0] + ship.filter(s, s.product == product && s.sno != sno && (s.at < at || (s.at == at && s.sno < sno))).map(s, s.boxes))].map(left, boxes <= left ? "OK" : product + " remaining " + string(left) + " box")[0])[0]` },
    // 回収の知らせ：使われたロットが Rejected になったときだけ（行の鍵が入荷番号なので、同じロットの知らせは一度）
    { key: 'notice_check', label: '回収の知らせを出すのは、使われた（投入が 1 件以上ある）ロットが Rejected になったときだけ', on: 'notice', derive: 'check', refuse: true, version: 1,
      expr: `${STATUS('lot', 'at')} != "Rejected" ? lot + " is not Rejected" : !use.exists(u, u.src == lot) ? lot + " is not used" : "OK"` },
    // 規範が埋める check は、値が渡されないと埋めて通るので、埋めた値が "OK" であることを別に確かめる（Check を渡さない行も断る）
    { key: 'use_ok', label: '投入できない行は台帳に入れない', on: 'use', refuse: true, version: 1, expr: 'check == "OK"' },
    { key: 'ship_ok', label: '出荷できない行は台帳に入れない', on: 'ship', refuse: true, version: 1, expr: 'check == "OK"' },
    { key: 'notice_ok', label: '知らせを出せないロットの行は台帳に入れない', on: 'notice', refuse: true, version: 1, expr: 'check == "OK"' },
    { key: 'notice_scope', on: 'notice', derive: 'scope', version: 1, expr: SCOPE },
    { key: 'recall_scope', on: 'recall_query', derive: 'scope', version: 1, expr: SCOPE },
  ],
  intakes: [
    { key: 'erp_receipts', label: 'ERP の入荷の CSV', type: 'receipt', columns: { lot: '입고번호', at: '입고일시', material: '자재코드', supplier: '공급사', supplier_lot: '공급사로트', qty: '수량(kg)', expiry: '소비기한', coa: '성적서' }, row_key: ['lot'], occurred: 'at' },
    { key: 'mes_use', label: 'MES の投入の CSV（Clay が「投入できる」と主張して渡す）', type: 'use', columns: { wno: '계량번호', at: '일시', dst: '투입처', src: '투입자재', qty: '수량', check: 'Check' }, row_key: ['wno'], occurred: 'at' },
    { key: 'mes_output', label: 'MES の産出の CSV', type: 'output', columns: { batch: '배치', kind: '구분', at: '일시', qty: '산출량' }, row_key: ['batch'], occurred: 'at' },
    { key: 'erp_ship', label: 'ERP の出荷の CSV（Clay が「出荷できる」と主張して渡す）', type: 'ship', columns: { sno: '출하번호', at: '출하일시', product: '제품로트', customer: '거래처', boxes: '박스', check: 'Check' }, row_key: ['sno'], occurred: 'at' },
    { key: 'notices', label: '回収の知らせ（Clay がロットの状態から。同じロットは一度）', type: 'notice', columns: { lot: 'Lot', at: 'At', check: 'Check' }, row_key: ['lot'], occurred: 'at' },
  ],
  approvals: [
    { key: 'person_confirm', label: '人', type: 'person', steps: [{ label: 'QC 팀장', role: 'owner' }] },
    { key: 'customer_confirm', label: '取引先', type: 'customer', steps: [{ label: 'QC 팀장', role: 'owner' }] },
    { key: 'supplier_confirm', label: '仕入先', type: 'supplier', steps: [{ label: 'QC 팀장', role: 'owner' }] },
    { key: 'receipt_confirm', label: '入荷', type: 'receipt', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'inspection_confirm', label: '受け入れの検査の判定', type: 'inspection', steps: [
      { label: '合格の確定（Clay の規程）', role: 'member', ai: true, when: 'result == "Pass"' },
      { label: '不合格の確定（QC 팀장）', role: 'owner', when: 'result == "Fail"' },
    ] },
    { key: 'reject_confirm', label: '不合格の確定', type: 'reject', steps: [{ label: 'QC 팀장', role: 'owner' }] },
    { key: 'lab_confirm', label: '試験室の結果', type: 'lab', steps: [{ label: 'QC 검사원', role: 'member' }] },
    { key: 'output_confirm', label: '産出', type: 'output', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'use_confirm', label: '投入', type: 'use', steps: [
      { label: '取り込み（Clay の規程）', role: 'member', ai: true, when: '!corrects' },
      { label: '訂正（생산 반장）', role: 'member', when: 'corrects' },
    ] },
    { key: 'ship_confirm', label: '出荷', type: 'ship', steps: [{ label: '取り込み（Clay の規程）', role: 'member', ai: true }] },
    { key: 'notice_confirm', label: '回収の知らせ', type: 'notice', steps: [{ label: 'QC 팀장（回収の計画を作る）', role: 'owner' }] },
  ],
  matches: [],
  allocations: [],
  closings: [],
  subjects: [
    { key: 'lot', label: 'ロット（入荷・検査・不合格の確定・試験室の結果・投入・回収の知らせ）', type: 'receipt', by: ['lot'], related: [
      { type: 'inspection', on: { lot: 'lot' } }, { type: 'reject', on: { lot: 'lot' } }, { type: 'lab', on: { lot: 'lot' } }, { type: 'use', on: { src: 'lot' } }, { type: 'notice', on: { lot: 'lot' } },
    ] },
    { key: 'batch', label: 'バッチ（産出・入った投入・出荷）', type: 'output', by: ['batch'], related: [{ type: 'use', on: { dst: 'batch' } }, { type: 'ship', on: { product: 'batch' } }] },
  ],
}

// ---- 報告
const TQ = 'trace_query.filter(t1, !trace_query.exists(t2, t2.at > t1.at))[0].product'
def.views = [
  { key: 'lots', label: 'ロットの在庫（Lot balance）', type: 'receipt',
    columns: { Lot: 'lot', Material: 'material', Supplier_Lot: 'supplier_lot', Received_Kg: 'qty', Used_Kg: 'sum([0] + use.filter(u, u.src == lot).map(u, u.qty))', Remaining_Kg: 'qty - sum([0] + use.filter(u, u.src == lot).map(u, u.qty))', Status: STATUS('lot', FAR) },
    order: [{ column: 'Lot' }],
    export: { columns: [{ column: 'Lot' }, { column: 'Material' }, { column: 'Supplier_Lot', name: 'Supplier Lot' }, { column: 'Received_Kg', name: 'Received Kg' }, { column: 'Used_Kg', name: 'Used Kg' }, { column: 'Remaining_Kg', name: 'Remaining Kg' }, { column: 'Status' }] } },
  { key: 'batches', label: 'バッチの保留（Hold・Released）と残り', type: 'output',
    columns: { Batch: 'batch', Kind: 'kind', Output: 'qty', Unit: 'unit', Status: `[${HOLD('batch', FAR)}].map(h, h == "-" ? "Released" : "Hold")[0]`, Hold_By: `[${HOLD('batch', FAR)}].map(h, h == "-" ? "" : h)[0]`,
      Remaining: 'qty - sum([0] + use.filter(u, u.src == batch).map(u, u.qty)) - sum([0] + ship.filter(s, s.product == batch).map(s, s.boxes))' },
    order: [{ column: 'Batch' }] },
  { key: 'trace', label: '原材料の逆引き（Ingredient trace。製品のロットは最後に引いた trace_query）', type: 'receipt',
    where: `[${TQ}].map(pp, ${UPN('pp')}.exists(n, n == lot))[0]`,
    columns: { Product_Lot: TQ, Lot: 'lot', Material: 'material', Supplier: 'supplier', Supplier_Lot: 'supplier_lot', Received: 'day',
      Via: `[${TQ}].map(pp, [${UPN('pp')}].map(up, [${DNN('lot')}].map(dn, ${JOIN('output.filter(o, o.kind != "PRODUCT" && up.exists(n, n == o.batch) && dn.exists(n, n == o.batch)).map(o, o.batch)', ', ')})[0])[0])[0]`,
      Status: STATUS('lot', FAR) },
    order: [{ column: 'Lot' }],
    export: { columns: [{ column: 'Product_Lot', name: 'Product Lot' }, { column: 'Lot' }, { column: 'Material' }, { column: 'Supplier' }, { column: 'Supplier_Lot', name: 'Supplier Lot' }, { column: 'Received' }, { column: 'Via' }, { column: 'Status' }] } },
]

const long = []
for (const n of def.norms) if (n.expr && n.expr.length > 2000) long.push(`${n.key} ${n.expr.length}`)
for (const v of def.views) {
  for (const [c, e] of Object.entries(v.columns)) if (e.length > 2000) long.push(`${v.key}.${c} ${e.length}`)
  if (v.where && v.where.length > 2000) long.push(`${v.key}.where ${v.where.length}`)
}
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
for (const n of def.norms) if (n.expr && n.expr.length > 1200) console.log(' ', n.key, n.expr.length)
for (const v of def.views) for (const [c, e] of Object.entries(v.columns)) if (e.length > 1200) console.log(' ', v.key, c, e.length)
