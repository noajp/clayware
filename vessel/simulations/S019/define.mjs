#!/usr/bin/env node
// S019 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 時刻はすべてストックホルムの時刻を "yyyy-MM-dd HH:mm" の文字で持ち、長さと曜日は 2026-01-05（月曜）0:00 からの分で数える。
// 予約（booking）は I-01 の研究者の予約・I-02 の割り当てと渡しで Clay が作る予約・予約のない利用に機器責任者が研究費を
// 付けた記録（src LOG）の 3 つを一つの型に持ち、請求の項目（種類・量・単価・額・入る月）を規範が埋める。
// I-02 は申し込み（request）・Clay の割り当ての案（plan。枠の日ごとに 1 行）・機器責任者の確定（alloc_ok）・手放し（release）。
// 器の式に名前付きの関数がないので、同じ式を JS で組み立てて書き出す。
// 使い方: node vessel/simulations/S019/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SEK = (amount) => ({ amount, currency: 'SEK' })
const Q = (amount, unit) => ({ amount, unit })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const money = (key, label) => ({ key, label, type: 'money', currency: 'SEK' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })

// ---- 式の部品
// 2026-01-05（月曜）0:00 からの分。曜日は (分 % 10080) / 1440、0 が月曜
const E = (t) => `int(string(minutesBetween("2026-01-05 00:00", ${t})))`
const N = (q) => `double(string(${q}))`
const MONTH = (t) => `(string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()))`
const DAY = (t) => `(${MONTH(t)} + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth()))`
const PAD3 = (n) => `[${n}].map(n, (n < 10 ? "00" : n < 100 ? "0" : "") + string(n))[0]`
const PAD2 = (n) => `[${n}].map(n, (n < 10 ? "0" : "") + string(n))[0]`
// 分を時間の 2 桁で書く（15 分の倍数）
const H2 = (m) => `[int(round(${m} * 5 / 3, 0))].map(c, string(int(c / 100)) + "." + (c % 100 < 10 ? "0" : "") + string(c % 100))[0]`
const MON = (d) => `addDays(${d}, 0 - daysBetween("2026-01-05", ${d}) % 7)`
const PERSON = (who) => `person.filter(p, p.num == ${who})`
const ROLE = (who, role) => `person.exists(p, p.num == ${who} && p.role == "${role}")`
const CANCELLED = (b) => `cancel.exists(c, c.no == ${b}.no)`
const EARLY_RELEASED = (b) => `release.exists(r, r.no == ${b}.no && r.late == "N")`
const CEIL = (m, step) => `(0 - floorTo(0 - ${m}, ${step}))`
// 研究費 P が研究室 L のもので、日 D に有効か（理由の文字、よければ "OK"）
const PROJ_OK = (P, L, D) => `[project.filter(x, x.code == ${P})].map(ps, size(ps) == 0 ? "no project " + ${P} : ps[0].lab != ${L} ? ${P} + " is not a project of " + ${L} : ps[0].from > ${D} || ps[0].to < ${D} ? ${P} + " is valid " + ps[0].from + " to " + ps[0].to + ", not on " + ${D} : "OK")[0]`

const V = (key, label, value, extra = {}) => ({ key, label, value, version: 1, valid_from: '2026-01-01', ...extra })
export const RULES = [
  V('time_zone', '日付と時刻の地域（この試験の期間はすべて UTC+1）', 'Europe/Stockholm'),
  V('rate_i01_intern', 'I-01 共焦点顕微鏡の単価（1 h あたり）・INTERN', SEK('450.00'), { valid_to: '2026-12-31' }),
  { ...V('rate_i01_intern', 'I-01 共焦点顕微鏡の単価（1 h あたり）・INTERN', SEK('480.00'), { valid_from: '2027-01-01' }), version: 2 },
  V('rate_i01_extern', 'I-01 共焦点顕微鏡の単価（1 h あたり）・EXTERN', SEK('1350.00'), { valid_to: '2026-12-31' }),
  { ...V('rate_i01_extern', 'I-01 共焦点顕微鏡の単価（1 h あたり）・EXTERN', SEK('1440.00'), { valid_from: '2027-01-01' }), version: 2 },
  V('rate_i02_intern', 'I-02 クライオ電子顕微鏡の単価（1 枠あたり）・INTERN', SEK('9000.00')),
  V('rate_i02_extern', 'I-02 クライオ電子顕微鏡の単価（1 枠あたり）・EXTERN', SEK('27000.00')),
  V('vat_extern', '付加価値税の率（EXTERN の請求書だけ。明細の和に掛けてエーレに四捨五入、合計はクローナに四捨五入）', { amount: '0.25' }),
  V('day_cap', '昼の時間の上限：研究室ごと・週（月曜 0:00〜日曜 24:00）の I-01 の予約の昼の時間の和', Q('6.00', 'h')),
  V('day_from', '昼の時間の始まり（平日）', Q('8', 'h')),
  V('day_to', '昼の時間の終わり（平日）', Q('17', 'h')),
  V('closed_days', '施設が閉まる日（昼の時間に数えない）', '2026-12-24,2026-12-25,2026-12-31,2027-01-01,2027-01-06'),
  V('slot_step', 'I-01 の枠の刻み', Q('30', 'min')),
  V('horizon', '予約できるのは、予約する時刻からこの長さ以内に始まるもの', Q('336', 'h')),
  V('late_cancel', '取り消しの境：始まりのこの長さ前を切ってからの取り消しは請求する（LATE_CANCEL）', Q('24', 'h')),
  V('late_cancel_share', '遅い取り消しで請求する予約の長さの割合', { amount: '0.50' }),
  V('late_release', '手放しの境：枠の始まりのこの長さ前を切ってから手放した枠は全額を請求し、待ちの列に回さない（LATE_RELEASE）', Q('72', 'h')),
  V('grace', 'ログを予約に付ける幅：ログオンが［予約の始まり − この長さ、予約の終わり）に入れば付く', Q('15', 'min')),
  V('round_step', '使った時間を切り上げる単位', Q('15', 'min')),
  V('block_start', 'I-02 の枠の始まり（翌日の同じ時刻まで）', '09:00'),
  V('req_deadline_days', 'I-02 の申し込みの締め切り：次の週の月曜のこの日数前（木曜）', { amount: '4' }),
  V('req_deadline_time', 'I-02 の申し込みの締め切りの時刻', '12:00'),
  V('req_per_week', 'I-02 の申し込み：一つの研究室が一つの週の枠に出せる数', { amount: '2' }),
  V('blocks_per_week', 'I-02 の割り当て：一つの研究室に一つの週で割り当てる枠の数の上限', { amount: '2' }),
  V('recent_days', '「最近の数」を数える期間：その週の月曜 0:00 より前のこの日数', { amount: '28' }),
  V('close_claim_at', '締めの主張：翌月の最初の稼働日（施設が閉まる日と土日を除く）のこの時刻', '08:00'),
]

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Kärnfaciliteten för bildanalys och strukturbiologi の施設長・機器責任者・事務と、学内外の研究室の研究者が、共用の機器の予約の枠を決まりどおりに取り合い、使った時間をログで確かめて、研究費ごと・月ごとに利用料を請求し、月で締めるために使う',
  sections: {
    things: ['人（番号・名前・役割・研究室・受け持つ機器）', '研究室（区分 INTERN / EXTERN）', '研究費（研究室・有効期間）', '使える人（研究者 × 機器）'],
    commitments: ['予約（研究者の予約、割り当てと渡しの予約）', 'I-02 の割り当ての案（Clay の主張）', '月の締め（Clay の主張）'],
    facts: ['機器のログ（ログオン・ログオフ）', '取り消し', 'I-02 の申し込み', '割り当ての確定（I-02 の機器責任者）', '手放し', '予約のない利用に研究費を付ける（機器責任者）', '期首の割り当ての記録', '締めの確定（施設長）'],
    matches: ['ログを、同じ研究者・同じ機器の、ログオンが［始まり − 15 分、終わり）に入る予約に付ける'],
    norms: ['刻み・予約できる期間・重なり・使える人・研究費・昼の時間の上限', '取り消しと手放しの境と請求', '請求の量と単価（項目の日の版）', '割り当ての決め方（最近の数）', '付加価値税（EXTERN）と丸め'],
    time: ['日付と時刻は Europe/Stockholm', '昼の時間は平日の 8:00〜17:00、施設が閉まる日を除く', '締めの期間は暦の月。項目が決まった時刻にその月が締めてあれば次の月に入る'],
    intake: ['機器のログの CSV（毎日 23:00、行の鍵はログの番号）'],
    approvals: ['ログの取り込み・上限・重なり・単価・量・額・割り当ての案・請求書の下書き・締めの主張：Clay の規範', '予約・取り消し・申し込み・手放し：研究者', '割り当ての確定：I-02 の機器責任者', '予約のない利用に研究費を付ける：その機器の機器責任者', '締めの確定：施設長'],
  },
  types: [
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割（FS 施設長・IA 機器責任者・EK 事務・R 研究者）'), text('lab', '研究室（研究者）'), text('instr', '受け持つ機器（機器責任者）')] },
    { key: 'labs', label: '研究室', kind: 'party', fields: [text('code', '番号'), text('name', '名前'), choice('cls', '区分', ['INTERN', 'EXTERN'])] },
    { key: 'project', label: '研究費', kind: 'document', fields: [text('code', '番号'), text('lab', '研究室'), text('from', '初日'), text('to', '終わりの日（含む）'), text('ref', '大学の研究費の番号か発注番号')] },
    { key: 'access', label: '使える人', kind: 'document', fields: [text('user', '研究者'), text('instr', '機器')] },
    { key: 'prior', label: '期首の割り当ての記録（I-02。最近の数を数えるためだけ）', kind: 'fact', fields: [text('day', '枠の日'), text('lab', '研究室')] },
    { key: 'booking', label: '予約（と、研究費を付けた予約のない利用）', kind: 'commitment', fields: [
      text('no', '予約の番号（予約のない利用はログの番号）'), choice('src', 'もと', ['BOOK', 'LOG']), text('at', '予約した時刻'), text('by', '操作した人'), text('user', '研究者'), text('instr', '機器'),
      text('start', '始まり'), text('end', '終わり'), text('proj', '研究費'), text('req', 'I-02 の申し込み'),
      text('lab', '研究室'), text('cls', '区分'), text('sday', '項目の日'), number('s', '始まり（分）'), number('e', '終わり（分）'), number('a', '予約した時刻（分）'), number('len', '長さ（分）'), number('dmin', '昼の時間（分）'), number('wkm', '週の始まり（分）'), number('wkd', '同じ研究室の同じ週のほかの予約の昼の時間（分）'),
      text('alloc', '割り当ての案の申し込み'), text('hand', '渡す申し込み'), text('check', '予約できるか'), text('check2', '時間が守られているか'),
      text('kind', '請求の種類'), number('lmin', '付いたログの長さ（分）'), number('qty', '量'), text('unit', '単位'), money('rate', '単価'), money('amount', '額'), text('ft', '項目が決まった時刻'), text('month', '入る月')] },
    { key: 'cancel', label: '取り消し（I-01）', kind: 'fact', fields: [text('no', '予約の番号'), text('at', '時刻'), text('by', '取り消した人'), text('late', '遅い取り消しか（Y/N）'), text('check', '取り消せるか')] },
    { key: 'log', label: '機器のログ', kind: 'fact', fields: [text('log', 'ログの番号'), text('instr', '機器'), text('user', '研究者'), text('on', 'ログオン'), text('off', 'ログオフ'), number('mins', '長さ（分）'), text('bk', '付いた予約')] },
    { key: 'request', label: 'I-02 の枠の申し込み', kind: 'fact', fields: [text('no', '申し込みの番号'), text('at', '時刻'), text('user', '研究者'), text('day', '枠の日'), text('proj', '研究費'), text('lab', '研究室'), text('wk', '週の月曜'), number('base', '最近の数（案の前）'), text('check', '申し込めるか')] },
    { key: 'plan', label: 'I-02 の割り当ての案（Clay の主張。枠の日ごとに 1 行）', kind: 'commitment', fields: [text('week', '週の月曜'), text('day', '枠の日'), text('at', '時刻'), text('req', '選んだ申し込み'), text('lab', '研究室'), text('proj', '研究費'), text('w1', '待ち 1'), text('w2', '待ち 2'), text('w3', '待ち 3')] },
    { key: 'alloc_ok', label: '割り当ての確定（I-02 の機器責任者）', kind: 'fact', fields: [text('week', '週の月曜'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
    { key: 'release', label: '枠を手放す（I-02）', kind: 'fact', fields: [text('no', '予約の番号'), text('at', '時刻'), text('by', '手放した人'), text('late', '遅い手放しか（Y/N）'), text('check', '手放せるか')] },
    { key: 'close', label: '月の締め（Clay の主張）', kind: 'commitment', fields: [text('month', '締める月'), text('at', '時刻')] },
    { key: 'close_ok', label: '締めの確定（施設長）', kind: 'fact', fields: [text('month', '締める月'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
  ],
}

// ---- 予約の規範
const BK_OTHERS = `booking.filter(b, b.src == "BOOK" && b.instr == instr && b.no != no && !${CANCELLED('b')})`
// ログがこの予約に付くか
const MATCH = (l) => `${l}.user == user && ${l}.instr == instr && addMinutes(${l}.on, grace) >= start && ${l}.on < end`
const REQ = 'request.filter(r, r.no == req)'
const PLAN_OF = (d) => `plan.filter(p, p.day == ${d})`
// 週 W に研究室 L が持っている I-02 の予約（早めに手放したものを除く。この予約を除く）
const BLOCKS = (L, W) => `size(booking.filter(b, b.src == "BOOK" && b.instr == "I-02" && b.no != no && b.lab == ${L} && b.start >= ${W} && b.start < addDays(${W}, 7) && !${EARLY_RELEASED('b')}))`
const bookingNorms = [
  { key: 'bk_lab', label: '研究室は研究者の研究室', on: 'booking', derive: 'lab', version: 1, expr: `[${PERSON('user')}].map(ps, size(ps) == 0 ? "-" : ps[0].lab)[0]` },
  { key: 'bk_cls', label: '区分は研究室の区分', on: 'booking', derive: 'cls', version: 1, expr: '[labs.filter(l, l.code == lab)].map(ls, size(ls) == 0 ? "-" : ls[0].cls)[0]' },
  { key: 'bk_sday', label: '項目の日は始まりの日（予約のない利用はログオンの日）', on: 'booking', derive: 'sday', version: 1, expr: DAY('start') },
  { key: 'bk_s', on: 'booking', derive: 's', version: 1, expr: E('start') },
  { key: 'bk_e', on: 'booking', derive: 'e', version: 1, expr: E('end') },
  { key: 'bk_a', on: 'booking', derive: 'a', version: 1, expr: E('at') },
  { key: 'bk_len', on: 'booking', derive: 'len', version: 1, expr: 'e - s' },
  { key: 'bk_wkm', label: '週は月曜 0:00〜日曜 24:00', on: 'booking', derive: 'wkm', version: 1, expr: 's - s % 10080' },
  { key: 'bk_dmin', label: '昼の時間：平日の 8:00〜17:00 に入る分。施設が閉まる日は 0（予約は日をまたがない）', on: 'booking', derive: 'dmin', version: 1,
    expr: `(s % 10080) / 1440 >= 5 || closed_days.contains(sday) ? 0 : [s - s % 1440].map(d, max(0, min(e, d + ${N('day_to')} * 60) - max(s, d + ${N('day_from')} * 60)))[0]` },
  { key: 'bk_wkd', label: '同じ研究室の同じ週の、取り消していないほかの I-01 の予約の昼の時間の和', on: 'booking', derive: 'wkd', version: 1,
    expr: `sum([0] + booking.filter(b, b.src == "BOOK" && b.instr == "I-01" && b.lab == lab && b.wkm == wkm && b.no != no && !${CANCELLED('b')}).map(b, b.dmin))` },
  // I-02：割り当ての案で選ばれた申し込みか、早めに手放された枠を待ちの列から渡す申し込みか
  { key: 'bk_alloc', label: 'I-02：確定した案で、その枠に選ばれた申し込み', on: 'booking', derive: 'alloc', version: 1,
    expr: `req == "-" ? "-" : [${REQ}].map(rs, size(rs) == 0 ? "-" : [${PLAN_OF('rs[0].day')}].map(ps, size(ps) > 0 && ps[0].req == req && alloc_ok.exists(c, c.week == ps[0].week && c.at <= at) ? req : "-")[0])[0]` },
  { key: 'bk_hand', label: 'I-02：この時刻に早めに手放された枠の、待ちの列の先頭（その週に 2 枠を持っていない研究室、まだ予約になっていない申し込み）', on: 'booking', derive: 'hand', version: 1,
    expr: `req == "-" || !release.exists(x, x.late == "N" && x.at == at && booking.exists(b, b.no == x.no && b.start == start)) ? "-" : [${PLAN_OF('sday')}].map(ps, size(ps) == 0 ? "-" : [[ps[0].w1, ps[0].w2, ps[0].w3].filter(w, w != "-" && !booking.exists(b, b.req == w && b.no != no) && request.exists(r, r.no == w && ${BLOCKS('r.lab', 'r.wk')} < ${N('blocks_per_week')}))].map(ws, size(ws) == 0 ? "-" : ws[0])[0])[0]` },
  { key: 'bk_check', label: '予約できる人・使える機器・研究費（研究者の研究室のもので、始まりの日に有効）。I-02 は割り当てか渡しで Clay が作る。予約のない利用は、その機器の機器責任者が付ける', on: 'booking', derive: 'check', refuse: true, version: 1,
    expr: `src == "LOG" ? ([log.filter(l, l.log == no)].map(ls, size(ls) == 0 ? "no log " + no : !person.exists(p, p.num == by && p.role == "IA" && p.instr == ls[0].instr) ? by + " is not the instrument admin of " + ls[0].instr : ls[0].user != user || ls[0].instr != instr || ls[0].on != start || ls[0].off != end ? "the use must be the log's " + no : booking.exists(b, b.src == "BOOK" && !${CANCELLED('b')} && b.user == ls[0].user && b.instr == ls[0].instr && addMinutes(ls[0].on, grace) >= b.start && ls[0].on < b.end) ? no + " belongs to a booking" : booking.exists(b, b.src == "LOG" && b.no == no && b.at != at) ? no + " already has a project" : ${PROJ_OK('proj', 'lab', 'sday')})[0])`
      + ` : instr == "I-02" ? (by != "CLAY" ? "an I-02 booking is made from the allocation, not by " + by : alloc == "-" && hand != req ? req + " is not allocated or next on the waitlist" : [${REQ}].map(rs, rs[0].user != user || rs[0].proj != proj || start != rs[0].day + " " + block_start || end != addDays(rs[0].day, 1) + " " + block_start ? "the booking must be the block of " + req : booking.exists(b, b.req == req && b.no != no) ? req + " is already booked" : "OK")[0])`
      + ` : by != user || !${ROLE('user', 'R')} ? by + " may not book for " + user : !access.exists(x, x.user == user && x.instr == instr) ? user + " may not use " + instr : ${PROJ_OK('proj', 'lab', 'sday')}` },
  { key: 'bk_check2', label: 'I-01：刻みの境目、予約する時刻の後で 14 日以内、重なりなし、研究室の週の昼の時間の上限', on: 'booking', derive: 'check2', refuse: true, version: 1,
    expr: `src == "LOG" || instr != "I-01" ? "OK" : s % ${N('slot_step')} != 0 || e % ${N('slot_step')} != 0 ? start + " to " + end + " is not on the " + string(${N('slot_step')}) + " min steps" : e <= s ? "the end must be after the start" : s <= a || s - a > ${N('horizon')} * 60 ? start + " is not within " + string(${N('horizon')}) + " h of " + at : ${BK_OTHERS}.exists(b, b.start < end && start < b.end) ? instr + " is booked " + ${BK_OTHERS}.filter(b, b.start < end && start < b.end)[0].no + " then" : wkd + dmin > ${N('day_cap')} * 60 ? lab + " week daytime " + ${H2('wkd')} + " h booked, limit " + ${H2(`${N('day_cap')} * 60`)} + " h, this " + ${H2('dmin')} + " h" : "OK"` },
  { key: 'bk_no', label: '予約の番号 B-… は入った順に付く（断られた操作には付かない）', on: 'booking', refuse: true, version: 1,
    expr: `src == "LOG" || (!booking.exists(b, b.src == "BOOK" && b.no == no && b.at != at) && no == "B-" + ${PAD3('size(booking.filter(b, b.src == "BOOK" && b.no < no)) + 1')})` },
  // 請求の項目
  { key: 'bk_lmin', label: 'この予約に付いたログの長さの和（分）', on: 'booking', derive: 'lmin', version: 1,
    expr: `src == "LOG" ? len : sum([0] + log.filter(l, ${MATCH('l')}).map(l, ${E('l.off')} - ${E('l.on')}))` },
  { key: 'bk_kind', label: '請求の種類：USED・NO_SHOW・LATE_CANCEL・UNBOOKED・BLOCK・LATE_RELEASE、請求しないものは NONE', on: 'booking', derive: 'kind', version: 1,
    expr: `src == "LOG" ? "UNBOOKED" : instr == "I-02" ? (release.exists(r, r.no == no) ? (release.exists(r, r.no == no && r.late == "Y") ? "LATE_RELEASE" : "NONE") : "BLOCK") : ${CANCELLED('self')} ? (cancel.exists(c, c.no == no && c.late == "Y") ? "LATE_CANCEL" : "NONE") : log.exists(l, ${MATCH('l')}) ? "USED" : "NO_SHOW"`.replace('self.no', 'no') },
  { key: 'bk_qty', label: '量：USED は max（予約の長さ、ログの和を 15 分に切り上げ）、NO_SHOW は予約の長さ、LATE_CANCEL はその 50%、UNBOOKED はログを 15 分に切り上げ（h）。I-02 は 1 枠', on: 'booking', derive: 'qty', version: 1,
    expr: `instr == "I-02" ? 1 : (kind == "USED" ? max(len, ${CEIL('lmin', N('round_step'))}) : kind == "NO_SHOW" ? len : kind == "LATE_CANCEL" ? len * ${N('late_cancel_share')} : kind == "UNBOOKED" ? ${CEIL('len', N('round_step'))} : 0) / 60` },
  { key: 'bk_unit', on: 'booking', derive: 'unit', version: 1, expr: 'instr == "I-02" ? "block" : "h"' },
  { key: 'bk_rate', label: '単価：区分と機器の規範の、項目の日に有効な版（記録の日を項目の日にする）', on: 'booking', derive: 'rate', version: 1,
    expr: 'instr == "I-02" ? (cls == "EXTERN" ? rate_i02_extern : rate_i02_intern) : (cls == "EXTERN" ? rate_i01_extern : rate_i01_intern)' },
  { key: 'bk_amount', label: '額 ＝ 量 × 単価', on: 'booking', derive: 'amount', version: 1, expr: 'round(rate * qty, 2)' },
  { key: 'bk_ft', label: '項目が決まった時刻：予約の終わり、遅い取り消し・遅い手放しの時刻、研究費を付けた時刻', on: 'booking', derive: 'ft', version: 1,
    expr: 'kind == "UNBOOKED" ? at : kind == "LATE_CANCEL" ? cancel.filter(c, c.no == no)[0].at : kind == "LATE_RELEASE" ? release.filter(r, r.no == no)[0].at : end' },
  { key: 'bk_month', label: '項目は項目の日の月に入る。決まった時刻にその月が締めてあれば次の月', on: 'booking', derive: 'month', version: 1,
    expr: `close_ok.exists(c, c.month == ${MONTH('start')} && c.at < ft) ? ${MONTH(`addMonths(sday, 1)`)} : ${MONTH('start')}` },
]

// ---- I-02 の申し込みと割り当ての案
const RECENT = (L, W) => `size(prior.filter(x, x.lab == ${L} && x.day >= addDays(${W}, 0 - int(${N('recent_days')})) && x.day < ${W}))`
  + ` + size(booking.filter(b, b.src == "BOOK" && b.instr == "I-02" && b.lab == ${L} && b.start >= addDays(${W}, 0 - int(${N('recent_days')})) && b.start < ${W} && !${EARLY_RELEASED('b')}))`
// 案の中で、この枠の日より前にその研究室に割り当てた数
const SOFAR = (L) => `size(plan.filter(p, p.week == week && p.day < day && p.lab == ${L}))`
const SC = (r) => `(${r}.base + ${SOFAR(`${r}.lab`)})`
const BETTER = (q, r) => `(${SC(q)} < ${SC(r)} || (${SC(q)} == ${SC(r)} && ${q}.at < ${r}.at))`
const ELIGIBLE = `request.filter(r, r.day == day && ${SOFAR('r.lab')} < ${N('blocks_per_week')})`
const WAIT = (i) => `[${ELIGIBLE}.filter(r, r.no != req)].map(O, [O.filter(r, size(O.filter(q, ${BETTER('q', 'r')})) == ${i})].map(ws, size(ws) == 0 ? "-" : ws[0].no)[0])[0]`
const DEADLINE = (wk) => `addDays(${wk}, 0 - int(${N('req_deadline_days')})) + " " + req_deadline_time`
const requestNorms = [
  { key: 'rq_lab', on: 'request', derive: 'lab', version: 1, expr: `[${PERSON('user')}].map(ps, size(ps) == 0 ? "-" : ps[0].lab)[0]` },
  { key: 'rq_wk', label: '枠の日の週の月曜', on: 'request', derive: 'wk', version: 1, expr: MON('day') },
  { key: 'rq_base', label: '最近の数：その週の月曜より前の 28 日間に始まった枠のうち、その研究室に割り当てて早めに手放されなかったもの', on: 'request', derive: 'base', version: 1, expr: RECENT('lab', 'wk') },
  { key: 'rq_check', label: '申し込みは I-02 を使える研究者が、平日の枠を、締め切り（前の週の木曜 12:00）より前に、研究室ごとに週 2 件まで', on: 'request', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('user', 'R')} ? user + " is not a researcher" : !access.exists(x, x.user == user && x.instr == "I-02") ? user + " may not use I-02" : daysBetween("2026-01-05", day) % 7 >= 5 ? day + " is not a weekday block" : at >= ${DEADLINE('wk')} ? "requests for the week of " + wk + " closed at " + ${DEADLINE('wk')} : size(request.filter(x, x.lab == lab && x.wk == wk && x.no != no)) >= ${N('req_per_week')} ? lab + " already has " + string(size(request.filter(x, x.lab == lab && x.wk == wk && x.no != no))) + " requests for the week of " + wk : ${PROJ_OK('proj', 'lab', 'day')}` },
  { key: 'rq_no', label: '申し込みの番号 R-… は入った順に付く', on: 'request', refuse: true, version: 1,
    expr: `!request.exists(r, r.no == no && r.at != at) && no == "R-" + ${PAD2('size(request.filter(r, r.no < no)) + 1')}` },
  { key: 'pl_req', label: '案：枠の日ごとに、その日の申し込みのうち研究室の最近の数（案の中でそれまでに割り当てた数を足す）が最も小さいもの、同じなら早いもの。研究室に週 2 枠まで', on: 'plan', derive: 'req', version: 1,
    expr: `[${ELIGIBLE}].map(L, [L.filter(r, !L.exists(q, ${BETTER('q', 'r')}))].map(W, size(W) == 0 ? "-" : W[0].no)[0])[0]` },
  { key: 'pl_lab', on: 'plan', derive: 'lab', version: 1, expr: '[request.filter(r, r.no == req)].map(rs, size(rs) == 0 ? "-" : rs[0].lab)[0]' },
  { key: 'pl_proj', on: 'plan', derive: 'proj', version: 1, expr: '[request.filter(r, r.no == req)].map(rs, size(rs) == 0 ? "-" : rs[0].proj)[0]' },
  { key: 'pl_w1', label: '待ちの列：選ばれなかった申し込みを同じ順に', on: 'plan', derive: 'w1', version: 1, expr: WAIT(0) },
  { key: 'pl_w2', on: 'plan', derive: 'w2', version: 1, expr: WAIT(1) },
  { key: 'pl_w3', on: 'plan', derive: 'w3', version: 1, expr: WAIT(2) },
  { key: 'ao_check', label: '割り当てを確定するのは I-02 の機器責任者だけ、案のある週を一度だけ', on: 'alloc_ok', derive: 'check', refuse: true, version: 1,
    expr: '!person.exists(p, p.num == by && p.role == "IA" && p.instr == "I-02") ? "only the I-02 instrument admin confirms the allocation, not " + by : !plan.exists(p, p.week == week && p.at <= at) ? "no allocation proposed for the week of " + week : alloc_ok.exists(c, c.week == week && c.at != at) ? "the week of " + week + " is already confirmed" : "OK"' },
]

// ---- 取り消し・手放し・ログ・締め
const BK = 'booking.filter(b, b.src == "BOOK" && b.no == no)'
const otherNorms = [
  { key: 'cn_late', label: '始まりの 24 時間前を切ってからの取り消しは遅い', on: 'cancel', derive: 'late', version: 1,
    expr: `[${BK}].map(bs, size(bs) > 0 && bs[0].s - ${E('at')} < ${N('late_cancel')} * 60 ? "Y" : "N")[0]` },
  { key: 'cn_check', label: '取り消すのは予約した研究者、始まりの前に一度だけ（I-01）', on: 'cancel', derive: 'check', refuse: true, version: 1,
    expr: `[${BK}].map(bs, size(bs) == 0 ? "no booking " + no : bs[0].instr != "I-01" ? no + " is an I-02 block: release it" : bs[0].user != by ? "only " + bs[0].user + " cancels " + no : at >= bs[0].start ? no + " has started" : cancel.exists(c, c.no == no && c.at != at) ? no + " is already cancelled" : "OK")[0]` },
  { key: 'rl_late', label: '枠の始まりの 72 時間前を切ってからの手放しは遅い', on: 'release', derive: 'late', version: 1,
    expr: `[${BK}].map(bs, size(bs) > 0 && bs[0].s - ${E('at')} < ${N('late_release')} * 60 ? "Y" : "N")[0]` },
  { key: 'rl_check', label: '手放すのは予約した研究者、枠の始まりの前に一度だけ（I-02）', on: 'release', derive: 'check', refuse: true, version: 1,
    expr: `[${BK}].map(bs, size(bs) == 0 ? "no booking " + no : bs[0].instr != "I-02" ? no + " is not an I-02 block" : bs[0].user != by ? "only " + bs[0].user + " releases " + no : at >= bs[0].start ? no + " has started" : release.exists(r, r.no == no && r.at != at) ? no + " is already released" : "OK")[0]` },
  { key: 'lg_mins', on: 'log', derive: 'mins', version: 1, expr: `${E('off')} - ${E('on')}` },
  { key: 'lg_bk', label: 'ログが付く予約：同じ研究者・同じ機器の取り消していない予約で、ログオンが［始まり − 15 分、終わり）に入るもの', on: 'log', derive: 'bk', version: 1,
    expr: `[booking.filter(b, b.src == "BOOK" && b.user == user && b.instr == instr && !${CANCELLED('b')} && addMinutes(on, grace) >= b.start && on < b.end)].map(bs, size(bs) == 0 ? "-" : bs[0].no)[0]` },
  { key: 'cl_check', label: '締めを確定するのは施設長だけ、Clay が主張した月を一度だけ', on: 'close_ok', derive: 'check', refuse: true, version: 1,
    expr: `!${ROLE('by', 'FS')} ? "only the facility head (FS) confirms a close, not " + by : !close.exists(c, c.month == month && c.at < at) ? "no close claimed for " + month : close_ok.exists(c, c.month == month && c.at != at) ? month + " is already closed" : "OK"` },
]

def.norms = [...RULES, ...bookingNorms, ...requestNorms, ...otherNorms]
def.allocations = []
def.intakes = [
  { key: 'logs', label: '機器のログの CSV（毎日 23:00。行の鍵はログの番号）', type: 'log', columns: { log: 'Log', instr: 'Instrument', user: 'User', on: 'Logon', off: 'Logoff' }, row_key: ['log'] },
]
def.approvals = [
  { key: 'plan_confirm', label: 'I-02 の割り当ての確定', type: 'plan', steps: [{ label: 'I-02 の機器責任者', role: 'owner' }] },
  { key: 'close_confirm', label: '月の締め', type: 'close', steps: [{ label: '施設長', role: 'owner' }] },
]
def.norm_approvals = []
def.matches = []
def.closings = []
def.subjects = [
  { key: 'bk', label: '予約（取り消し・手放し・付いたログ）', type: 'booking', by: ['no'], related: [{ type: 'cancel', on: { no: 'no' } }, { type: 'release', on: { no: 'no' } }, { type: 'log', on: { bk: 'no' } }] },
]

// ---- 報告
const M = MONTH('as_of')
const SEK0 = 'rate_i02_intern * 0'
const NET = `sum([${SEK0}] + rows.map(r, r.Amount))`
const EXT = 'rows.exists(r, r.Class == "EXTERN")'
const VAT = `(${EXT} ? round(${NET} * vat_extern, 2) : ${SEK0})`
const GROSS = `(${NET} + ${VAT})`
const INVOICE_COLS = ['No', 'Date', 'Instr', 'Kind', 'Qty', 'Unit', 'Rate', 'Amount']
const invoice = (proj) => ({
  key: `invoice_${proj.replace('-', '').toLowerCase()}`, label: `請求書（Invoice）${proj}。月は as_of の月`, type: 'booking',
  where: `proj == "${proj}" && kind != "NONE" && month == ${M}`,
  columns: { No: 'no', Date: 'sday', Instr: 'instr', Kind: 'kind', Qty: 'qty', Unit: 'unit', Rate: 'rate', Amount: 'amount', At: 'start', Class: 'cls' },
  order: [{ column: 'At' }, { column: 'No' }],
  export: {
    columns: INVOICE_COLS.map((c) => ({ column: c })), places: 2,
    after: [
      { label: 'NET', column: 'No', values: { Amount: NET } },
      { label: 'VAT', column: 'No', values: { Amount: VAT } },
      { label: 'ROUNDING', column: 'No', values: { Amount: `${EXT} ? round(${GROSS}, 0) - ${GROSS} : ${SEK0}` } },
      { label: 'TOTAL', column: 'No', values: { Amount: `${EXT} ? round(${GROSS}, 0) : ${GROSS}` } },
    ],
  },
})
const CUR = 'booking.filter(b, b.src == "BOOK" && b.instr == "I-02" && b.start == day + " " + block_start && !release.exists(r, r.no == b.no && r.late == "N"))'
const CB = (f) => `[${CUR}].map(bs, size(bs) == 0 ? "" : bs[0].${f})[0]`
const WAITLIST = '[[w1, w2, w3].filter(x, x != "-" && !booking.exists(b, b.req == x))].map(l, size(l) == 0 ? "" : size(l) == 1 ? l[0] : size(l) == 2 ? l[0] + ";" + l[1] : l[0] + ";" + l[1] + ";" + l[2])[0]'
def.views = [
  ...['P-A1', 'P-A2', 'P-B1', 'P-C1'].map(invoice),
  { key: 'project_head', label: '請求書の上の 3 項目（研究費・研究室の名前・区分）', type: 'project',
    columns: { Project: 'code', Lab: '[labs.filter(l, l.code == lab)].map(ls, ls[0].name)[0]', Class: '[labs.filter(l, l.code == lab)].map(ls, ls[0].cls)[0]' },
    order: [{ column: 'Project' }],
    export: { columns: ['Project', 'Lab', 'Class'].map((c) => ({ column: c })) } },
  { key: 'allocation', label: '枠の割り当て（Allocation）。as_of はその週の月曜', type: 'plan', where: 'week == as_of',
    columns: {
      Block: 'day', Lab: CB('lab'), Request: CB('req'), Project: CB('proj'), Booking: CB('no'),
      Waitlist: `alloc_ok.exists(c, c.week == week) ? ${WAITLIST} : ""`,
      Status: `[${CUR}].map(bs, size(bs) == 0 ? "OPEN" : release.exists(r, r.no == bs[0].no && r.late == "Y") ? "RELEASED_LATE" : "ALLOCATED")[0]`,
    },
    order: [{ column: 'Block' }],
    export: { columns: ['Block', 'Lab', 'Request', 'Project', 'Booking', 'Waitlist', 'Status'].map((c) => ({ column: c })) } },
  { key: 'recent', label: '研究室ごとの最近の数（as_of はその週の月曜。案を作る前）', type: 'labs',
    columns: { Lab: 'code', Recent: RECENT('code', 'as_of') }, order: [{ column: 'Lab' }] },
  { key: 'items', label: '予約と請求の項目', type: 'booking',
    columns: { No: 'no', Src: 'src', Instr: 'instr', User: 'user', Start: 'start', End: 'end', Proj: 'proj', Req: 'req', Daytime_h: 'dmin / 60', Kind: 'kind', Log_min: 'lmin', Qty: 'qty', Unit: 'unit', Rate: 'rate', Amount: 'amount', Month: 'month',
      Cancelled: `${CANCELLED('self')} ? "Y" : ""`.replace('self.no', 'no') },
    order: [{ column: 'No' }] },
  { key: 'logs', label: '機器のログと付いた予約', type: 'log',
    columns: { Log: 'log', Instr: 'instr', User: 'user', Logon: 'on', Logoff: 'off', Min: 'mins',
      Booking: `[booking.filter(b, b.src == "BOOK" && b.user == user && b.instr == instr && !${CANCELLED('b')} && addMinutes(on, grace) >= b.start && on < b.end)].map(bs, size(bs) == 0 ? "-" : bs[0].no)[0]`,
      Charged: '[booking.filter(b, b.src == "LOG" && b.no == log)].map(bs, size(bs) == 0 ? "" : bs[0].proj + " " + bs[0].kind + " " + string(bs[0].qty) + " h " + bs[0].month)[0]' },
    order: [{ column: 'Log' }] },
]

const long = []
const check = (where, e) => { if (e && e.length > 2000) long.push(`${where} ${e.length}`) }
for (const n of def.norms) check(n.key, n.expr)
for (const v of def.views) { for (const [c, e] of Object.entries(v.columns)) check(`${v.key}.${c}`, e); check(`${v.key}.where`, v.where); for (const r of v.export?.after ?? []) for (const [c, e] of Object.entries(r.values)) check(`${v.key}.after.${r.label}.${c}`, e) }
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
