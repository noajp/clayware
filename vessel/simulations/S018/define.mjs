#!/usr/bin/env node
// S018 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 帳簿は 荷主 × 商品 × 棚 ごとに、期首の在庫 ＋ 起きた時刻までの出入り ＋ 承認を終えた調整（数えた時刻に効く）で、
// 見るたびに今の台帳から計算し直す（射影は規範が埋めた項目を当て直す）。数え（tally）と数え直し（recount）、
// 調整（adjust。置き場所の誤りは 2 行）、承認・却下（decision。段階は調整を出した時点の理由と額）、締め（close・close_ok）。
// 時刻はすべてワルシャワの時刻を "yyyy-MM-dd HH:mm" の文字で持ち、文字の順で比べる。
// 器の式に名前付きの関数がないので、同じ式を JS で組み立てて書き出す。
// 使い方: node vessel/simulations/S018/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLN = (amount) => ({ amount, currency: 'PLN' })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const money = (key, label) => ({ key, label, type: 'money', currency: 'PLN' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })

// ---- 式の部品
const MONTH = (t) => `(string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()))`
const DAY = (t) => `(${MONTH(t)} + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth()))`
const PAD = (n) => `[${n}].map(n, (n < 10 ? "00" : n < 100 ? "0" : "") + string(n))[0]`
const ROLE = (who, role) => `person.exists(p, p.num == ${who} && p.role == "${role}")`
const ITEMS = [['K-01', 'S-100', '24.50', '化粧水 200 ml'], ['K-01', 'S-200', '61.00', 'クリーム 50 ml'], ['K-01', 'S-300', '189.90', '香水 50 ml'], ['K-02', 'S-100', '12.00', 'マグカップ'], ['K-02', 'S-400', '145.00', '卓上のランプ']]
const uvKey = (c, s) => `uv_${c.replace('-', '').toLowerCase()}_${s.replace('-', '').toLowerCase()}`
const ZERO = `${uvKey('K-01', 'S-100')} * 0`
const UV = (c, s) => ITEMS.reduceRight((rest, [cc, ss]) => `${c} == "${cc}" && ${s} == "${ss}" ? ${uvKey(cc, ss)} : ${rest}`, ZERO)
// 承認を終えた調整：承認の記録が段の数だけある（却下した調整には段の承認が揃わない）
const APPROVED = (a) => `size(decision.filter(d, d.adj == ${a}.no && d.verdict == "APPROVE")) >= ${a}.steps`
const REJECTED = (a) => `decision.exists(d, d.adj == ${a}.no && d.verdict == "REJECT")`
// 荷主 C・商品 S・棚 L の、時刻 T の帳簿（数え X 自身の調整を除く）
const BOOK = (C, S, L, T, X) => `(sum([0] + opening.filter(o, o.client == ${C} && o.sku == ${S} && o.loc == ${L}).map(o, o.qty))`
  + ` + sum([0] + movement.filter(m, m.client == ${C} && m.sku == ${S} && m.loc == ${L} && m.at <= ${T}).map(m, m.kind == "RCV" ? m.qty : 0 - m.qty))`
  + ` + sum([0] + adjust.filter(a, a.client == ${C} && a.sku == ${S} && a.loc == ${L} && a.eff <= ${T} && a.cc != ${X} && ${APPROVED('a')}).map(a, a.qty)))`
// 数え t の数：数え直しがあればその数、なければ 1 回目の数
const NUM = (t) => `[recount.filter(r, r.cc == ${t}.cc)].map(rs, size(rs) > 0 ? rs[0].n : ${t}.n)[0]`
// 数え X の差（数えた時刻の帳簿から、その数え自身の調整を除く）
const DIFF = (X) => `[tally.filter(t, t.cc == ${X})].map(ts, size(ts) == 0 ? 0 : [ts[0]].map(t, ${NUM('t')} - ${BOOK('t.client', 't.sku', 't.loc', 't.at', 't.cc')})[0])[0]`
// 数え X の調整のうち却下されていないものの数の和（except は除く調整の条件）
const TAKEN = (X, except) => `sum([0] + adjust.filter(a, a.cc == ${X} && ${except} && !${REJECTED('a')}).map(a, a.qty))`
const TIERS = [['KZ', 'シフト長'], ['KM', '倉庫長'], ['DO', '運営部長']]

const V = (key, label, value, from = '2026-01-01') => ({ key, label, value, valid_from: from, version: 1 })
export const RULES = [
  ...ITEMS.map(([c, s, v, name]) => V(uvKey(c, s), `${c} ${s}（${name}）の申告価額（1 個あたり）`, PLN(v))),
  V('tier_shift_max', '承認の段階の境：額の大きさがここまではシフト長（KZ）', PLN('500.00')),
  V('tier_head_max', '承認の段階の境：ここまでは倉庫長（KM）、超えれば倉庫長、次に運営部長（KM → DO）の 2 段', PLN('5000.00')),
  V('tier_mis', '置き場所の誤り（R-MIS）の段階：額によらずシフト長', 'KZ'),
  V('reason_codes', '調整の理由', 'R-MIS,R-DMG,R-UNK,R-RCV'),
  V('reason_r_mis', 'R-MIS 置き場所の誤り：同じ荷主・同じ商品の不足と余りを対で付け替える。補償しない', 'none'),
  V('reason_r_dmg', 'R-DMG 保管中の破損：額をそのまま補償する', 'full'),
  V('reason_r_unk', 'R-UNK 原因不明：荷主ごとに月の中で相殺し、正味の不足だけを補償する', 'net_shortage'),
  V('reason_r_rcv', 'R-RCV 入荷の数え誤り（荷主が知らせた数と違う数が入っていた）：補償しない', 'none'),
  V('time_zone', '日付と時刻の地域', 'Europe/Warsaw'),
  V('workdays', '稼働日の曜日（0 日曜〜6 土曜）：月曜〜金曜', '1,2,3,4,5'),
  V('holidays', '祝日', '2027-01-01'),
  V('close_claim_at', '締めの主張：翌月の最初の稼働日のこの時刻', '08:00'),
  V('one_pln', '報告で申告価額を 2 桁で書くための 1 ズウォティ', PLN('1.00')),
]
// 補償の扱いの規範から、その理由が補償の式のどこに入るか
const COMP = (r, kind) => `(${r} == "R-MIS" ? reason_r_mis : ${r} == "R-DMG" ? reason_r_dmg : ${r} == "R-UNK" ? reason_r_unk : reason_r_rcv) == "${kind}"`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Logistyka Brzezina の倉庫長・在庫管理・シフト長・運営部長と作業員が、荷主ごと・商品ごと・棚ごとの在庫の帳簿を WMS の出入りから起きた時刻で数え、循環の棚卸で数えた数との差を、数え直しを経て理由つきの調整にし、額に応じた段階で承認し、荷主ごとに月の調整と補償を報告して月で締めるために使う',
  sections: {
    things: ['人（番号・名前・役割）', '荷主（番号・名前）', '商品（荷主・番号・名前）', '棚（荷主・商品・棚。在庫の単位）'],
    commitments: ['月の締め（Clay の主張）'],
    facts: ['期首の在庫', 'WMS の出入り（入荷・出荷）', '数え（1 回目）', '数え直し', '調整（理由つき。置き場所の誤りは 2 行）', '調整の承認・却下', '締めの確定（倉庫長）'],
    matches: ['調整を数えに当てる（その数えの残りまで）', '置き場所の誤りは、同じ荷主・同じ商品の不足の数えと余りの数えを対にする'],
    norms: ['申告価額（荷主ごとの商品）', '承認の段階の境と段階ごとの役割', '理由ごとの補償の扱い', '数え直しは別の作業員', '調整は残りを超えない'],
    time: ['日付と時刻は Europe/Warsaw', '帳簿は起きた時刻で数え、調整は数えた時刻に効く', '締めの期間は暦の月。調整は最後の段の承認の時刻の月（締めてあれば次の月）に入る'],
    intake: ['WMS の出入りの CSV（毎日 22:00、行の鍵は記録の番号）', '期首の在庫の CSV'],
    approvals: ['取り込み・帳簿・差・額・段階・補償・報告の下書き・締めの主張：Clay の規範', '数え・数え直し：作業員', '調整を出す：在庫管理', '承認・却下：段階の役割の人', '締めの確定：倉庫長'],
  },
  types: [
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割')] },
    { key: 'shipper', label: '荷主', kind: 'party', fields: [text('code', '番号'), text('name', '名前')] },
    { key: 'item', label: '商品（荷主ごと）', kind: 'document', fields: [text('client', '荷主'), text('sku', '商品'), text('name', '名前')] },
    { key: 'slot', label: '棚（荷主 × 商品 × 棚）', kind: 'document', fields: [text('client', '荷主'), text('sku', '商品'), text('loc', '棚')] },
    { key: 'opening', label: '期首の在庫', kind: 'fact', fields: [text('client', '荷主'), text('sku', '商品'), text('loc', '棚'), number('qty', '数')] },
    { key: 'movement', label: 'WMS の出入り', kind: 'fact', fields: [text('rec', '記録の番号'), text('at', '起きた時刻'), choice('kind', '種類', ['RCV', 'SHP']), text('client', '荷主'), text('sku', '商品'), text('loc', '棚'), number('qty', '数'), text('check', '登録した棚か')] },
    { key: 'tally', label: '数え（1 回目）', kind: 'fact', fields: [text('cc', '数えの番号'), text('at', '数えた時刻'), text('client', '荷主'), text('sku', '商品'), text('loc', '棚'), number('n', '数えた数'), text('by', '作業員'), text('check', '数えられるか'), number('book', '数えの帳簿'), number('num', 'その数えの数'), number('diff', '差'), number('adjd', '承認を終えた調整'), number('pend', '承認を待つ調整')] },
    { key: 'recount', label: '数え直し', kind: 'fact', fields: [text('cc', '数えの番号'), text('at', '時刻'), number('n', '数え直した数'), text('by', '作業員'), text('check', '数え直せるか')] },
    { key: 'adjust', label: '調整', kind: 'fact', fields: [text('no', '調整の番号'), number('line', '行'), text('at', '出した時刻'), text('by', '出した人'), text('cc', '数えの番号'), choice('reason', '理由', ['R-MIS', 'R-DMG', 'R-UNK', 'R-RCV']), number('qty', '数'), text('pair', '対の数え（R-MIS）'),
      text('client', '荷主'), text('sku', '商品'), text('loc', '棚'), text('eff', '効く時刻（数えた時刻）'), money('unit', '申告価額'), money('value', '額'), text('tier', '承認の段階'), number('steps', '段の数'), number('diff', '数えの差'), number('rem', '数えの残り（この調整の前）'), number('pdiff', '対の数えの差'), number('prem', '対の数えの残り'), text('check', '出せるか')] },
    { key: 'decision', label: '調整の承認・却下', kind: 'fact', fields: [text('adj', '調整の番号'), text('at', '時刻'), text('by', '承認した人'), choice('verdict', '判断', ['APPROVE', 'REJECT']), number('step', '段'), text('month', '入る月'), text('check', '承認できるか')] },
    { key: 'close', label: '月の締め（Clay の主張）', kind: 'commitment', fields: [text('month', '締める月'), text('at', '時刻')] },
    { key: 'close_ok', label: '締めの確定（倉庫長）', kind: 'fact', fields: [text('month', '締める月'), text('at', '時刻'), text('by', '確定した人'), text('check', '確定できるか')] },
  ],
  norms: [
    ...RULES,
    // 出入り
    { key: 'move_check', label: '出入りは登録した棚に、正の数で', on: 'movement', derive: 'check', refuse: true, version: 1,
      expr: '!slot.exists(s, s.client == client && s.sku == sku && s.loc == loc) ? client + " " + sku + " " + loc + " is not a registered slot" : qty <= 0 ? rec + " qty must be positive" : "OK"' },
    // 数え（1 回目）
    { key: 'tally_check', label: '数えは作業員が、登録した棚を、入った順の番号で', on: 'tally', derive: 'check', refuse: true, version: 1,
      expr: `!${ROLE('by', 'L')} ? by + " is not a worker" : !slot.exists(s, s.client == client && s.sku == sku && s.loc == loc) ? client + " " + sku + " " + loc + " is not a registered slot" : tally.exists(t, t.cc == cc && t.at != at) ? cc + " already exists" : cc != "CC-" + ${PAD('size(tally.filter(t, t.cc < cc)) + 1')} ? "the next count is CC-" + ${PAD('size(tally.filter(t, t.cc < cc)) + 1')} : "OK"` },
    { key: 'tally_num', label: 'その数えの数は、数え直しがあればその数', on: 'tally', derive: 'num', version: 1, expr: NUM('self').replace(/self\./g, '') },
    { key: 'tally_book', label: '数えの帳簿は、数えた時刻の帳簿からその数え自身の調整を除いたもの', on: 'tally', derive: 'book', version: 1, expr: BOOK('client', 'sku', 'loc', 'at', 'cc') },
    { key: 'tally_diff', label: '差 ＝ その数えの数 − 数えの帳簿', on: 'tally', derive: 'diff', version: 1, expr: 'num - book' },
    { key: 'tally_adjd', label: '承認を終えた調整の数の和', on: 'tally', derive: 'adjd', version: 1, expr: `sum([0] + adjust.filter(a, a.cc == cc && ${APPROVED('a')}).map(a, a.qty))` },
    { key: 'tally_pend', label: '承認を待つ調整の数の和', on: 'tally', derive: 'pend', version: 1, expr: `sum([0] + adjust.filter(a, a.cc == cc && !(${APPROVED('a')}) && !${REJECTED('a')}).map(a, a.qty))` },
    // 数え直し
    { key: 'recount_check', label: '数え直しは 1 回だけ、1 回目と違う作業員が', on: 'recount', derive: 'check', refuse: true, version: 1,
      expr: `!tally.exists(t, t.cc == cc) ? "no count " + cc : !${ROLE('by', 'L')} ? by + " is not a worker" : recount.exists(r, r.cc == cc && r.at != at) ? cc + " is already recounted" : [tally.filter(t, t.cc == cc)[0]].map(t, t.by == by ? cc + " was first counted by " + by + ": another worker recounts" : t.at > at ? cc + " is not counted yet" : "OK")[0]` },
    // 調整
    { key: 'adj_client', on: 'adjust', derive: 'client', version: 1, expr: '[tally.filter(t, t.cc == cc)].map(ts, size(ts) == 0 ? "-" : ts[0].client)[0]' },
    { key: 'adj_sku', on: 'adjust', derive: 'sku', version: 1, expr: '[tally.filter(t, t.cc == cc)].map(ts, size(ts) == 0 ? "-" : ts[0].sku)[0]' },
    { key: 'adj_loc', on: 'adjust', derive: 'loc', version: 1, expr: '[tally.filter(t, t.cc == cc)].map(ts, size(ts) == 0 ? "-" : ts[0].loc)[0]' },
    { key: 'adj_eff', label: '調整は数えた時刻（1 回目）に効く', on: 'adjust', derive: 'eff', version: 1, expr: '[tally.filter(t, t.cc == cc)].map(ts, size(ts) == 0 ? "-" : ts[0].at)[0]' },
    { key: 'adj_unit', label: '申告価額は荷主ごとの商品の規範', on: 'adjust', derive: 'unit', version: 1, expr: UV('client', 'sku') },
    { key: 'adj_value', label: '額 ＝ 数 × 申告価額（R-MIS は行ごと）', on: 'adjust', derive: 'value', version: 1, expr: 'unit * qty' },
    { key: 'adj_tier', label: '承認の段階は、出した時点の理由と額で決まる', on: 'adjust', derive: 'tier', version: 1,
      expr: 'reason == "R-MIS" ? tier_mis : abs(value) <= tier_shift_max ? "KZ" : abs(value) <= tier_head_max ? "KM" : "KM+DO"' },
    { key: 'adj_steps', on: 'adjust', derive: 'steps', version: 1, expr: 'tier == "KM+DO" ? 2 : 1' },
    { key: 'adj_diff', on: 'adjust', derive: 'diff', version: 1, expr: DIFF('cc') },
    { key: 'adj_rem', label: '残り ＝ 差 − その数えの調整のうち却下されていないもの（この調整を除く）', on: 'adjust', derive: 'rem', version: 1, expr: `diff - ${TAKEN('cc', '!(a.no == no && a.line == line)')}` },
    { key: 'adj_pdiff', on: 'adjust', derive: 'pdiff', version: 1, expr: `pair == "-" ? 0 : ${DIFF('pair')}` },
    { key: 'adj_prem', label: '対の数えの残り（同じ調整の行を除く）', on: 'adjust', derive: 'prem', version: 1, expr: `pair == "-" ? 0 : pdiff - ${TAKEN('pair', 'a.no != no')}` },
    { key: 'adj_check', label: '調整は在庫管理が、数え直しを終えた差のある数えに、残りを超えない数で。R-MIS は同じ荷主・同じ商品の不足と余りの対で', on: 'adjust', derive: 'check', refuse: true, version: 1,
      expr: `!${ROLE('by', 'KI')} ? by + " may not issue an adjustment" : !reason_codes.contains(reason) ? reason + " is not a reason" : !tally.exists(t, t.cc == cc) ? "no count " + cc : !recount.exists(r, r.cc == cc && r.at <= at) ? cc + " has no recount yet" : diff == 0 ? cc + " has no difference" : ${REJECTED('self')} ? "OK" : qty == 0 || (qty < 0) != (rem < 0) || abs(qty) > abs(rem) ? cc + " remaining " + string(rem) + ", not " + string(qty) : reason != "R-MIS" ? (pair == "-" ? "OK" : "only R-MIS pairs counts") : !tally.exists(t, t.cc == pair) ? "no count " + pair : [tally.filter(t, t.cc == pair)[0]].map(t, t.client != client || t.sku != sku ? cc + " " + client + " " + sku + " and " + pair + " " + t.client + " " + t.sku + ": not the same client and item" : line == 1 ? (qty > 0 || prem <= 0 || qty + prem < 0 ? pair + " remaining " + string(prem) + ", not " + string(0 - qty) : "OK") : adjust.exists(a, a.no == no && a.line == 1 && a.cc == pair && a.pair == cc && a.qty == 0 - qty) ? "OK" : "line 2 must mirror line 1 of " + no)[0]`.replace('decision.exists(d, d.adj == self.no', 'decision.exists(d, d.adj == no') },
    { key: 'adj_no', label: '調整の番号は入った順に付く（断られた操作には付かない）。R-MIS の 2 行は同じ番号', on: 'adjust', refuse: true, version: 1,
      expr: `!adjust.exists(a, a.no == no && a.line == line && a.at != at) && (line == 2 || no == "ADJ-" + ${PAD('size(adjust.filter(a, a.no < no && a.line == 1)) + 1')})` },
    // 承認・却下
    { key: 'dec_step', on: 'decision', derive: 'step', version: 1, expr: 'size(decision.filter(d, d.adj == adj && d.verdict == "APPROVE" && d.at < at)) + 1' },
    { key: 'dec_month', label: '調整は最後の段の承認の時刻の月に入る。その月が締めてあれば次の月', on: 'decision', derive: 'month', version: 1,
      expr: `close_ok.exists(c, c.month == ${MONTH('at')} && c.at < at) ? ${MONTH(`addMonths(${DAY('at')}, 1)`)} : ${MONTH('at')}` },
    { key: 'dec_check', label: 'その段階の役割の人だけが、段の順に承認・却下できる。却下した調整はもう承認できない', on: 'decision', derive: 'check', refuse: true, version: 1,
      expr: `!adjust.exists(a, a.no == adj && a.line == 1) ? "no adjustment " + adj : [adjust.filter(a, a.no == adj && a.line == 1)[0]].map(A, decision.exists(d, d.adj == adj && d.verdict == "REJECT" && d.at < at) ? adj + " was rejected" : step > A.steps ? adj + " is already approved" : [A.tier == "KM+DO" ? (step == 1 ? "KM" : "DO") : A.tier].map(R, person.exists(p, p.num == by && p.role == R) ? "OK" : adj + " step " + string(step) + " of " + string(A.steps) + " is for " + R + ", not " + by)[0])[0]` },
    // 締め
    { key: 'close_ok_check', label: '締めを確定するのは倉庫長だけ、Clay が主張した月を一度だけ', on: 'close_ok', derive: 'check', refuse: true, version: 1,
      expr: `!${ROLE('by', 'KM')} ? "only the warehouse head (KM) confirms a close, not " + by : !close.exists(c, c.month == month && c.at < at) ? "no close claimed for " + month : close_ok.exists(c, c.month == month && c.at != at) ? month + " is already closed" : "OK"` },
  ],
  allocations: [],
  intakes: [
    { key: 'opening', label: '期首の在庫の CSV（行の鍵は荷主・商品・棚）', type: 'opening', columns: { client: 'Client', sku: 'SKU', loc: 'Loc', qty: 'Qty' }, row_key: ['client', 'sku', 'loc'] },
    { key: 'wms', label: 'WMS の出入りの CSV（毎日 22:00。行の鍵は記録の番号）', type: 'movement', columns: { rec: 'Record', at: 'Time', kind: 'Type', client: 'Client', sku: 'SKU', loc: 'Loc', qty: 'Qty', check: 'Check' }, row_key: ['rec'] },
  ],
  approvals: [
    { key: 'adjust_confirm', label: '調整の承認（段階は出した時点の理由と額）', type: 'adjust', steps: [
      { label: 'シフト長', role: 'member', when: 'tier == "KZ"' },
      { label: '倉庫長', role: 'owner', when: 'tier != "KZ"' },
      { label: '運営部長', role: 'owner', when: 'tier == "KM+DO"' },
    ] },
    { key: 'close_confirm', label: '月の締め', type: 'close', steps: [{ label: '倉庫長', role: 'owner' }] },
  ],
  norm_approvals: [],
  matches: [],
  closings: [],
  subjects: [
    { key: 'cc', label: '数え（数え直し・調整）', type: 'tally', by: ['cc'], related: [{ type: 'recount', on: { cc: 'cc' } }, { type: 'adjust', on: { cc: 'cc' } }] },
  ],
}

// ---- 報告
const M = MONTH('as_of')
const FINAL = (a) => `decision.filter(d, d.adj == ${a}.no && d.verdict == "APPROVE" && d.step == ${a}.steps)`
const IN_MONTH = (a) => `[${FINAL(a)}].map(ds, size(ds) > 0 && ds[0].month == ${M})[0]`
const REPORT_COLS = ['No', 'Approved', 'Count', 'Counted', 'SKU', 'Loc', 'Qty', 'Reason', 'Unit_Value', 'Value']
const report = (client) => ({
  key: `report_${client.replace('-', '').toLowerCase()}`, label: `荷主への調整の報告（Client adjustment report）${client}。月は as_of の月`, type: 'adjust',
  where: `client == "${client}" && ${IN_MONTH('self')}`.replace(/self\./g, ''),
  columns: {
    No: 'no', Line: 'line',
    Approved: `[${FINAL('self')}].map(ds, ${DAY('ds[0].at')})[0]`.replace(/self\./g, ''),
    // Qty と Unit Value は NET の行で足されないように文字にする。string() は末尾の 0 を落とすので、申告価額はグロシュの整数から 2 桁で書く
    Count: 'cc', Counted: DAY('eff'), SKU: 'sku', Loc: 'loc', Qty: 'string(qty)', Reason: 'reason',
    Unit_Value: '[int(round(unit / one_pln * 100))].map(g, string(int(floor(g / 100))) + "." + (g % 100 < 10 ? "0" : "") + string(g % 100))[0]', Value: 'value',
  },
  order: [{ column: 'No' }, { column: 'Line' }],
  export: { columns: REPORT_COLS.map((c) => ({ column: c, name: c.replace('_', ' ') })), places: 2, total: { label: 'NET', column: 'No' } },
})
const LINES = (cond) => `adjust.filter(a, a.client == code && ${cond} && ${IN_MONTH('a')})`
const SUMV = (list) => `sum([${ZERO}] + ${list}.map(a, a.value))`
def.views = [
  { key: 'variance', label: '差の一覧（Count variance list）', type: 'tally',
    columns: {
      Count: 'cc', Counted: 'at', Client: 'client', SKU: 'sku', Loc: 'loc', Book: 'book', First: 'n', By1: 'by',
      Recount: '[recount.filter(r, r.cc == cc)].map(rs, size(rs) > 0 ? string(rs[0].n) : "")[0]',
      By2: '[recount.filter(r, r.cc == cc)].map(rs, size(rs) > 0 ? rs[0].by : "")[0]',
      Diff: 'diff', Adjusted: 'adjd', Pending: 'pend', Open: 'diff - adjd - pend',
      Status: 'diff == 0 ? "NO_DIFF" : adjd == diff ? "DONE" : "OPEN"',
    },
    order: [{ column: 'Count' }],
    export: { columns: ['Count', 'Counted', 'Client', 'SKU', 'Loc', 'Book', 'First', 'By1', 'Recount', 'By2', 'Diff', 'Adjusted', 'Pending', 'Open', 'Status'].map((c) => ({ column: c })), places: 0 } },
  { key: 'stock', label: '今の帳簿（as_of の日の 23:59 の帳簿、荷主 × 商品 × 棚）', type: 'slot',
    columns: { Client: 'client', SKU: 'sku', Loc: 'loc', Book: BOOK('client', 'sku', 'loc', 'as_of + " 23:59"', '"-"') },
    order: [{ column: 'Client' }, { column: 'SKU' }, { column: 'Loc' }],
    export: { columns: ['Client', 'SKU', 'Loc', 'Book'].map((c) => ({ column: c })), places: 0 } },
  report('K-01'),
  report('K-02'),
  { key: 'compensation', label: '荷主ごとの月の補償（月は as_of の月）', type: 'shipper',
    columns: {
      Client: 'code', Month: M,
      NET: SUMV(LINES('true')),
      COMPENSATION: `abs(${SUMV(LINES(COMP('a.reason', 'full')))}) + max(0, 0 - ${SUMV(LINES(COMP('a.reason', 'net_shortage')))})`,
    },
    order: [{ column: 'Client' }],
    export: { columns: ['Client', 'Month', 'NET', 'COMPENSATION'].map((c) => ({ column: c })), places: 2 } },
  { key: 'adjustments', label: '調整の一覧（段階と状態）', type: 'adjust',
    columns: { No: 'no', Line: 'line', Count: 'cc', Client: 'client', SKU: 'sku', Loc: 'loc', Qty: 'qty', Reason: 'reason', Value: 'value', Tier: 'tier',
      State: `${REJECTED('self')} ? "REJECTED" : ${APPROVED('self')} ? "APPROVED" : "PENDING"`.replace(/self\./g, ''),
      Approvals: 'size(decision.filter(d, d.adj == no && d.verdict == "APPROVE"))' },
    order: [{ column: 'No' }, { column: 'Line' }] },
]

const long = []
const check = (where, e) => { if (e && e.length > 2000) long.push(`${where} ${e.length}`) }
for (const n of def.norms) check(n.key, n.expr)
for (const v of def.views) { for (const [c, e] of Object.entries(v.columns)) check(`${v.key}.${c}`, e); check(`${v.key}.where`, v.where) }
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
