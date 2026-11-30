#!/usr/bin/env node
// S010 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（その月の分・保留金・営業日・払う額）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S010/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const list = (from, to) => `[${Array.from({ length: to - from + 1 }, (_, i) => from + i).join(', ')}]`
const AUD = (amount) => ({ amount: String(amount), currency: 'AUD' })
const ZERO = '(0 * stage2_threshold)' // AUD の 0（行のない sum は単位のない 0 になるので、金額の項目に入れるときはこれを足す）

// 営業日：土日、祝日、毎年の閉じる期間（12 月 27〜31 日）を除く
const BIZ = (d) => `(${d}.getDayOfWeek() != 0 && ${d}.getDayOfWeek() != 6 && !holidays.contains(${d}) && !(${d}.getMonth() == closed_month.amount && ${d}.getDayOfMonth() >= closed_from_day.amount && ${d}.getDayOfMonth() <= closed_to_day.amount))`
// D の後の n 番目の営業日（D は数えない）
const NTH = (d, n) => `addDays(${d}, ${list(1, 45)}.filter(i, ${BIZ(`addDays(${d}, i)`)})[int(${n}) - 1])`

// 請求（claim）の上で：その日の内訳の行、行の累計の %、前の（送付した）請求までにその行で請求した額
const LINES = (r) => `sov_line.filter(l, l.project == project && l.from <= ${r})`
const PCT = (line, r) => `sum(progress.filter(p, p.project == project && p.line == ${line} && p.ref_date == ${r}).map(p, p.pct))`
const SERVED = (no) => `serve.exists(s, s.claim_no == ${no})`
const PREVLINE = `sum(claim_line.filter(x, x.project == project && x.line == l.line && x.ref_date < ref_date && ${SERVED('x.claim_no')}).map(x, x.amount))`
const LINE_AMT = `l.amount * ${PCT('l.line', 'ref_date')} / 100 - ${PREVLINE}`
const PRIOR = `claim.filter(c, c.project == project && c.ref_date < ref_date && ${SERVED('c.claim_no')})`
const OPEN = (f) => `sum(opening.filter(o, o.project == project).map(o, o.${f}))`

// 送付（serve）の上で、日 D の払う額：期限までに届いた通知の額、期限を過ぎて通知がなければ請求の額、ほかは決まっていない
const IN_TIME = (no, by, d) => `ps.exists(p, p.claim_no == ${no} && p.received_on <= ${by} && p.received_on <= ${d})`
const PS_AMT = (no, by) => `ps.filter(p, p.claim_no == ${no} && p.received_on <= ${by})[0].amount`
const TOTAL = (no) => `claim.filter(c, c.claim_no == ${no})[0].total`
const PAID = (no, d, extra = '') => `sum(receipt.filter(r, r.date <= ${d}${extra} && (r.reference == ${no} || confirmed(apply).exists(a, a.txn == r.txn && a.claim_no == ${no}))).map(r, r.amount))`
const DECIDED = `(${IN_TIME('claim_no', 'notice_by', 'as_of')} || as_of > notice_by)`
const SCHED = `(${IN_TIME('claim_no', 'notice_by', 'as_of')} ? ${PS_AMT('claim_no', 'notice_by')} : ${TOTAL('claim_no')})`

// 契約（contract）の上で、日 D までに送付した請求
const SERVED_BY = `claim.filter(c, c.project == project && serve.exists(s, s.claim_no == c.claim_no && s.served_on <= as_of))`
const PC_DAY = `(pc.exists(x, x.project == project) ? pc.filter(x, x.project == project)[0].pc_date : opening.exists(o, o.project == project) ? opening.filter(o, o.project == project)[0].pc_date : "")`

const HOLIDAYS = ['2026-10-05', '2026-12-25', '2026-12-28', '2027-01-01', '2027-01-26']
const LINE_KEYS = ['01', '02', '03', '04', 'V01', 'V02']

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Wattlegrove Interiors の Commercial Manager・Director・Project Manager・Bookkeeper が、下請けの契約の内訳と出来高の累計から毎月の出来高の請求を作り、保留金を上限まで差し引いて PC と DLP の終わりに解放し、支払いの通知と期日を営業日で追い、銀行の入金を請求に当て、請求と保留金の一覧を出すために使う',
  sections: {
    things: ['元請け（短縮名・銀行の明細に出る名前）', '現場（P-301・P-287）'],
    commitments: ['契約の内訳の行（元の行と、承認された Variation の行）', 'Variation（出した額）', '出来高の請求と保留金の解放の請求（請求番号 P<現場>-PCnn・RRnn）', '請求の行（内訳の行ごとのその月の分）'],
    facts: ['出来高の累計の %（Project Manager）', '送付', '支払いの通知（Payment Schedule）', '銀行の入金', '合わない入金の当てはめ（Bookkeeper）', 'PC の記録', '期首の保留金の残高'],
    matches: ['入金 → 請求（参照欄の請求番号、または Bookkeeper の当てはめ）'],
    norms: ['その月の分：行の額 × 累計の % − 前の請求までの累計', '保留金：その月の分の 10%、契約の額の 5% まで', 'PC の後の最初の請求で残りの 50% を解放、DLP の終わりの次の営業日から残りを解放', 'GST 10%（1 セント未満は四捨五入）', '段階 2 の閾値 AUD 150,000'],
    time: ['Reference Date は毎月 25 日', '通知の期限は送付から 10 営業日、支払いの期日は 20 営業日', '営業日は土日・NSW の祝日・12 月 27〜31 日を除く', 'DLP は PC から 12 か月'],
    intake: ['銀行の明細の CSV', '支払いの通知の PDF（Clay が下書き）', '出来高（Project Manager）', '期首の残高（Retentions.xlsx から Commercial Manager）'],
    approvals: ['請求：Commercial Manager、AUD 150,000 以上は Director（出来高を入れた Project Manager と Clay は不可）', '送付・通知の確定・Variation の承認・PC：Commercial Manager', '合わない入金：Bookkeeper（理由つき）', '参照欄の合う入金：Clay が規程で'],
  },
  types: [
    { key: 'contractor', label: '元請け', kind: 'party', fields: [
      { key: 'name', label: '名前', type: 'text' },
      { key: 'short', label: '短縮名', type: 'text' },
      { key: 'bank_name', label: '明細に出る名前', type: 'text' },
    ] },
    { key: 'contract', label: '下請けの契約', kind: 'commitment', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'site', label: '現場の名前', type: 'text' },
      { key: 'contractor', label: '元請け（短縮名）', type: 'text' },
      { key: 'original_sum', label: '元の契約の額（GST 抜き）', type: 'money', currency: 'AUD' },
    ] },
    { key: 'sov_line', label: '契約の内訳の行', kind: 'commitment', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'line', label: '行', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'amount', label: '額（GST 抜き）', type: 'money', currency: 'AUD' },
      { key: 'from', label: '契約に入った日', type: 'date' },
      { key: 'ci', label: '指示書（Variation のとき）', type: 'text' },
    ] },
    { key: 'variation', label: 'Variation', kind: 'commitment', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'code', label: '番号', type: 'text' },
      { key: 'name', label: '名前', type: 'text' },
      { key: 'submitted', label: '出した額', type: 'money', currency: 'AUD' },
      { key: 'submitted_on', label: '出した日', type: 'date' },
    ] },
    { key: 'progress', label: '出来高の累計', kind: 'fact', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'ref_date', label: 'Reference Date', type: 'date' },
      { key: 'line', label: '行', type: 'text' },
      { key: 'pct', label: '累計の %', type: 'number' },
    ] },
    { key: 'claim', label: '請求', kind: 'commitment', fields: [
      { key: 'claim_no', label: '請求番号', type: 'text' },
      { key: 'project', label: '現場', type: 'text' },
      { key: 'kind', label: '種類', type: 'choice', options: ['Progress', 'Release'] },
      { key: 'ref_date', label: 'Reference Date（解放の請求は作った日）', type: 'date' },
      { key: 'gross', label: 'その月の分', type: 'money', currency: 'AUD' },
      { key: 'contract_sum', label: 'その日の契約の額', type: 'money', currency: 'AUD' },
      { key: 'withheld_before', label: '前の請求までに差し引いた累計', type: 'money', currency: 'AUD' },
      { key: 'released_before', label: '前の請求までに解放した累計', type: 'money', currency: 'AUD' },
      { key: 'withheld', label: '差し引く保留金', type: 'money', currency: 'AUD' },
      { key: 'pc_date', label: 'PC の日', type: 'date' },
      { key: 'dlp_end', label: 'DLP の終わり', type: 'date' },
      { key: 'release_from', label: '解放の請求を作れる日', type: 'date' },
      { key: 'released', label: '解放する保留金', type: 'money', currency: 'AUD' },
      { key: 'ex_gst', label: 'GST 抜きの額', type: 'money', currency: 'AUD' },
      { key: 'gst', label: 'GST', type: 'money', currency: 'AUD' },
      { key: 'total', label: '請求の額（GST 込み）', type: 'money', currency: 'AUD' },
    ] },
    { key: 'claim_line', label: '請求の行', kind: 'commitment', fields: [
      { key: 'claim', label: '請求', type: 'ref', ref: 'claim' },
      { key: 'claim_no', label: '請求番号', type: 'text' },
      { key: 'project', label: '現場', type: 'text' },
      { key: 'ref_date', label: 'Reference Date', type: 'date' },
      { key: 'line', label: '行', type: 'text' },
      { key: 'line_amount', label: '行の額', type: 'money', currency: 'AUD' },
      { key: 'pct', label: '使った累計の %', type: 'number' },
      { key: 'amount', label: 'その月の分', type: 'money', currency: 'AUD' },
    ] },
    { key: 'serve', label: '送付', kind: 'fact', fields: [
      { key: 'claim_no', label: '請求番号', type: 'text' },
      { key: 'served_on', label: '送付の日', type: 'date' },
      { key: 'notice_by', label: '通知の期限', type: 'date' },
      { key: 'due_on', label: '支払いの期日', type: 'date' },
    ] },
    { key: 'ps', label: '支払いの通知', kind: 'fact', fields: [
      { key: 'claim_no', label: '請求番号', type: 'text' },
      { key: 'received_on', label: '受け取った日', type: 'date' },
      { key: 'amount', label: '払う額（GST 込み）', type: 'money', currency: 'AUD' },
      { key: 'reason', label: '減らした理由', type: 'text' },
      { key: 'late', label: '期限の後に届いた', type: 'boolean' },
    ] },
    { key: 'receipt', label: '銀行の入金', kind: 'fact', fields: [
      { key: 'txn', label: 'Transaction ID', type: 'text' },
      { key: 'date', label: 'Date', type: 'date' },
      { key: 'amount', label: 'Amount', type: 'money', currency: 'AUD' },
      { key: 'description', label: 'Description', type: 'text' },
      { key: 'reference', label: 'Reference', type: 'text' },
      { key: 'candidate', label: '候補の請求（参照欄が合わないとき）', type: 'text' },
    ] },
    { key: 'apply', label: '合わない入金の当てはめ', kind: 'fact', fields: [
      { key: 'txn', label: 'Transaction ID', type: 'text' },
      { key: 'claim_no', label: '当てる請求', type: 'text' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
    { key: 'pc', label: 'PC の記録', kind: 'fact', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'pc_date', label: 'PC の日', type: 'date' },
      { key: 'certificate', label: '証明書', type: 'text' },
    ] },
    { key: 'opening', label: '期首の保留金の残高', kind: 'fact', fields: [
      { key: 'project', label: '現場', type: 'text' },
      { key: 'contract_sum', label: '契約の額', type: 'money', currency: 'AUD' },
      { key: 'withheld', label: '差し引いた累計', type: 'money', currency: 'AUD' },
      { key: 'released', label: '解放した累計', type: 'money', currency: 'AUD' },
      { key: 'pc_date', label: 'PC の日', type: 'date' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
  ],
  norms: [
    // 値（単位つき）
    { key: 'retention_rate', label: '保留金の率（その月の分に対して）', value: { amount: '10', unit: 'percent' }, version: 1 },
    { key: 'retention_cap', label: '保留金の上限（その日の契約の額に対して）', value: { amount: '5', unit: 'percent' }, version: 1 },
    { key: 'pc_release', label: 'PC での解放（保留の残りに対して）', value: { amount: '50', unit: 'percent' }, version: 1 },
    { key: 'dlp', label: 'DLP（PC から）', value: { amount: '12', unit: 'month' }, version: 1 },
    { key: 'notice_days', label: '支払いの通知の期限（送付から）', value: { amount: '10', unit: 'business_day' }, version: 1 },
    { key: 'due_days', label: '支払いの期日（送付から）', value: { amount: '20', unit: 'business_day' }, version: 1 },
    { key: 'stage2_threshold', label: '段階 2（Director）の閾値（請求の額、GST 込み）', value: AUD(150000), version: 1 },
    { key: 'gst_rate', label: 'GST', value: { amount: '10', unit: 'percent' }, version: 1 },
    { key: 'holidays', label: '営業日から除く祝日（NSW）', value: HOLIDAYS.join(' '), version: 1 },
    { key: 'closed_month', label: '毎年の営業日から除く期間：月', value: { amount: '12' }, version: 1 },
    { key: 'closed_from_day', label: '毎年の営業日から除く期間：最初の日', value: { amount: '27' }, version: 1 },
    { key: 'closed_to_day', label: '毎年の営業日から除く期間：最後の日', value: { amount: '31' }, version: 1 },

    // 出来高：0〜100、承認された（その Reference Date までに契約に入った）内訳の行にだけ
    { key: 'progress_range', label: '累計の % は 0〜100', on: 'progress', refuse: true, version: 1, expr: 'pct >= 0 && pct <= 100' },
    { key: 'progress_line', label: '出来高を入れられるのは契約の内訳の行だけ（承認待ちの Variation には入れられない）', on: 'progress', refuse: true, version: 1,
      expr: 'sov_line.exists(l, l.project == project && l.line == line && l.from <= ref_date)' },

    // Variation の行：出した Variation がある
    { key: 'sov_variation', label: 'Variation の行は、出した Variation と指示書がある', on: 'sov_line', refuse: true, version: 1,
      expr: '!line.startsWith("V") || (variation.exists(v, v.project == project && v.code == line) && has(ci) && size(ci) > 0)' },

    // 請求：その月の分、契約の額、保留金、解放、GST
    { key: 'claim_gross', on: 'claim', derive: 'gross', version: 1,
      expr: `kind == "Progress" ? ${ZERO} + sum(${LINES('ref_date')}.map(l, ${LINE_AMT})) : ${ZERO}` },
    { key: 'claim_contract_sum', on: 'claim', derive: 'contract_sum', version: 1, expr: `${ZERO} + sum(${LINES('ref_date')}.map(l, l.amount)) + ${OPEN('contract_sum')}` },
    { key: 'claim_withheld_before', on: 'claim', derive: 'withheld_before', version: 1, expr: `${ZERO} + sum(${PRIOR}.map(c, c.withheld)) + ${OPEN('withheld')}` },
    { key: 'claim_released_before', on: 'claim', derive: 'released_before', version: 1, expr: `${ZERO} + sum(${PRIOR}.map(c, c.released)) + ${OPEN('released')}` },
    { key: 'claim_withheld', on: 'claim', derive: 'withheld', version: 1,
      expr: `kind == "Progress" ? min(gross * retention_rate.amount / 100, max(contract_sum * retention_cap.amount / 100 - withheld_before, ${ZERO})) : ${ZERO}` },
    { key: 'claim_pc_date', on: 'claim', derive: 'pc_date', version: 1,
      expr: 'pc.exists(x, x.project == project) ? pc.filter(x, x.project == project)[0].pc_date : opening.exists(o, o.project == project) ? opening.filter(o, o.project == project)[0].pc_date : "9999-12-31"' },
    { key: 'claim_dlp_end', on: 'claim', derive: 'dlp_end', version: 1, expr: 'pc_date == "9999-12-31" ? pc_date : addMonths(pc_date, int(dlp.amount))' },
    { key: 'claim_release_from', on: 'claim', derive: 'release_from', version: 1, expr: `dlp_end == "9999-12-31" ? dlp_end : ${NTH('dlp_end', '1')}` },
    { key: 'claim_released', on: 'claim', derive: 'released', version: 1,
      expr: `kind == "Progress" ? (pc_date <= ref_date && released_before <= ${ZERO} ? (withheld_before + withheld - released_before) * pc_release.amount / 100 : ${ZERO}) : withheld_before - released_before` },
    { key: 'claim_ex_gst', on: 'claim', derive: 'ex_gst', version: 1, expr: 'gross - withheld + released' },
    { key: 'claim_gst', on: 'claim', derive: 'gst', version: 1, expr: 'round(ex_gst * gst_rate.amount / 100, 2)' },
    { key: 'claim_total', on: 'claim', derive: 'total', version: 1, expr: 'ex_gst + gst' },
    { key: 'claim_release_window', label: '解放の請求は DLP の終わりの次の営業日から（release_from）', on: 'claim', refuse: true, version: 1,
      expr: 'kind != "Release" || ref_date >= release_from' },
    { key: 'claim_release_held', label: '解放の請求は保留の残りがあるときだけ', on: 'claim', refuse: true, version: 1, expr: `kind != "Release" || released > ${ZERO}` },
    { key: 'claim_contract', label: '請求は契約のある現場に', on: 'claim', refuse: true, version: 1, expr: 'contract.exists(k, k.project == project) && !claim.exists(c, c.claim_no == claim_no)' },

    // 送付：通知の期限と支払いの期日（営業日）
    { key: 'serve_claim', label: '送付するのは下書きのある請求', on: 'serve', refuse: true, version: 1, expr: 'claim.exists(c, c.claim_no == claim_no)' },
    { key: 'serve_approved', label: '送付するのは、すべての段階の承認を終えた請求だけ', on: 'serve', version: 1, expr: 'confirmed(claim).exists(c, c.claim_no == claim_no)' },
    { key: 'serve_notice_by', on: 'serve', derive: 'notice_by', version: 1, expr: NTH('served_on', 'notice_days.amount') },
    { key: 'serve_due_on', on: 'serve', derive: 'due_on', version: 1, expr: NTH('served_on', 'due_days.amount') },

    // 支払いの通知：期限の後に届いたもの
    { key: 'ps_claim', label: '通知は送付した請求に', on: 'ps', refuse: true, version: 1, expr: 'serve.exists(s, s.claim_no == claim_no)' },
    { key: 'ps_late', on: 'ps', derive: 'late', version: 1, expr: 'serve.exists(s, s.claim_no == claim_no && received_on > s.notice_by)' },

    // 入金：参照欄の合わない行は確認待ち。候補は、明細に出る名前の元請けの、払う額 − 当たった入金が Amount に等しい請求
    { key: 'receipt_matched', label: '確認待ち：参照欄が請求番号に合わない入金（Bookkeeper が理由つきで当てる）', on: 'receipt', version: 1,
      expr: 'claim.exists(c, c.claim_no == reference) || confirmed(apply).exists(a, a.txn == txn)' },
    { key: 'receipt_candidate', on: 'receipt', derive: 'candidate', version: 1,
      expr: `claim.exists(c, c.claim_no == reference) || !contractor.exists(k, k.bank_name == description) ? "-" : [serve.filter(s, contract.exists(t, t.contractor == contractor.filter(k, k.bank_name == description)[0].short && t.project == claim.filter(c, c.claim_no == s.claim_no)[0].project) && (${IN_TIME('s.claim_no', 's.notice_by', 'date')} || date > s.notice_by) && (${IN_TIME('s.claim_no', 's.notice_by', 'date')} ? ${PS_AMT('s.claim_no', 's.notice_by')} : ${TOTAL('s.claim_no')}) - ${PAID('s.claim_no', 'date', ' && r.txn != txn')} == amount)].map(m, size(m) == 0 ? "-" : m[0].claim_no)[0]` },

    // 当てはめ：理由つきで、参照欄の合わない入金を、ある請求に
    { key: 'apply_reason', label: '当てはめは理由つき', on: 'apply', refuse: true, version: 1, expr: 'size(reason) > 0' },
    { key: 'apply_target', label: '参照欄の合わない入金を、送付した請求に当てる', on: 'apply', refuse: true, version: 1,
      expr: 'receipt.exists(r, r.txn == txn && !claim.exists(c, c.claim_no == r.reference)) && serve.exists(s, s.claim_no == claim_no)' },

    // 期首の残高：理由つき
    { key: 'opening_reason', label: '期首の残高は理由つき', on: 'opening', refuse: true, version: 1, expr: 'size(reason) > 0' },
  ],
  intakes: [
    { key: 'bank_csv', label: '銀行の明細', type: 'receipt',
      columns: { txn: 'Transaction ID', date: 'Date', amount: 'Amount', description: 'Description', reference: 'Reference' }, row_key: ['txn'], occurred: 'date', currency: 'AUD' },
    { key: 'ps_pdf', label: '支払いの通知（元請けの PDF）', reads: 'file', type: 'ps',
      columns: { claim_no: 'Claim No', received_on: 'Date Received', amount: 'Scheduled Amount (incl. GST)', reason: 'Reasons for withholding' }, occurred: 'received_on', currency: 'AUD' },
  ],
  approvals: [
    { key: 'contractor_confirm', label: '元請け', type: 'contractor', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'contract_confirm', label: '契約', type: 'contract', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'sov_confirm', label: '内訳の行と Variation の承認の記録', type: 'sov_line', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'variation_confirm', label: 'Variation を出す', type: 'variation', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'progress_confirm', label: '出来高の入力', type: 'progress', steps: [{ label: 'Project Manager', role: 'member' }] },
    { key: 'claim_approval', label: '請求の承認', type: 'claim', steps: [
      { label: 'Commercial Manager', role: 'owner', not_by: ['claimant'] },
      { label: 'Director（請求の額が閾値以上）', role: 'owner', when: 'total >= stage2_threshold', not_by: ['claimant'] },
    ] },
    { key: 'serve_confirm', label: '送付', type: 'serve', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'ps_confirm', label: '支払いの通知の確定', type: 'ps', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'receipt_confirm', label: '銀行の明細の行', type: 'receipt', steps: [{ label: '明細の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'apply_confirm', label: '合わない入金の当てはめ', type: 'apply', steps: [{ label: 'Bookkeeper', role: 'member' }] },
    { key: 'pc_confirm', label: 'PC の記録', type: 'pc', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
    { key: 'opening_confirm', label: '期首の残高', type: 'opening', steps: [{ label: 'Commercial Manager', role: 'owner' }] },
  ],
  norm_approvals: [],
  matches: [],
  allocations: [
    { key: 'claim_lines', label: '請求の行（内訳の行ごとのその月の分）', from: 'claim', amount: 'gross', to: 'claim_line', into: 'amount', ref: 'claim',
      lines: `kind == "Progress" ? ${LINES('ref_date')}.map(l, {"claim_no": claim_no, "project": project, "ref_date": ref_date, "line": l.line, "line_amount": l.amount, "pct": ${PCT('l.line', 'ref_date')}, "amount": ${ZERO} + ${LINE_AMT}}) : [{"claim_no": claim_no, "project": project, "ref_date": ref_date, "line": "-", "line_amount": ${ZERO}, "pct": 0, "amount": ${ZERO}}]` },
    // 解放の請求はその月の分が 0 で行がない。配分は型のすべての記録に当たり、行のない記録を断るので、0 の行を一つ出す（build.md「気づいたこと」）
  ],
  views: [
    { key: 'claims', label: '請求の一覧', type: 'serve',
      where: 'served_on <= as_of',
      columns: {
        Claim_No: 'claim_no',
        Project: 'claim.filter(c, c.claim_no == claim_no)[0].project',
        Head_Contractor: 'contract.filter(t, t.project == claim.filter(c, c.claim_no == claim_no)[0].project)[0].contractor',
        Served: 'served_on',
        Claimed: TOTAL('claim_no'),
        Scheduled: `${DECIDED} ? ${SCHED} : ""`,
        Basis: `${IN_TIME('claim_no', 'notice_by', 'as_of')} ? "Received" : as_of > notice_by ? "Deemed" : ""`,
        Paid: `${ZERO} + ${PAID('claim_no', 'as_of')}`,
        Disputed: `${DECIDED} ? ${TOTAL('claim_no')} - ${SCHED} : ${ZERO}`,
        Overdue: `${DECIDED} && as_of > due_on ? max(${SCHED} - ${PAID('claim_no', 'as_of')}, ${ZERO}) : ${ZERO}`,
        Due_Date: 'due_on',
        Status: `${DECIDED} && ${ZERO} + ${PAID('claim_no', 'as_of')} >= ${SCHED} ? "Paid" : ${DECIDED} && as_of > due_on && ${SCHED} - ${PAID('claim_no', 'as_of')} > ${ZERO} ? "Overdue" : "Not Due"`,
        Notice_By: 'notice_by',
        Late_Notices: 'size(ps.filter(p, p.claim_no == claim_no && p.received_on > notice_by && p.received_on <= as_of))',
      },
      order: [{ column: 'Served' }, { column: 'Claim_No' }],
      export: { places: 2, columns: [
        { column: 'Claim_No', name: 'Claim No' }, { column: 'Project' }, { column: 'Head_Contractor', name: 'Head Contractor' }, { column: 'Served' },
        { column: 'Claimed' }, { column: 'Scheduled' }, { column: 'Basis' }, { column: 'Paid' }, { column: 'Disputed' }, { column: 'Overdue' },
        { column: 'Due_Date', name: 'Due Date' }, { column: 'Status' },
      ] } },
    { key: 'retention', label: '保留金の一覧', type: 'contract',
      columns: {
        Project: 'project',
        Head_Contractor: 'contractor',
        Contract_Sum: `${ZERO} + sum(sov_line.filter(l, l.project == project && l.from <= as_of).map(l, l.amount)) + ${OPEN('contract_sum')}`,
        Cap: `(${ZERO} + sum(sov_line.filter(l, l.project == project && l.from <= as_of).map(l, l.amount)) + ${OPEN('contract_sum')}) * retention_cap.amount / 100`,
        Withheld: `${ZERO} + sum(${SERVED_BY}.map(c, c.withheld)) + ${OPEN('withheld')}`,
        Released: `${ZERO} + sum(${SERVED_BY}.map(c, c.released)) + ${OPEN('released')}`,
        Held: `${ZERO} + sum(${SERVED_BY}.map(c, c.withheld)) + ${OPEN('withheld')} - sum(${SERVED_BY}.map(c, c.released)) - ${OPEN('released')}`,
        DLP_End: `[${PC_DAY}].map(p, p == "" || p > as_of ? "" : addMonths(p, int(dlp.amount)))[0]`,
        Next_Release: `[${PC_DAY}].map(p, p == "" || p > as_of ? "" : [addMonths(p, int(dlp.amount))].map(e, sum(${SERVED_BY}.map(c, c.released)) + ${OPEN('released')} > ${ZERO} && sum(${SERVED_BY}.map(c, c.withheld)) + ${OPEN('withheld')} - sum(${SERVED_BY}.map(c, c.released)) - ${OPEN('released')} > ${ZERO} ? ${NTH('e', '1')} : "")[0])[0]`,
      },
      order: [{ column: 'Project' }],
      export: { places: 2, columns: [
        { column: 'Project' }, { column: 'Head_Contractor', name: 'Head Contractor' }, { column: 'Contract_Sum', name: 'Contract Sum' }, { column: 'Cap' },
        { column: 'Withheld' }, { column: 'Released' }, { column: 'Held' }, { column: 'DLP_End', name: 'DLP End' }, { column: 'Next_Release', name: 'Next Release' },
      ] } },
    { key: 'variations', label: 'Variation（出した額と承認された額）', type: 'variation',
      columns: {
        Project: 'project', Code: 'code', Name: 'name', Submitted: 'submitted', Submitted_On: 'submitted_on',
        Approved: `sov_line.exists(l, l.project == project && l.line == code && l.from <= as_of) ? sov_line.filter(l, l.project == project && l.line == code)[0].amount : ""`,
        CI: `sov_line.exists(l, l.project == project && l.line == code && l.from <= as_of) ? sov_line.filter(l, l.project == project && l.line == code)[0].ci : ""`,
        Approved_On: `sov_line.exists(l, l.project == project && l.line == code && l.from <= as_of) ? sov_line.filter(l, l.project == project && l.line == code)[0].from : ""`,
      },
      order: [{ column: 'Project' }, { column: 'Code' }] },
    { key: 'claim_lines', label: '請求の行（使った出来高と内訳の行）', type: 'claim_line',
      columns: { Claim_No: 'claim_no', Line: 'line', Ref_Date: 'ref_date', Line_Amount: 'line_amount', Pct: 'pct', Amount: 'amount',
        Progress_Entered: `size(progress.filter(p, p.project == project && p.line == line && p.ref_date == ref_date))` },
      order: [{ column: 'Claim_No' }, { column: 'Line' }] },
  ],
  closings: [],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
const long = []
for (const n of def.norms) if (n.expr && n.expr.length > 1500) long.push([n.key, n.expr.length])
for (const v of def.views) { for (const [k, e] of Object.entries(v.columns)) if (e.length > 1500) long.push([`${v.key}.${k}`, e.length]); if (v.where?.length > 1500) long.push([`${v.key}.where`, v.where.length]) }
for (const a of def.allocations) if (a.lines.length > 1500) long.push([a.key, a.lines.length])
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', 'long expressions:', JSON.stringify(long), LINE_KEYS.length, 'line keys')
