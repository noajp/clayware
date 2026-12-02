#!/usr/bin/env node
// S020 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 時刻はすべてジャカルタの時刻を "yyyy-MM-dd HH:mm" の文字で持ち、週は月曜の日付で呼ぶ。
// 買い取りの項目（item）は等級を付けた買い取り（BUY）と、等級の直しの打ち消し（REVERSAL）・記録し直し（CORRECTION）を
// 一つの型に持ち、規範が単価・額と入る週を埋める。前渡し（adv）・その承認（adv_ok）・現金の返済（cash）・返済の当て方（apply）、
// Clay の明細の下書き（slip）と会計の確定（pay_ok）、基準価格の案（base）と店主の確定（base_ok）、締め（close / close_ok）。
// 規範はどれも、記録の時刻（at）より前の台帳だけを読むように書き、後から読み直しても同じ値になるようにする。
// 使い方: node vessel/simulations/S020/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const IDR = (amount) => ({ amount, currency: 'IDR' })
const Q = (amount, unit) => ({ amount, unit })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const money = (key, label) => ({ key, label, type: 'money', currency: 'IDR' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })

// ---- 式の部品
const N = (q) => `double(string(${q}))`
const MONTH = (t) => `(string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()))`
const DAY = (t) => `(${MONTH(t)} + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth()))`
const PAD3 = (n) => `[${n}].map(n, (n < 10 ? "00" : n < 100 ? "0" : "") + string(n))[0]`
// 日 d を含む週の月曜（2026-01-05 は月曜）
const MON = (d) => `addDays(${d}, 0 - daysBetween("2026-01-05", ${d}) % 7)`
const ROLE = (who, roles) => `person.exists(p, p.num == ${who} && (${roles.map((r) => `p.role == "${r}"`).join(' || ')}))`
const Z = 'adv_limit * 0'
const SUM = (list, f) => `sum([${Z}] + ${list}.map(x, x.${f}))`
// 前渡し a が時刻 T までに渡してあるか（承認の要らない額は記録したとき、要る額は店主が承認したとき）
const GIVEN = (a, T) => `(${a}.amount < adv_approval ? ${a}.at <= ${T} : adv_ok.exists(o, o.no == ${a}.no && o.ok == "Y" && o.at <= ${T}))`
const PENDING = (a, T) => `(${a}.amount >= adv_approval && ${a}.at <= ${T} && !adv_ok.exists(o, o.no == ${a}.no && o.at <= ${T}))`
// 世帯 H の、時刻 T より前の前渡しの残高（渡した額 − 当てた返済）。前渡し X を除く
const BAL = (H, T, X = '""') => `(${SUM(`adv.filter(a, a.hh == ${H} && a.no != ${X} && ${GIVEN('a', T)})`, 'amount')} - ${SUM(`apply.filter(p, p.hh == ${H} && p.at < ${T})`, 'amount')})`
const PEND = (H, T, X) => SUM(`adv.filter(a, a.hh == ${H} && a.no != ${X} && a.at < ${T} && ${PENDING('a', T)})`, 'amount')

const V = (key, label, value, extra = {}) => ({ key, label, value, version: 1, valid_from: '2026-01-01', ...extra })
export const RULES = [
  V('time_zone', '日付と時刻の地域（西部インドネシア時間、UTC+7）。週は月曜 0:00〜日曜 24:00 で月曜の日付で呼ぶ', 'Asia/Jakarta'),
  V('base_share', '基準価格の案 ＝ 工場の価格 × この率（を下の単位に切り捨て）', { amount: '0.55' }),
  V('base_step', '基準価格の案を切り捨てる単位', IDR('50')),
  V('coef_a', '等級の係数 A', { amount: '1.00' }),
  V('coef_b', '等級の係数 B', { amount: '0.90' }),
  V('coef_c', '等級の係数 C', { amount: '0.75' }),
  V('bag_weight', '袋 1 つの重さ（正味 ＝ 総重量 − 袋の数 × これ）', Q('0.5', 'kg')),
  V('adv_limit', '前渡しの上限：一つの世帯の残高 ＋ 承認待ち ＋ 記録しようとする額', IDR('2000000')),
  V('adv_approval', '前渡しの承認が要る額（この額以上は店主の承認で渡す）', IDR('1000000')),
  V('offset_share', '差し引きの率：世帯の週の買い取りの和に掛ける', { amount: '0.30' }),
  V('offset_step', '差し引きを切り捨てる単位', IDR('1000')),
]

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】UD Rengas Lestari Pijoan の店主・買い付け係・検査員・会計が、小農の世帯から買い取ったゴムの塊を計量と等級で値付けし、世帯に渡した前渡し金を週の支払いから決まりどおりに差し引いて、世帯ごと・週ごとの支払いの明細を出し、週で締めるために使う',
  sections: {
    things: ['人（番号・名前・役割）', '世帯（支払いの方法）', '売り手（一つの世帯に属する）'],
    commitments: ['基準価格の案（Clay の主張）', '前渡し', '返済の当て方（Clay の主張）', '支払いの明細（Clay の下書き）', '週の締め（Clay の主張）'],
    facts: ['工場の価格', '計量', '等級を付けた買い取り・等級の直し', '前渡しの承認・断り（店主）', '現金の返済の受け取り（会計）', '基準価格の確定（店主）', '明細の確定（会計）', '締めの確定（店主）'],
    matches: ['返済を、世帯の残っている前渡しに、渡した日の古いものから順に当てる'],
    norms: ['基準価格の案（率と切り捨て）', '等級の係数と単価・額', '袋の重さ', '前渡しの上限と承認が要る額', '差し引きの率と切り捨て', '項目の入る週'],
    time: ['日付と時刻は Asia/Jakarta', '週は月曜 0:00〜日曜 24:00', '項目は項目の日の週。決まった時刻にその週の明細が確定しているか締めてあれば、どちらでもない最も早い週'],
    intake: ['秤の計量の CSV（集荷場ごと、行の鍵は計量の番号）', '工場の価格（毎週月曜 6:00、行の鍵は週）'],
    approvals: ['取り込み・基準価格の案・単価と額・差し引きと返済の当て方・明細の下書き・締めの主張：Clay の規範', '等級：検査員（検査主任を含む）', '等級の直し：検査主任', '前渡しの記録：買い付け係', '前渡しの承認・基準価格の確定・締めの確定：店主', '現金の返済の受け取り・明細の確定：会計'],
  },
  types: [
    { key: 'person', label: '店の人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割（OW 店主・FB 買い付け係・GR0 検査主任・GR 検査員・KS 会計）')] },
    { key: 'household', label: '世帯', kind: 'party', fields: [text('code', '番号'), text('name', '名前'), choice('pay', '支払いの方法', ['TRANSFER', 'CASH'])] },
    { key: 'seller', label: '売り手', kind: 'party', fields: [text('code', '番号'), text('name', '名前'), text('hh', '世帯')] },
    { key: 'fprice', label: '工場の価格（乾いたゴム 1 kg あたりの買い値）', kind: 'fact', fields: [text('week', '週'), money('price', '工場の価格')] },
    { key: 'base', label: '基準価格の案（Clay の主張）', kind: 'commitment', fields: [text('week', '週'), text('at', '時刻'), money('price', '基準価格'), text('check', '案を出せるか')] },
    { key: 'base_ok', label: '基準価格の確定（店主）', kind: 'fact', fields: [text('week', '週'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
    { key: 'weigh', label: '計量', kind: 'fact', fields: [text('no', '計量の番号'), text('site', '集荷場'), text('seller', '売り手'), text('time', '時刻'), number('gross', '総重量（kg）'), number('bags', '袋の数'), number('net', '正味（kg）'), text('day', '計量の日'), text('wk', '週')] },
    { key: 'item', label: '買い取りの項目（等級を付けた買い取り・等級の直しの打ち消しと記録し直し）', kind: 'fact', fields: [
      text('no', '計量の番号'), choice('kind', '種類', ['BUY', 'REVERSAL', 'CORRECTION']), choice('grade', '等級', ['A', 'B', 'C']), text('at', '時刻'), text('by', '操作した人'),
      text('sl', '売り手'), text('hh', '世帯'), text('day', '項目の日'), text('wk', '計量の日の週'), text('tm', '計量の時刻'), number('ko', '同じ計量の中の順'),
      number('net', '正味（kg、打ち消しは負）'), money('rate', '単価'), money('amount', '額'), text('sw', '入る週'), text('check', '付けられるか')] },
    { key: 'adv', label: '前渡し', kind: 'commitment', fields: [text('no', '前渡しの番号'), text('hh', '世帯'), money('amount', '額'), text('day', '渡した日（承認が要るものは記録した日）'), text('at', '時刻'), text('by', '記録した人'), text('check', '記録できるか')] },
    { key: 'adv_ok', label: '前渡しの承認・断り（店主）', kind: 'fact', fields: [text('no', '前渡しの番号'), choice('ok', '承認（Y）か断り（N）', ['Y', 'N']), text('at', '時刻'), text('by', '店主'), text('check', '決められるか')] },
    { key: 'cash', label: '現金の返済の受け取り（会計）', kind: 'fact', fields: [text('no', '受け取りの番号'), text('hh', '世帯'), money('amount', '額'), text('at', '時刻'), text('by', '受け取った人'), text('check', '受け取れるか')] },
    { key: 'apply', label: '返済の当て方（Clay の主張。一つの返済が二つの前渡しに当たれば 2 行）', kind: 'commitment', fields: [text('hh', '世帯'), choice('kind', '返済の種類', ['OFFSET', 'CASH']), text('ref', '明細の週か受け取りの番号'), text('adv_no', '前渡し'), money('amount', '当てた額'), text('at', '時刻'), money('due', '決まりどおりに当てる額'), text('check', '当て方が決まりどおりか')] },
    { key: 'slip', label: '支払いの明細（Clay の下書き）', kind: 'commitment', fields: [text('hh', '世帯'), text('week', '週'), text('at', '時刻'), money('purchase', 'PURCHASE'), money('bal', '下書きの時点の前渡しの残高'), money('offset', 'OFFSET'), money('pay', 'PAY'), text('check', '明細を作れるか')] },
    { key: 'pay_ok', label: '明細の確定（会計）', kind: 'fact', fields: [text('hh', '世帯'), text('week', '週'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
    { key: 'close', label: '週の締め（Clay の主張）', kind: 'commitment', fields: [text('week', '週'), text('at', '時刻')] },
    { key: 'close_ok', label: '週の締めの確定（店主）', kind: 'fact', fields: [text('week', '週'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
  ],
}

// ---- 基準価格
const baseNorms = [
  { key: 'bp_price', label: '基準価格の案 ＝ 工場の価格 × 55% を 50 IDR 単位に切り捨て', on: 'base', derive: 'price', version: 1,
    expr: `[fprice.filter(f, f.week == week)].map(fs, size(fs) == 0 ? ${Z} : floorTo(fs[0].price * base_share, base_step))[0]` },
  { key: 'bp_check', label: '案は工場の価格が入った週に一度', on: 'base', derive: 'check', refuse: true, version: 1,
    expr: '!fprice.exists(f, f.week == week) ? "no factory price for the week of " + week : base.exists(b, b.week == week && b.at != at) ? "the week of " + week + " already has a proposal" : "OK"' },
  { key: 'bo_check', label: '基準価格を確定するのは店主だけ、案のある週を一度だけ', on: 'base_ok', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['OW'])} ? "only the owner (OW) confirms the base price, not " + by : !base.exists(b, b.week == week && b.at <= at) ? "no base price proposed for the week of " + week : base_ok.exists(b, b.week == week && b.at != at) ? "the base price of the week of " + week + " is already confirmed" : "OK"` },
]

// ---- 計量
const weighNorms = [
  { key: 'wg_net', label: '正味 ＝ 総重量 − 袋の数 × 0.5 kg', on: 'weigh', derive: 'net', version: 1, expr: `gross - bags * ${N('bag_weight')}` },
  { key: 'wg_day', on: 'weigh', derive: 'day', version: 1, expr: DAY('time') },
  { key: 'wg_wk', label: '計量の日を含む週（月曜）', on: 'weigh', derive: 'wk', version: 1, expr: MON('day') },
]

// ---- 買い取りの項目
const W = 'weigh.filter(w, w.no == no)'
const WF = (f, dflt = '"-"') => `[${W}].map(ws, size(ws) == 0 ? ${dflt} : ws[0].${f})[0]`
const BASE_OF = (wk) => `base.filter(b, b.week == ${wk} && base_ok.exists(o, o.week == ${wk}))`
const COEF = '(grade == "A" ? coef_a : grade == "B" ? coef_b : coef_c)'
// 項目が入る週：計量の日の週から、決まった時刻にその世帯の明細が確定しておらず、締めてもいない最も早い週
const SW = `[[wk, addDays(wk, 7), addDays(wk, 14), addDays(wk, 21), addDays(wk, 28)].filter(x, !pay_ok.exists(p, p.hh == hh && p.week == x && p.at < at) && !close_ok.exists(c, c.week == x && c.at < at))].map(l, size(l) == 0 ? "-" : l[0])[0]`
// この計量で、今の等級を残している項目（BUY か CORRECTION）の数 − 打ち消しの数（この記録を除く）
const LIVE = 'size(item.filter(i, i.no == no && i.at < at && (i.kind == "BUY" || i.kind == "CORRECTION"))) - size(item.filter(i, i.no == no && i.at < at && i.kind == "REVERSAL"))'
const CUR_GRADE = '[item.filter(i, i.no == no && i.at < at && (i.kind == "BUY" || i.kind == "CORRECTION"))].map(l, l.filter(i, !l.exists(j, j.at > i.at)))[0].map(i, i.grade)'
const itemNorms = [
  { key: 'it_seller', on: 'item', derive: 'sl', version: 1, expr: WF('seller') },
  { key: 'it_hh', label: '世帯は売り手の世帯（登録していない売り手は "-"）', on: 'item', derive: 'hh', version: 1, expr: '[seller.filter(s, s.code == sl)].map(ss, size(ss) == 0 ? "-" : ss[0].hh)[0]' },
  { key: 'it_day', label: '項目の日は計量の日（打ち消しと記録し直しも元の計量の日）', on: 'item', derive: 'day', version: 1, expr: WF('day') },
  { key: 'it_wk', on: 'item', derive: 'wk', version: 1, expr: WF('wk') },
  { key: 'it_tm', on: 'item', derive: 'tm', version: 1, expr: WF('time') },
  { key: 'it_ko', label: '同じ計量なら買い取り、打ち消し、記録し直しの順', on: 'item', derive: 'ko', version: 1, expr: 'kind == "BUY" ? 0 : kind == "REVERSAL" ? 1 : 2' },
  { key: 'it_net', label: '正味（打ち消しは負）', on: 'item', derive: 'net', version: 1, expr: `kind == "REVERSAL" ? 0 - ${WF('net', '0')} : ${WF('net', '0')}` },
  { key: 'it_rate', label: '単価 ＝ 計量の日を含む週の基準価格 × 等級の係数を 1 IDR に四捨五入（等級を付けた日や支払いの週の版ではない）', on: 'item', derive: 'rate', version: 1,
    expr: `[${BASE_OF('wk')}].map(bs, size(bs) == 0 ? ${Z} : round(bs[0].price * ${COEF}, 0))[0]` },
  { key: 'it_amount', label: '額 ＝ 正味 × 単価を 1 IDR に四捨五入', on: 'item', derive: 'amount', version: 1, expr: 'round(rate * net, 0)' },
  { key: 'it_sw', label: '入る週', on: 'item', derive: 'sw', version: 1, expr: SW },
  { key: 'it_check', label: '等級は検査員（検査主任を含む）が、登録した売り手の、基準価格が確定した週の計量に一度だけ付ける。直しは検査主任だけで、打ち消しと記録し直しの 2 行', on: 'item', derive: 'check', refuse: true, version: 1,
    expr: `!weigh.exists(w, w.no == no) ? "no weighing " + no : kind == "BUY" ? (!${ROLE('by', ['GR', 'GR0'])} ? "only an inspector grades, not " + by : hh == "-" ? sl + " is not a registered seller" : !base_ok.exists(o, o.week == wk && o.at <= at) ? "no confirmed base price for the week of " + wk : item.exists(i, i.no == no && i.kind == "BUY" && i.at != at) ? no + " is already graded" : "OK")`
      + ` : !${ROLE('by', ['GR0'])} ? "only the head inspector (GR0) corrects a grade, not " + by`
      + ` : kind == "REVERSAL" ? (${LIVE} != 1 ? no + " has no grade to reverse" : !${CUR_GRADE}.exists(g, g == grade) ? no + " is graded " + ${CUR_GRADE}[0] + ", not " + grade : "OK")`
      + ` : !item.exists(i, i.no == no && i.kind == "REVERSAL" && i.at == at) ? "a correction follows the reversal of " + no + " at the same time" : "OK"` },
]

// ---- 前渡しと返済
const ADV = (x) => `adv.filter(a, a.no == ${x})`
const OLDER = (o, d, n) => `(${o}.day < ${d} || (${o}.day == ${d} && ${o}.no < ${n}))`
const REPAID_BEFORE = (a, T, kind, ref) => SUM(`apply.filter(p, p.adv_no == ${a} && (p.at < ${T} || (p.kind == ${kind} && p.ref == ${ref})))`, 'amount')
const REPAY_TOTAL = `(kind == "CASH" ? ${SUM('cash.filter(c, c.no == ref && c.hh == hh)', 'amount')} : ${SUM('slip.filter(s, s.hh == hh && s.week == ref && pay_ok.exists(p, p.hh == hh && p.week == ref && p.at <= at))', 'offset')})`
const REPAY_LEFT = `(${REPAY_TOTAL} - ${SUM('apply.filter(p, p.hh == hh && p.kind == kind && p.ref == ref && p.adv_no != adv_no)', 'amount')})`
const advNorms = [
  { key: 'ad_check', label: '前渡しは買い付け係が記録する。記録しようとする額 ＋ 世帯の残高 ＋ 承認待ちが 2,000,000 IDR を超えれば断る', on: 'adv', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['FB'])} ? "only a field buyer (FB) records an advance, not " + by : !household.exists(h, h.code == hh) ? "no household " + hh : amount <= ${Z} ? "the amount must be more than 0" : ${BAL('hh', 'at', 'no')} + ${PEND('hh', 'at', 'no')} + amount > adv_limit ? hh + " balance " + string(${BAL('hh', 'at', 'no')}) + " + pending " + string(${PEND('hh', 'at', 'no')}) + " + " + string(amount) + " is over the limit " + string(adv_limit) : "OK"` },
  { key: 'ad_no', label: '前渡しの番号 ADV-… は入った順に付く（断られた操作には付かない）', on: 'adv', refuse: true, version: 1,
    expr: `!adv.exists(a, a.no == no && a.at != at) && no == "ADV-" + ${PAD3('size(adv.filter(a, a.no < no)) + 1')}` },
  { key: 'ao_check', label: '前渡しを承認するか断るのは店主だけ、承認が要る承認待ちの前渡しに一度だけ', on: 'adv_ok', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['OW'])} ? "only the owner (OW) approves an advance, not " + by : [${ADV('no')}].map(xs, size(xs) == 0 ? "no advance " + no : xs[0].amount < adv_approval ? no + " needs no approval" : adv_ok.exists(o, o.no == no && o.at != at) ? no + " is already decided" : "OK")[0]` },
  { key: 'cs_check', label: '現金の返済を受け取るのは会計だけ、世帯の残高まで', on: 'cash', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['KS'])} ? "only the cashier (KS) takes a repayment, not " + by : amount <= ${Z} ? "the amount must be more than 0" : amount > ${BAL('hh', 'at')} ? hh + " owes " + string(${BAL('hh', 'at')}) + ", less than " + string(amount) : "OK"` },
  { key: 'cs_no', label: '受け取りの番号 RC-… は入った順に付く', on: 'cash', refuse: true, version: 1,
    expr: `!cash.exists(c, c.no == no && c.at != at) && no == "RC-" + ${PAD3('size(cash.filter(c, c.no < no)) + 1')}` },
  { key: 'ap_due', label: '当てる額 ＝ min（その前渡しの残り、その返済の残り）', on: 'apply', derive: 'due', version: 1,
    expr: `[${ADV('adv_no')}].map(xs, size(xs) == 0 ? ${Z} : min(xs[0].amount - ${REPAID_BEFORE('adv_no', 'at', 'kind', 'ref')}, ${REPAY_LEFT}))[0]` },
  { key: 'ap_check', label: '返済は、その世帯の残っている前渡しのうち、渡した日の古いものから順に当てる（同じ日なら番号の順）。差し引きは明細が確定してから', on: 'apply', derive: 'check', refuse: true, version: 1,
    expr: `[${ADV('adv_no')}].map(xs, size(xs) == 0 || xs[0].hh != hh || !${GIVEN('xs[0]', 'at')} ? adv_no + " is not a given advance of " + hh`
      + ` : ${REPAY_TOTAL} <= ${Z} ? "no " + kind + " " + ref + " of " + hh + " to apply"`
      + ` : adv.exists(o, o.hh == hh && o.no != adv_no && ${OLDER('o', 'xs[0].day', 'adv_no')} && ${GIVEN('o', 'at')} && o.amount > ${REPAID_BEFORE('o.no', 'at', 'kind', 'ref')}) ? "an older advance of " + hh + " is still open"`
      + ` : amount != due ? "apply " + string(due) + " to " + adv_no + ", not " + string(amount) : "OK")[0]` },
]

// ---- 明細・確定・締め
const ITEMS = 'item.filter(i, i.hh == hh && i.sw == week && i.at < at)'
const slipNorms = [
  { key: 'sl_purchase', label: 'PURCHASE ＝ その世帯のその週に入った項目の額の和', on: 'slip', derive: 'purchase', version: 1, expr: SUM(ITEMS, 'amount') },
  { key: 'sl_bal', label: '下書きの時点の前渡しの残高', on: 'slip', derive: 'bal', version: 1, expr: BAL('hh', 'at') },
  { key: 'sl_offset', label: 'OFFSET ＝ min（残高、PURCHASE × 30% を 1,000 IDR 単位に切り捨て）。PURCHASE が 0 以下なら 0。世帯で一つ', on: 'slip', derive: 'offset', version: 1,
    expr: `purchase <= ${Z} ? ${Z} : min(bal, floorTo(purchase * offset_share, offset_step))` },
  { key: 'sl_pay', label: 'PAY ＝ PURCHASE − OFFSET', on: 'slip', derive: 'pay', version: 1, expr: 'purchase - offset' },
  { key: 'sl_check', label: '明細は世帯ごと・週ごとに一つ、その週に入る項目がある世帯だけ', on: 'slip', derive: 'check', refuse: true, version: 1,
    expr: `!household.exists(h, h.code == hh) ? "no household " + hh : size(${ITEMS}) == 0 ? hh + " has nothing in the week of " + week : slip.exists(s, s.hh == hh && s.week == week && s.at != at) ? hh + " already has a slip for the week of " + week : "OK"` },
  { key: 'po_check', label: '明細を確定するのは会計だけ、下書きのある明細を一度だけ', on: 'pay_ok', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['KS'])} ? "only the cashier (KS) confirms a slip, not " + by : !slip.exists(s, s.hh == hh && s.week == week && s.at <= at) ? "no slip of " + hh + " for the week of " + week : pay_ok.exists(p, p.hh == hh && p.week == week && p.at != at) ? "the slip of " + hh + " for the week of " + week + " is already confirmed" : "OK"` },
  { key: 'co_check', label: '週の締めを確定するのは店主だけ、Clay が主張した週を一度だけ', on: 'close_ok', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', ['OW'])} ? "only the owner (OW) confirms a close, not " + by : !close.exists(c, c.week == week && c.at <= at) ? "no close claimed for the week of " + week : close_ok.exists(c, c.week == week && c.at != at) ? "the week of " + week + " is already closed" : "OK"` },
]

def.norms = [...RULES, ...baseNorms, ...weighNorms, ...itemNorms, ...advNorms, ...slipNorms]
def.allocations = []
def.intakes = [
  { key: 'scale', label: '秤の計量の CSV（集荷場ごと。行の鍵は計量の番号）', type: 'weigh', columns: { no: 'No', site: 'Site', seller: 'Seller', time: 'Time', gross: 'Gross', bags: 'Bags' }, row_key: ['no'] },
  { key: 'factory', label: '工場の価格（毎週月曜 6:00。行の鍵は週）', type: 'fprice', columns: { week: 'Week', price: 'Price' }, row_key: ['week'] },
]
def.approvals = [
  { key: 'base_confirm', label: '基準価格の確定', type: 'base', steps: [{ label: '店主', role: 'owner' }] },
  { key: 'adv_confirm', label: '前渡しの承認', type: 'adv', steps: [{ label: '店主', role: 'owner' }] },
  { key: 'slip_confirm', label: '支払いの明細の確定', type: 'slip', steps: [{ label: '会計', role: 'owner' }] },
  { key: 'close_confirm', label: '週の締め', type: 'close', steps: [{ label: '店主', role: 'owner' }] },
]
def.norm_approvals = []
def.matches = []
def.closings = []
def.subjects = [
  { key: 'tw', label: '計量（等級・打ち消し・記録し直し）', type: 'weigh', by: ['no'], related: [{ type: 'item', on: { no: 'no' } }] },
]

// ---- 報告
const HH = (f) => `[household.filter(h, h.code == p_hh)].map(hs, size(hs) == 0 ? "-" : hs[0].${f})[0]`
const SLIP_COLS = ['No', 'Date', 'Seller', 'Kind', 'Kg', 'Grade', 'Rate', 'Amount']
const OFF = 'max(rows.map(r, r.Off))'
// 前渡しの台帳：時刻 p_at の時点で
const A_REPAID = SUM('apply.filter(p, p.adv_no == no && p.at <= p_at)', 'amount')
const A_STATUS = `adv_ok.exists(o, o.no == no && o.ok == "N" && o.at <= p_at) ? "REJECTED" : !${GIVEN('self', 'p_at')} ? "PENDING" : ${A_REPAID} >= amount ? "PAID_OFF" : "OPEN"`.replaceAll('self.', '')
def.views = [
  { key: 'slip', label: '支払いの明細（Slip）。世帯と週を指定する', type: 'item',
    params: [{ key: 'p_hh', label: '世帯', type: 'text' }, { key: 'p_week', label: '週（月曜）', type: 'day' }],
    where: 'hh == p_hh && sw == p_week',
    columns: { No: 'no', Date: 'day', Seller: 'sl', Kind: 'kind', Kg: 'net', Grade: 'grade', Rate: 'rate', Amount: 'amount', T: 'tm', K: 'ko',
      Off: `[slip.filter(s, s.hh == p_hh && s.week == p_week)].map(ss, size(ss) == 0 ? ${Z} : ss[0].offset)[0]` },
    order: [{ column: 'T' }, { column: 'No' }, { column: 'K' }],
    export: {
      columns: SLIP_COLS.map((c) => ({ column: c })),
      before: [
        { label: 'Household', column: 'No', values: { Date: 'p_hh' } },
        { label: 'Name', column: 'No', values: { Date: HH('name') } },
        { label: 'Payment', column: 'No', values: { Date: HH('pay') } },
      ],
      after: [
        { label: 'PURCHASE', column: 'No', values: { Amount: `sum([${Z}] + rows.map(r, r.Amount))` } },
        { label: 'OFFSET', column: 'No', values: { Amount: `${Z} - ${OFF}` } },
        { label: 'PAY', column: 'No', values: { Amount: `sum([${Z}] + rows.map(r, r.Amount)) - ${OFF}` } },
      ],
    } },
  { key: 'advances', label: '前渡しの台帳（Advances）の前渡しの表。世帯と時刻を指定する', type: 'adv',
    params: [{ key: 'p_hh', label: '世帯', type: 'text' }, { key: 'p_at', label: '時刻（yyyy-MM-dd HH:mm）', type: 'text' }],
    where: 'hh == p_hh && at <= p_at',
    columns: { Advance: 'no', Date: 'day', Amount: 'amount', Status: A_STATUS, Repaid: A_REPAID,
      Balance: `adv_ok.exists(o, o.no == no && o.ok == "N" && o.at <= p_at) || !${GIVEN('self', 'p_at')} ? ${Z} : amount - ${A_REPAID}`.replaceAll('self.', '') },
    order: [{ column: 'Date' }, { column: 'Advance' }],
    export: {
      columns: ['Advance', 'Date', 'Amount', 'Status', 'Repaid', 'Balance'].map((c) => ({ column: c })),
      before: [
        { label: 'Household', column: 'Advance', values: { Date: 'p_hh' } },
        { label: 'Name', column: 'Advance', values: { Date: HH('name') } },
      ],
      after: [{ label: 'TOTAL', column: 'Advance', values: { Balance: `sum([${Z}] + rows.map(r, r.Balance))` } }],
    } },
  { key: 'repayments', label: '前渡しの台帳（Advances）の返済の表。世帯と時刻を指定する', type: 'apply',
    params: [{ key: 'p_hh', label: '世帯', type: 'text' }, { key: 'p_at', label: '時刻（yyyy-MM-dd HH:mm）', type: 'text' }],
    where: 'hh == p_hh && at <= p_at',
    columns: { Date: DAY('at'), Kind: 'kind', Ref: 'ref', Advance: 'adv_no', Amount: 'amount', At: 'at' },
    order: [{ column: 'At' }],
    export: { columns: ['Date', 'Kind', 'Ref', 'Advance', 'Amount'].map((c) => ({ column: c })) } },
  { key: 'weighs', label: '計量と等級（確かめるため）', type: 'weigh',
    columns: { No: 'no', Site: 'site', Seller: 'seller', Day: 'day', Net: 'net',
      Grade: '[[item.filter(i, i.no == no && (i.kind == "BUY" || i.kind == "CORRECTION"))].map(l, l.filter(i, !l.exists(j, j.at > i.at)))[0].map(i, i.grade)].map(g, size(g) == 0 ? "" : g[0])[0]' },
    order: [{ column: 'No' }] },
  { key: 'items', label: '買い取りの項目（確かめるため）', type: 'item',
    columns: { No: 'no', Kind: 'kind', Grade: 'grade', At: 'at', By: 'by', Hh: 'hh', Day: 'day', Kg: 'net', Rate: 'rate', Amount: 'amount', Week: 'sw' },
    order: [{ column: 'At' }, { column: 'No' }] },
  { key: 'slips', label: '支払いの明細の下書き（確かめるため）', type: 'slip',
    columns: { Hh: 'hh', Week: 'week', At: 'at', Purchase: 'purchase', Balance: 'bal', Offset: 'offset', Pay: 'pay',
      Confirmed: 'pay_ok.exists(p, p.hh == hh && p.week == week) ? "Y" : ""' },
    order: [{ column: 'Week' }, { column: 'Hh' }] },
  { key: 'balances', label: '世帯ごとの前渡しの残高（今の台帳）', type: 'household',
    columns: { Hh: 'code', Balance: BAL('code', '"9999"'), Pending: PEND('code', '"9999"', '""') },
    order: [{ column: 'Hh' }] },
]

const long = []
const check = (where, e) => { if (e && e.length > 2000) long.push(`${where} ${e.length}`) }
for (const n of def.norms) check(n.key, n.expr)
for (const v of def.views) { for (const [c, e] of Object.entries(v.columns)) check(`${v.key}.${c}`, e); check(`${v.key}.where`, v.where); for (const r of [...(v.export?.before ?? []), ...(v.export?.after ?? [])]) for (const [c, e] of Object.entries(r.values)) check(`${v.key}.row.${r.label}.${c}`, e) }
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
