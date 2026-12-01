#!/usr/bin/env node
// S017 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 出来高の記録（型 piece）は、縫った日（記録の日）に有効な単価の版で工賃を埋める。差し戻し（reject）は不良の印から工程を、
// その工程の記録から工員を決め、縫った日の新しい記録から充てた単価で戻す額を埋める。直し・廃棄（restore）は稼働日で数えた期限まで。
// 月の工賃は、入った時刻の月で束ねた射影（statement）。器の式に名前付きの関数がないので、同じ式を JS で組み立てて書き出す。
// 使い方: node vessel/simulations/S017/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const VND = (amount) => ({ amount, currency: 'VND' })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const money = (key, label) => ({ key, label, type: 'money', currency: 'VND' })
const date = (key, label) => ({ key, label, type: 'date' })
const time = (key, label) => ({ key, label, type: 'datetime' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })

// ---- 式の部品
const MONTH = (t) => `(string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()))`
const DAY = (t) => `(${MONTH(t)} + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth()))`
const BY = (role) => `person.exists(q, q.num == by && q.role == "${role}")`
const OPS = ['OP-01', 'OP-02', 'OP-03', 'OP-04', 'OP-05']
const rateKey = (op) => `rate_${op.replace('-', '').toLowerCase()}`
const RATE = (o) => OPS.reduceRight((rest, op) => `${o} == "${op}" ? ${rateKey(op)} : ${rest}`, `${rateKey('OP-01')} * 0`)
const DEFECTS = [['D-SHD', 'OP-01', '肩はぎの不良'], ['D-COL', 'OP-02', '襟付けの不良'], ['D-SLV', 'OP-03', '袖付けの不良'], ['D-SID', 'OP-04', '脇縫いの不良'], ['D-HEM', 'OP-05', '裾まつりの不良'], ['D-STN', '-', '汚れ（工程なし）'], ['D-FAB', '-', '生地の傷（工程なし）']]
const defectKey = (code) => `defect_${code.replace('-', '').toLowerCase()}`
const DEFECT_OP = DEFECTS.reduceRight((rest, [code]) => `code == "${code}" ? ${defectKey(code)} : ${rest}`, '"?"')
// 稼働日：曜日（0 日曜〜6 土曜）が workdays にあり、holidays にない日
const WD = (x) => `(workdays.contains(string(${x}.getDayOfWeek())) && !holidays.contains(${x}))`
// その日の翌日から数えて fix_days 番目の稼働日
const DEADLINE = (d) => `[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i, addDays(${d}, i)).filter(x, ${WD('x')})[int(fix_days) - 1]`
// ロット・工程の、時刻 at までの出来高の記録（同じ時刻なら記録の番号の順に前のもの）
const BEFORE_PIECE = '(p.at < at || (p.at == at && p.rno < rno))'
const LOP = (extra = '') => `piece.filter(p, p.lot == lot && p.op == op && p.at <= at${extra})`
// 工員ごとに最初の記録だけ（工員の一覧）
const WS = `${LOP()}.filter(p, !${LOP().replace(/\bp\b/g, 'q')}.exists(q, q.worker == p.worker && q.rno < p.rno))`
const WQTY = (w) => `sum([0] + ${LOP(` && p.worker == ${w}`)}.map(p, p.qty))`
const WLIST = [0, 1, 2, 3].map((i) => `(size(ws) > ${i} ? "${i ? ', ' : ''}" + ws[${i}].worker + " " + string(${WQTY(`ws[${i}].worker`)}) : "")`).join(' + ')
// その工員がそのロットの工程で、この差し戻しより前（番号の順）に差し戻された枚数
const PRIOR = 'sum([0] + reject.filter(r, r.lot == lot && r.op == op && r.worker == worker && r.qno < qno).map(r, r.qty))'
// 縫った日の新しい記録から充てる：記録 p に充てる枚数（X 枚を新しい順に）
const MINE = LOP(' && p.worker == worker')
const NEWER = `sum([0] + ${MINE.replace(/\bp\b/g, 'q')}.filter(q, q.day > p.day || (q.day == p.day && q.rno > p.rno)).map(q, q.qty))`
const TAKE = (X) => `min(p.qty, max(0, ${X} - ${NEWER}))`

const V = (key, label, value, from, to, version = 1) => ({ key, label, value, ...(from ? { valid_from: from } : {}), ...(to ? { valid_to: to } : {}), version })
const PRICE1 = { 'OP-01': '800', 'OP-02': '1800', 'OP-03': '1500', 'OP-04': '1200', 'OP-05': '900' }
const OPNAME = { 'OP-01': '肩はぎ', 'OP-02': '襟付け', 'OP-03': '袖付け', 'OP-04': '脇縫い', 'OP-05': '裾まつり' }
// 2026-12-17 からの版は、社長の確定（規範の版の承認）を人として流せない（ELE_GAP-024）ので、2026-12-16 16:00 に FDE が定義書に入れた。
// 最初に公開した定義書（その前の形）は --before-v2 で書き出す（run.mjs は 16:00 に版つきで書き出し直して公開し直す）。
const V2 = !process.argv.includes('--before-v2')
export const RULES = [
  ...OPS.flatMap((op) => (op === 'OP-02' && V2
    ? [V(rateKey(op), `ST-PL01 ${op} ${OPNAME[op]}の 1 枚あたりの工賃`, VND(PRICE1[op]), '2026-12-01', '2026-12-16', 1),
      V(rateKey(op), `ST-PL01 ${op} ${OPNAME[op]}の 1 枚あたりの工賃（発注元が襟の仕様にステッチを足したため）`, VND('1900'), '2026-12-17', null, 2)]
    : [V(rateKey(op), `ST-PL01 ${op} ${OPNAME[op]}の 1 枚あたりの工賃`, VND(PRICE1[op]), '2026-12-01')])),
  V('floor_day', '保証の日額（出勤した日ごと）', VND('205000'), '2026-12-01'),
  V('lot_size', '裁断のロットの枚数', { amount: '600', unit: 'piece' }, '2026-12-01'),
  V('fix_days', '直しの期限（差し戻した日の翌日から数えた稼働日）', { amount: '2', unit: 'working day' }, '2026-12-01'),
  V('workdays', '稼働日の曜日（0 日曜〜6 土曜）：月曜〜土曜', '1,2,3,4,5,6', '2026-12-01'),
  V('holidays', '会社の休日', '2027-01-01', '2026-12-01'),
  ...DEFECTS.map(([code, op, label]) => V(defectKey(code), `不良の印 ${code}（${label}）の工程`, op, '2026-12-01')),
]

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Song Lam Garment の工場長・組長・QC・経理が、工程ごとの出来高の記録から縫った日の単価で工賃を出し、QC と発注元の検品の不良を、その工程を縫った工員に縫った日の単価で差し戻し、稼働日で数えた期限までに直したものは工賃を返し、出勤の日数の保証を足して、月で締めるために使う',
  sections: {
    things: ['人（番号・名前・役割）', '工員（番号・名前）', '工程（番号・名前）', '裁断のロット（番号・製品・枚数）'],
    commitments: ['月の締め（Clay の主張）'],
    facts: ['出来高の記録（日付・工員・ロット・工程・枚数）', '出勤（日・工員）', '差し戻し（ロット・不良の印・枚数・工員・出どころ）', '直したものを通す・廃棄', '締めの確定（経理）'],
    matches: ['差し戻しを、そのロットの工程を縫った工員の記録に、縫った日の新しい順に充てる'],
    norms: ['工程の単価（版つき、縫った日の版）', 'ロットの工程の合計はロットの枚数まで', '不良の印と工程の対応', '直しの期限（稼働日で 2 日、日曜と休日を数えない）', '保証の日額', '同じ工員に差し戻すのは記録した枚数まで'],
    time: ['日付と時刻は Asia/Ho_Chi_Minh', '締めの期間は暦の月', '記録は入った時刻の月に入り、縫った日はそのまま持つ'],
    intake: ['組長の出来高の CSV（Clay が取り込む）'],
    approvals: ['取り込み・工賃・差し戻しの額・締めの主張：Clay の規程', '出勤：組長', '差し戻し・通す・廃棄・工員の指定：QC', '単価の版：社長', '締めの確定：経理'],
  },
  types: [
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割')] },
    // 型の key は、ほかの型の項目の名前（worker・lot・op）と重ねない（式の中で記録自身の項目が型の一覧を隠す）
    { key: 'employee', label: '工員', kind: 'party', fields: [text('code', '番号'), text('name', '名前'), date('start', '入った日')] },
    { key: 'operation', label: '工程', kind: 'document', fields: [text('code', '工程'), text('name', '名前')] },
    { key: 'cut_lot', label: '裁断のロット', kind: 'fact', fields: [text('code', 'ロット'), text('style', '製品'), number('size', '枚数')] },
    { key: 'piece', label: '出来高の記録', kind: 'fact', fields: [text('rno', '記録の番号'), date('day', '縫った日'), text('worker', '工員'), text('lot', 'ロット'), text('op', '工程'), number('qty', '枚数'), time('at', '入った時刻'), text('month', '入った月'), money('rate', '単価'), money('amount', '工賃'), text('check', 'ロットの枚数に収まるか')] },
    { key: 'attendance', label: '出勤', kind: 'fact', fields: [date('day', '日'), text('worker', '工員'), text('by', '記録した人'), text('month', '月')] },
    { key: 'reject', label: '差し戻し', kind: 'fact', fields: [text('qno', '差し戻しの番号'), time('at', '時刻'), choice('source', '出どころ', ['QC', 'BUYER']), text('lot', 'ロット'), text('code', '不良の印'), number('qty', '枚数'), text('named', 'QC が指定した工員'), text('worker', '工員'), text('by', '記録した人'), text('op', '工程'), text('day', '日'), text('month', '月'), text('deadline', '直しの期限'), money('amount', '戻す工賃'), text('check', '差し戻せるか')] },
    { key: 'restore', label: '直したものを通す・廃棄', kind: 'fact', fields: [text('qno', '差し戻しの番号'), time('at', '時刻'), choice('kind', '種類', ['PASS', 'SCRAP']), number('qty', '枚数'), text('by', '記録した人'), text('worker', '工員'), text('day', '日'), text('month', '月'), money('amount', '返す工賃'), text('check', '通せるか')] },
    { key: 'close', label: '月の締め（Clay の主張）', kind: 'commitment', fields: [text('month', '締める月'), time('at', '時刻'), money('gross', '工賃の合計')] },
    { key: 'close_ok', label: '締めの確定（経理）', kind: 'fact', fields: [text('month', '締める月'), time('at', '時刻'), text('by', '確定した人')] },
  ],
  norms: [
    ...RULES,
    { key: 'lot_size_of', on: 'cut_lot', derive: 'size', version: 1, expr: 'int(lot_size)' },
    // 出来高の記録
    { key: 'piece_known', label: '記録は登録した工員・ロット・工程に', on: 'piece', refuse: true, version: 1, expr: 'employee.exists(w, w.code == worker) && cut_lot.exists(l, l.code == lot) && operation.exists(o, o.code == op) && qty > 0' },
    { key: 'piece_month', on: 'piece', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'piece_rate', label: '単価は縫った日（記録の日）に有効な版', on: 'piece', derive: 'rate', version: 1, expr: RATE('op') },
    { key: 'piece_amount', on: 'piece', derive: 'amount', version: 1, expr: 'rate * qty' },
    { key: 'piece_check', label: 'ロットの工程の合計は、ロットの枚数を超えない', on: 'piece', derive: 'check', refuse: true, version: 1,
      expr: `[sum([0] + piece.filter(p, p.lot == lot && p.op == op && ${BEFORE_PIECE}).map(p, p.qty))].map(s, [cut_lot.filter(l, l.code == lot)[0].size].map(n, s + qty <= n ? "OK" : lot + " " + op + " recorded " + string(s) + " + " + string(qty) + " > " + string(n))[0])[0]` },
    { key: 'piece_closed', label: '締めた月には入れない（入った時刻の月に入る）', on: 'piece', refuse: true, version: 1, expr: `!close_ok.exists(c, c.month == month && c.at < at)` },
    // 出勤
    { key: 'att_by', label: '出勤を記録するのは組長', on: 'attendance', refuse: true, version: 1, expr: BY('line leader') },
    { key: 'att_worker', label: '出勤は登録した工員', on: 'attendance', refuse: true, version: 1, expr: 'employee.exists(w, w.code == worker)' },
    { key: 'att_month', on: 'attendance', derive: 'month', version: 1, expr: MONTH('day') },
    // 差し戻し
    { key: 'rej_by', label: '差し戻しを記録するのは QC', on: 'reject', refuse: true, version: 1, expr: BY('QC') },
    { key: 'rej_known', label: '差し戻しは登録したロットに、決めた不良の印で', on: 'reject', refuse: true, version: 1, expr: `cut_lot.exists(l, l.code == lot) && (${DEFECT_OP}) != "?" && qty > 0` },
    // 主張する記録は、主張するときの一覧には入らず、当て直すときには入る。どちらでも同じ値になる形にする
    { key: 'rej_no', label: '差し戻しの番号は入った順に付く', on: 'reject', refuse: true, version: 1, expr: '!reject.exists(r, r.qno == qno && (r.at != at || r.lot != lot || r.code != code)) && qno == "QR-" + [size(reject.filter(r, r.qno < qno)) + 1].map(n, (n < 10 ? "00" : n < 100 ? "0" : "") + string(n))[0]' },
    { key: 'rej_op', label: '工程は不良の印で決まる', on: 'reject', derive: 'op', refuse: true, version: 1, expr: DEFECT_OP },
    { key: 'rej_worker', label: '工程の記録が一人の工員だけなら、その工員に決まる（二人以上なら QC が指定する）', on: 'reject', derive: 'worker', version: 1,
      expr: `has(named) ? named : op == "-" ? "-" : [${WS}].map(ws, size(ws) == 1 ? ws[0].worker : "?")[0]` },
    { key: 'rej_day', on: 'reject', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'rej_month', on: 'reject', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'rej_check', label: '差し戻す工員が決まり、その工員の記録した枚数を超えない', on: 'reject', derive: 'check', refuse: true, version: 1,
      expr: `op == "-" ? "OK" : [${WS}].map(ws, worker == "?" ? lot + " " + op + " was sewn by " + ${WLIST} + ": name the worker" : !ws.exists(p, p.worker == worker) ? worker + " has no record of " + lot + " " + op : [${WQTY('worker')}].map(n, [${PRIOR}].map(b, b + qty <= n ? "OK" : worker + " recorded " + string(n) + " of " + lot + " " + op + ", already " + string(b) + ", left " + string(n - b))[0])[0])[0]` },
    { key: 'rej_deadline', on: 'reject', derive: 'deadline', version: 1, expr: `source == "BUYER" || op == "-" ? "-" : ${DEADLINE('day')}` },
    { key: 'rej_amount', label: '戻す工賃は、その工員の記録の縫った日の単価で、新しい記録から充てる', on: 'reject', derive: 'amount', version: 1,
      expr: `op == "-" || worker == "?" ? ${rateKey('OP-01')} * 0 : 0 - sum([${rateKey('OP-01')} * 0] + ${MINE}.map(p, p.rate * (${TAKE(`(${PRIOR} + qty)`)} - ${TAKE(PRIOR)})))` },
    { key: 'rej_closed', label: '締めた月には入れない（入った時刻の月に入る）', on: 'reject', refuse: true, version: 1, expr: '!close_ok.exists(c, c.month == month && c.at < at)' },
    // 直したものを通す・廃棄
    { key: 'res_by', label: '通す・廃棄は QC だけ', on: 'restore', refuse: true, version: 1, expr: BY('QC') },
    { key: 'res_day', on: 'restore', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'res_month', on: 'restore', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'res_worker', on: 'restore', derive: 'worker', version: 1, expr: '[reject.filter(r, r.qno == qno)].map(rs, size(rs) == 0 ? "-" : rs[0].worker)[0]' },
    { key: 'res_check', label: '通す・廃棄は、QC の差し戻しの期限までに、決まっていない枚数まで', on: 'restore', derive: 'check', refuse: true, version: 1,
      expr: '[reject.filter(r, r.qno == qno)].map(rs, size(rs) == 0 ? "no " + qno : [rs[0]].map(R, R.source == "BUYER" || R.op == "-" ? qno + " is not fixed" : day > R.deadline ? qno + " deadline " + R.deadline + " passed, " + string(R.qty - sum([0] + restore.filter(x, x.qno == qno && x.at < at).map(x, x.qty))) + " final" : [R.qty - sum([0] + restore.filter(x, x.qno == qno && x.at < at).map(x, x.qty))].map(left, qty <= left ? "OK" : qno + " pending " + string(left))[0])[0])[0]' },
    { key: 'res_amount', label: '通した枚数の工賃を返す（廃棄は返さない）', on: 'restore', derive: 'amount', version: 1,
      expr: `[reject.filter(r, r.qno == qno)].map(rs, kind != "PASS" || size(rs) == 0 ? ${rateKey('OP-01')} * 0 : (0 - rs[0].amount) * qty / rs[0].qty)[0]` },
    { key: 'res_closed', label: '締めた月には入れない（入った時刻の月に入る）', on: 'restore', refuse: true, version: 1, expr: '!close_ok.exists(c, c.month == month && c.at < at)' },
    // 月の締め
    { key: 'close_ok_by', label: '締めを確定するのは経理だけ', on: 'close_ok', refuse: true, version: 1, expr: BY('accountant') },
    { key: 'close_ok_claim', label: '確定するのは Clay が主張した締め、一度だけ', on: 'close_ok', refuse: true, version: 1, expr: 'close.exists(c, c.month == month && c.at < at) && !close_ok.exists(c, c.month == month && c.at != at)' },
  ],
  allocations: [],
  intakes: [
    { key: 'pieces', label: '組長の出来高の CSV（行の鍵は記録の番号。記録の日は縫った日）', type: 'piece', columns: { rno: 'Record', day: 'Date', worker: 'Worker', lot: 'Lot', op: 'Op', qty: 'Qty', at: 'At', check: 'Check' }, row_key: ['rno'], occurred: 'day' },
  ],
  approvals: [
    { key: 'piece_confirm', label: '出来高の記録', type: 'piece', steps: [{ label: 'Clay の規程', role: 'member', ai: true }] },
    { key: 'attendance_confirm', label: '出勤', type: 'attendance', steps: [{ label: '組長', role: 'member' }] },
    { key: 'reject_confirm', label: '差し戻し', type: 'reject', steps: [{ label: 'QC', role: 'member' }] },
    { key: 'restore_confirm', label: '通す・廃棄', type: 'restore', steps: [{ label: 'QC', role: 'member' }] },
    { key: 'close_confirm', label: '月の締め', type: 'close', steps: [{ label: '経理', role: 'owner' }] },
    { key: 'close_ok_confirm', label: '締めの確定', type: 'close_ok', steps: [{ label: '経理', role: 'owner' }] },
  ],
  norm_approvals: [
    { key: 'rate_op02_approval', label: '襟付けの単価の新しい版（社長が確定する）', norm: rateKey('OP-02'), steps: [{ label: '社長', role: 'owner' }] },
  ],
  matches: [],
  closings: [],
  subjects: [
    { key: 'qno', label: '差し戻し（通す・廃棄）', type: 'reject', by: ['qno'], related: [{ type: 'restore', on: { qno: 'qno' } }] },
  ],
}

// ---- 報告
const M = MONTH('as_of')
const RES = (kind) => `sum([0] + restore.filter(x, x.qno == qno && x.kind == "${kind}" && x.day <= as_of).map(x, x.qty))`
const FIXABLE = '(source == "QC" && op != "-")'
const PAST = 'as_of > deadline'
const SUMM = (list) => `sum([${rateKey('OP-01')} * 0] + ${list}.map(x, x.amount))`
const NET = `(${SUMM(`piece.filter(x, x.worker == code && x.month == ${M})`)} + ${SUMM(`reject.filter(x, x.worker == code && x.month == ${M})`)} + ${SUMM(`restore.filter(x, x.worker == code && x.month == ${M})`)})`
const DAYS = `size(attendance.filter(a, a.worker == code && a.month == ${M}))`
const FLOOR = `(floor_day * ${DAYS})`
def.views = [
  { key: 'rejections', label: '差し戻しの一覧（Rejection list）', type: 'reject', where: 'day <= as_of',
    columns: {
      No: 'qno', Date: 'day', Source: 'source', Lot: 'lot', Op: 'op == "-" ? "" : op', Code: 'code', Worker: 'worker == "-" ? "" : worker', Qty: 'qty',
      Restored: `${FIXABLE} ? ${RES('PASS')} : 0`,
      Final: `op == "-" ? 0 : source == "BUYER" ? qty : ${PAST} ? qty - ${RES('PASS')} : ${RES('SCRAP')}`,
      Pending: `${FIXABLE} && !(${PAST}) ? qty - ${RES('PASS')} - ${RES('SCRAP')} : 0`,
      Deadline: 'deadline == "-" ? "" : deadline',
      Amount: `amount + sum([${rateKey('OP-01')} * 0] + restore.filter(x, x.qno == qno && x.day <= as_of).map(x, x.amount))`,
    },
    order: [{ column: 'No' }],
    export: { columns: ['No', 'Date', 'Source', 'Lot', 'Op', 'Code', 'Worker', 'Qty', 'Restored', 'Final', 'Pending', 'Deadline', 'Amount'].map((c) => ({ column: c })), places: 0 } },
  { key: 'statement', label: '工賃の明細（Piece wage statement。月は as_of の月）', type: 'employee',
    columns: {
      Worker: 'code', Name: 'name', Days: DAYS,
      Piece: SUMM(`piece.filter(x, x.worker == code && x.month == ${M})`),
      Reversed: SUMM(`reject.filter(x, x.worker == code && x.month == ${M})`),
      Restored: SUMM(`restore.filter(x, x.worker == code && x.month == ${M})`),
      Net_Piece: NET, Floor: FLOOR,
      Top_up: `max(${FLOOR} - max(${NET}, ${rateKey('OP-01')} * 0), ${rateKey('OP-01')} * 0)`,
      Gross: `max(${NET}, ${rateKey('OP-01')} * 0) + max(${FLOOR} - max(${NET}, ${rateKey('OP-01')} * 0), ${rateKey('OP-01')} * 0)`,
    },
    order: [{ column: 'Worker' }],
    export: { columns: ['Worker', 'Name', 'Days', 'Piece', 'Reversed', 'Restored', 'Net_Piece', 'Floor', 'Top_up', 'Gross'].map((c) => ({ column: c, name: c.replace('_', c === 'Top_up' ? '-' : ' ') })), places: 0, total: { label: 'TOTAL', column: 'Worker' } } },
  { key: 'rates', label: '工程の単価（as_of の日に有効な版）', type: 'operation', columns: { Op: 'code', Name: 'name', Rate: RATE('code') }, order: [{ column: 'Op' }] },
  { key: 'lot_ops', label: 'ロットの工程ごとの枚数', type: 'piece', columns: { Lot: 'lot', Op: 'op', Worker: 'worker', Rno: 'rno', Day: 'day', Qty: 'qty', Rate: 'rate', Amount: 'amount', Month: 'month' }, order: [{ column: 'Rno' }] },
]

const long = []
const check = (where, e) => { if (e && e.length > 2000) long.push(`${where} ${e.length}`) }
for (const n of def.norms) check(n.key, n.expr)
for (const v of def.views) { for (const [c, e] of Object.entries(v.columns)) check(`${v.key}.${c}`, e); check(`${v.key}.where`, v.where) }
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
