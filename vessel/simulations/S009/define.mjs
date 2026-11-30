#!/usr/bin/env node
// S009 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（予定表の期日・延滞・段階と引当）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S009/define.mjs [--with-v2]  → function.json
//   --with-v2：KIK の利息の版 2（9%、2026-11-01 から）を定義書に直接入れる（build.md C1：版の承認を流せないため）
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WITH_V2 = process.argv.includes('--with-v2')

const list = (from, to) => `[${Array.from({ length: to - from + 1 }, (_, i) => from + i).join(', ')}]`

// 暦の月の初めの日（y0 年の 1 月から数えて t か月目、t は 0 から）。器の式は日を足すことしかできず、
// 月を足せない（build.md「気づいたこと」）。年と月の数から月の初めの日を文字で組み立てる
const MONTH_START = (t) => `string(y0 + int((${t}) / 12)) + ((${t}) % 12 < 9 ? "-0" : "-") + string((${t}) % 12 + 1) + "-01"`

// 貸付 L のその日（as_of）までの返済：払われた日がその日以前で、口座番号が貸付番号に合うか Finance Manager が
// 当てたもの（確定した当てはめ）のうち、Reversal に打ち消されていないもの（打ち消しは計算する時点で数える）
const PAID = (L) => `sum(repayment.filter(r, r.kind == "Pay Bill" && r.day <= as_of && (r.account == ${L} || confirmed(apply).exists(a, a.receipt == r.receipt && a.loan == ${L})) && !repayment.exists(v, v.kind == "Reversal" && v.original == r.receipt)).map(r, r.paid_in))`
// 返済の合計 p を期日の古い回から、各回の中は利息から先に充てたときの、残っている元本
const OUT = (L, PR) => `${PR} - sum(installment.filter(i, i.loan == ${L}).map(i, min(max(p - i.before - i.interest, 0), i.principal)))`
// 延滞の日数：期日がその日以前の回のうち、払い残り（その回までの累計 − p）が許容を超える最も古い回の期日から
const LATE = (L) => `i.loan == ${L} && i.due_date <= as_of && i.cum - p > tolerance`
const DPD = (L) => `(installment.exists(i, ${LATE(L)}) ? daysBetween(min(installment.filter(i, ${LATE(L)}).map(i, i.due_date)), as_of) : 0)`
const RATE = (d) => `(${d} == 0 ? rate_normal : ${d} <= watch_max.amount ? rate_watch : ${d} <= substandard_max.amount ? rate_substandard : ${d} <= doubtful_max.amount ? rate_doubtful : rate_loss).amount`
const CLASS = (d) => `(${d} == 0 ? "Normal" : ${d} <= watch_max.amount ? "Watch" : ${d} <= substandard_max.amount ? "Substandard" : ${d} <= doubtful_max.amount ? "Doubtful" : "Loss")`
// その日に残っている貸付ごとの [残っている元本, 延滞の日数]
const BOOK = `disbursement.filter(l, l.date <= as_of).map(l, [${PAID('l.loan_no')}].map(p, [${OUT('l.loan_no', 'l.principal')}, ${DPD('l.loan_no')}])[0]).filter(x, x[0] > 0)`
const IN_BAND = 'x[1] >= lo && x[1] <= hi'
// 割合を小数 2 桁の % の文字にする
const PCT = (v) => `[round(${v}, 2)].map(s, string(int(s)) + "." + (int(s * 100) % 100 < 10 ? "0" : "") + string(int(s * 100) % 100) + "%")[0]`

const KES = (amount) => ({ amount: String(amount), currency: 'KES' })
const HOLIDAYS = ['2026-10-10', '2026-10-20', '2026-12-12', '2026-12-25', '2026-12-26', '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-01', '2027-06-01']

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Tumaini Mashinani Microfinance の融資担当・与信の責任者・CEO・Finance Manager が、申込みの承認から貸し出しを確定し、規程どおりの返済の予定表を作り、M-Pesa の返済の明細を貸付に当て、ある日の時点の延滞・段階・引当を計算して、月末の延滞と PAR の報告を締めるために使う',
  sections: {
    things: ['借り手', '貸付（貸付番号 L-xxxx）', '商品（KIK：週払い 16 回、BIA：月払い 6 回）', '延滞の段階（Normal・Watch・Substandard・Doubtful・Loss）'],
    commitments: ['申込み（元本・商品・担当）', '返済の予定表の回（貸し出しを規程で分けた行）'],
    facts: ['貸し出し（M-Pesa の一括送金 B2C の明細の行）', '返済（M-Pesa の Paybill の明細の行。Pay Bill と Reversal）', '合わない返済の当てはめ（Finance Manager の判断）'],
    matches: [],
    norms: ['利息：元本に対する定額（KIK は版つき）', '手数料：貸し出しの時に差し引く', '承認の閾値：元本 KES 100,000 を超えると CEO', '予定表：期日・日曜と祝日・端数', '充て方：期日の古い回から、各回は利息から先に', '延滞：許容 KES 50、払われた日で数える', '段階と引当：30・90・180 日の境と率'],
    time: ['週払いは 7 日ごと、月払いは同じ日（ない日は月の最後の日）', '日曜と祝日は次の日', '月の最後の日の時点で締める（EAT）'],
    intake: ['M-Pesa の B2C の明細の CSV（貸し出し）', 'M-Pesa の Paybill の明細の CSV（返済。毎日と月の分）', '申込み（融資担当の用紙を Clay が写す）', '合わない返済の当てはめ（Clay が候補を出し、Finance Manager が判断する）'],
    approvals: ['申込み：与信の責任者、KES 100,000 を超えると CEO（出した本人と Clay は不可）', '貸し出しと返済：Clay が規程で', '合わない返済の当てはめ：Finance Manager（理由つき）', '利率の版：CEO', '月の締め：Finance Manager'],
  },
  types: [
    { key: 'application', label: '申込み', kind: 'commitment', fields: [
      { key: 'loan_no', label: '貸付番号', type: 'text' },
      { key: 'product', label: '商品', type: 'choice', options: ['KIK', 'BIA'] },
      { key: 'borrower', label: '借り手', type: 'text' },
      { key: 'msisdn', label: '借り手の電話番号', type: 'text' },
      { key: 'officer', label: '融資担当', type: 'text' },
      { key: 'principal', label: '元本', type: 'money', currency: 'KES' },
    ] },
    { key: 'disbursement', label: '貸し出し', kind: 'fact', fields: [
      { key: 'receipt', label: 'Receipt No', type: 'text' },
      { key: 'time', label: '送った時刻', type: 'datetime' },
      { key: 'amount', label: '送った額', type: 'money', currency: 'KES' },
      { key: 'loan_no', label: '貸付番号', type: 'text' },
      { key: 'msisdn', label: '送り先の電話番号', type: 'text' },
      { key: 'date', label: '貸し出しの日', type: 'date' },
      { key: 'product', label: '商品', type: 'choice', options: ['KIK', 'BIA'] },
      { key: 'officer', label: '融資担当', type: 'text' },
      { key: 'principal', label: '元本', type: 'money', currency: 'KES' },
      { key: 'fee', label: '手数料', type: 'money', currency: 'KES' },
      { key: 'interest', label: '利息', type: 'money', currency: 'KES' },
      { key: 'repayable', label: '返す額の合計', type: 'money', currency: 'KES' },
      { key: 'count', label: '回数', type: 'number' },
      { key: 'pp', label: '各回の元本', type: 'money', currency: 'KES' },
      { key: 'ip', label: '各回の利息', type: 'money', currency: 'KES' },
    ] },
    { key: 'installment', label: '予定表の回', kind: 'commitment', fields: [
      { key: 'disb', label: '貸し出し', type: 'ref', ref: 'disbursement' },
      { key: 'loan', label: '貸付番号', type: 'text' },
      { key: 'product', label: '商品', type: 'choice', options: ['KIK', 'BIA'] },
      { key: 'k', label: '回', type: 'number' },
      { key: 'start', label: '貸し出しの日', type: 'date' },
      { key: 'principal', label: '元本', type: 'money', currency: 'KES' },
      { key: 'interest', label: '利息', type: 'money', currency: 'KES' },
      { key: 'due', label: '額', type: 'money', currency: 'KES' },
      { key: 'cum', label: 'この回までの累計', type: 'money', currency: 'KES' },
      { key: 'before', label: '前の回までの累計', type: 'money', currency: 'KES' },
      { key: 'y0', label: '貸し出しの年', type: 'number' },
      { key: 'm0', label: '貸し出しの月', type: 'number' },
      { key: 'dom', label: '貸し出しの日（月の中の）', type: 'number' },
      { key: 'orig', label: '元の期日', type: 'date' },
      { key: 'due_date', label: '期日', type: 'date' },
    ] },
    { key: 'repayment', label: '返済の明細の行', kind: 'fact', fields: [
      { key: 'receipt', label: 'Receipt No', type: 'text' },
      { key: 'time', label: 'Completion Time', type: 'datetime' },
      { key: 'kind', label: 'Transaction Type', type: 'choice', options: ['Pay Bill', 'Reversal'] },
      { key: 'paid_in', label: 'Paid In', type: 'money', currency: 'KES' },
      { key: 'account', label: 'Account', type: 'text' },
      { key: 'original', label: 'Original Receipt', type: 'text' },
      { key: 'msisdn', label: 'MSISDN', type: 'text' },
      { key: 'day', label: '払われた日', type: 'date' },
      { key: 'candidate', label: '候補の貸付（口座番号が合わないとき、電話番号から）', type: 'text' },
    ] },
    { key: 'apply', label: '合わない返済の当てはめ', kind: 'fact', fields: [
      { key: 'receipt', label: 'Receipt No', type: 'text' },
      { key: 'loan', label: '当てる貸付', type: 'text' },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
    { key: 'band', label: '延滞の段階', kind: 'party', fields: [
      { key: 'name', label: '段階', type: 'choice', options: ['Normal', 'Watch', 'Substandard', 'Doubtful', 'Loss', 'Total'] },
      { key: 'seq', label: '順', type: 'number' },
      { key: 'lo', label: '延滞の日数（から）', type: 'number' },
      { key: 'hi', label: '延滞の日数（まで）', type: 'number' },
    ] },
  ],
  norms: [
    // 値（単位つき）
    { key: 'approval_threshold', label: 'CEO の承認が要る元本', value: KES(100000), version: 1 },
    { key: 'tolerance', label: '延滞の日数に数えない払い残り', value: KES(50), version: 1 },
    { key: 'kik_every', label: 'KIK の間隔', value: { amount: '7', unit: 'day' }, version: 1 },
    { key: 'kik_count', label: 'KIK の回数', value: { amount: '16' }, version: 1 },
    { key: 'bia_every', label: 'BIA の間隔', value: { amount: '1', unit: 'month' }, version: 1 },
    { key: 'bia_count', label: 'BIA の回数', value: { amount: '6' }, version: 1 },
    { key: 'kik_fee', label: 'KIK の手数料（元本に対する率）', value: { amount: '0.02' }, version: 1 },
    { key: 'bia_fee', label: 'BIA の手数料（元本に対する率）', value: { amount: '0.015' }, version: 1 },
    { key: 'kik_rate', label: 'KIK の利息（期間の全体、元本に対する率）', value: { amount: '0.10' }, valid_from: '2026-01-01', ...(WITH_V2 ? { valid_to: '2026-10-31' } : {}), version: 1 },
    ...(WITH_V2 ? [{ key: 'kik_rate', label: 'KIK の利息（期間の全体、元本に対する率）', value: { amount: '0.09' }, valid_from: '2026-11-01', version: 2 }] : []),
    { key: 'bia_rate', label: 'BIA の利息（1 か月あたり、元本に対する率）', value: { amount: '0.03' }, valid_from: '2026-01-01', version: 1 },
    { key: 'holidays', label: '祝日', value: HOLIDAYS.join(' '), version: 1 },
    { key: 'week_sunday', label: '日曜の一つ（曜日を数える起点）', value: '2026-01-04', version: 1 },
    { key: 'watch_max', label: 'Watch の最後の日数', value: { amount: '30', unit: 'day' }, version: 1 },
    { key: 'substandard_max', label: 'Substandard の最後の日数', value: { amount: '90', unit: 'day' }, version: 1 },
    { key: 'doubtful_max', label: 'Doubtful の最後の日数', value: { amount: '180', unit: 'day' }, version: 1 },
    { key: 'rate_normal', label: 'Normal の引当の率', value: { amount: '0.01' }, version: 1 },
    { key: 'rate_watch', label: 'Watch の引当の率', value: { amount: '0.05' }, version: 1 },
    { key: 'rate_substandard', label: 'Substandard の引当の率', value: { amount: '0.25' }, version: 1 },
    { key: 'rate_doubtful', label: 'Doubtful の引当の率', value: { amount: '0.5' }, version: 1 },
    { key: 'rate_loss', label: 'Loss の引当の率', value: { amount: '1' }, version: 1 },

    // 申込み
    { key: 'app_principal', label: '元本は 0 より大きい', on: 'application', refuse: true, version: 1, expr: 'principal > 0' },

    // 貸し出し：申込みから元本・商品・担当を引き、手数料・利息（貸し出しの日の版）・回数・各回の額を出す
    { key: 'disb_date', on: 'disbursement', derive: 'date', version: 1, expr: 'addDays("2000-01-01", int(minutesBetween("2000-01-01 00:00", time).amount / 1440))' },
    { key: 'disb_has_app', label: '申込みがある', on: 'disbursement', refuse: true, version: 1, expr: 'application.exists(a, a.loan_no == loan_no)' },
    { key: 'disb_product', on: 'disbursement', derive: 'product', version: 1, expr: 'application.filter(a, a.loan_no == loan_no)[0].product' },
    { key: 'disb_officer', on: 'disbursement', derive: 'officer', version: 1, expr: 'application.filter(a, a.loan_no == loan_no)[0].officer' },
    { key: 'disb_principal', on: 'disbursement', derive: 'principal', version: 1, expr: 'application.filter(a, a.loan_no == loan_no)[0].principal' },
    { key: 'disb_fee', on: 'disbursement', derive: 'fee', version: 1, expr: 'principal * (product == "KIK" ? kik_fee.amount : bia_fee.amount)' },
    { key: 'disb_interest', on: 'disbursement', derive: 'interest', version: 1, expr: 'product == "KIK" ? principal * kik_rate.amount : principal * bia_rate.amount * bia_count.amount' },
    { key: 'disb_repayable', on: 'disbursement', derive: 'repayable', version: 1, expr: 'principal + interest' },
    { key: 'disb_count', on: 'disbursement', derive: 'count', version: 1, expr: 'product == "KIK" ? kik_count.amount : bia_count.amount' },
    { key: 'disb_pp', on: 'disbursement', derive: 'pp', version: 1, expr: 'floor(principal / count)' },
    { key: 'disb_ip', on: 'disbursement', derive: 'ip', version: 1, expr: 'floor(interest / count)' },
    { key: 'disb_amount', label: '送った額は 元本 − 手数料', on: 'disbursement', refuse: true, version: 1, expr: 'amount == principal - fee' },

    // 予定表の回：元の期日（週は 7×k 日後、月は k か月後の同じ日、ない日は月の最後の日）と、日曜・祝日をずらした期日
    { key: 'inst_y0', on: 'installment', derive: 'y0', version: 1, expr: `max(${list(2020, 2035)}.filter(x, string(x) + "-01-01" <= start))` },
    { key: 'inst_m0', on: 'installment', derive: 'm0', version: 1, expr: `max(${list(1, 12)}.filter(m, string(y0) + (m < 10 ? "-0" : "-") + string(m) + "-01" <= start))` },
    { key: 'inst_dom', on: 'installment', derive: 'dom', version: 1, expr: 'daysBetween(string(y0) + (m0 < 10 ? "-0" : "-") + string(m0) + "-01", start) + 1' },
    { key: 'inst_orig', on: 'installment', derive: 'orig', version: 1,
      expr: `[product == "KIK" ? kik_every : bia_every].map(e, e.unit == "day" ? addDays(start, int(e.amount) * k) : [m0 - 1 + int(e.amount) * k].map(t, [${MONTH_START('t')}, ${MONTH_START('t + 1')}]).map(f, addDays(f[0], min(dom, daysBetween(f[0], f[1])) - 1))[0])[0]` },
    { key: 'inst_due_date', on: 'installment', derive: 'due_date', version: 1,
      expr: 'addDays(orig, [0, 1, 2, 3, 4, 5, 6].filter(i, daysBetween(week_sunday, addDays(orig, i)) % 7 != 0 && !holidays.contains(addDays(orig, i)))[0])' },

    // 返済：払われた日、口座番号の合わない行の候補（電話番号が貸し出しの送り先に合う貸付）
    { key: 'rep_day', on: 'repayment', derive: 'day', version: 1, expr: 'addDays("2000-01-01", int(minutesBetween("2000-01-01 00:00", time).amount / 1440))' },
    { key: 'rep_candidate', on: 'repayment', derive: 'candidate', version: 1,
      expr: 'kind == "Pay Bill" && !disbursement.exists(d, d.loan_no == account) && disbursement.exists(d, d.msisdn == msisdn) ? disbursement.filter(d, d.msisdn == msisdn)[0].loan_no : "-"' },
    { key: 'rep_matched', label: '確認待ち：口座番号が貸付番号に合わない返済（Finance Manager が当てる）', on: 'repayment', version: 1,
      expr: 'kind != "Pay Bill" || disbursement.exists(d, d.loan_no == account) || confirmed(apply).exists(a, a.receipt == receipt)' },
    { key: 'rep_reversal', label: 'Reversal は明細にある返済を打ち消す', on: 'repayment', version: 1, expr: 'kind != "Reversal" || repayment.exists(r, r.receipt == original)' },

    // 当てはめ：理由つきで、口座番号の合わない Pay Bill の行を、ある貸付に
    { key: 'apply_reason', label: '当てはめは理由つき', on: 'apply', refuse: true, version: 1, expr: 'size(reason) > 0' },
    { key: 'apply_target', label: '口座番号の合わない返済を、ある貸付に当てる', on: 'apply', refuse: true, version: 1,
      expr: 'repayment.exists(r, r.receipt == receipt && r.kind == "Pay Bill" && !disbursement.exists(d, d.loan_no == r.account)) && disbursement.exists(d, d.loan_no == loan)' },

    // 延滞の段階：日数の範囲
    { key: 'band_lo', on: 'band', derive: 'lo', version: 1,
      expr: 'name == "Normal" || name == "Total" ? 0 : name == "Watch" ? 1 : name == "Substandard" ? watch_max.amount + 1 : name == "Doubtful" ? substandard_max.amount + 1 : doubtful_max.amount + 1' },
    { key: 'band_hi', on: 'band', derive: 'hi', version: 1,
      expr: 'name == "Normal" ? 0 : name == "Watch" ? watch_max.amount : name == "Substandard" ? substandard_max.amount : name == "Doubtful" ? doubtful_max.amount : 100000' },
  ],
  intakes: [
    { key: 'b2c_csv', label: 'M-Pesa の一括送金（B2C）の明細', type: 'disbursement',
      columns: { receipt: 'Receipt No', time: 'Completion Time', amount: 'Withdrawn', loan_no: 'Reference', msisdn: 'MSISDN' }, row_key: ['receipt'], occurred: 'time', currency: 'KES' },
    { key: 'paybill_csv', label: 'M-Pesa の Paybill の明細', type: 'repayment',
      columns: { receipt: 'Receipt No', time: 'Completion Time', kind: 'Transaction Type', paid_in: 'Paid In', account: 'Account', original: 'Original Receipt', msisdn: 'MSISDN' }, row_key: ['receipt'], occurred: 'time', currency: 'KES' },
  ],
  approvals: [
    { key: 'application_approval', label: '申込みの承認', type: 'application', steps: [
      { label: '与信の責任者', role: 'member', not_by: ['claimant'] },
      { label: 'CEO（元本が閾値を超えるとき）', role: 'owner', when: 'principal > approval_threshold', not_by: ['claimant'] },
    ] },
    { key: 'disbursement_confirm', label: '貸し出しの確定', type: 'disbursement', steps: [{ label: '規程どおりなら Clay', role: 'member', ai: true }] },
    { key: 'repayment_confirm', label: '返済の明細の行', type: 'repayment', steps: [{ label: '明細の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'apply_confirm', label: '合わない返済の当てはめ', type: 'apply', steps: [{ label: 'Finance Manager', role: 'owner' }] },
    { key: 'band_confirm', label: '延滞の段階', type: 'band', steps: [{ label: '与信の規程（Clay）', role: 'member', ai: true }] },
  ],
  norm_approvals: [
    { key: 'kik_rate_approval', label: 'KIK の利率の版', norm: 'kik_rate', steps: [{ label: 'CEO', role: 'owner', not_by: ['claimant'] }] },
  ],
  matches: [],
  allocations: [
    { key: 'schedule', label: '返済の予定表', from: 'disbursement', amount: 'repayable', to: 'installment', into: 'due', ref: 'disb',
      lines: `${list(1, 16)}.map(k, k <= count, {"loan": loan_no, "product": product, "k": k, "start": date, "principal": k < count ? pp : principal - pp * (count - 1), "interest": k < count ? ip : interest - ip * (count - 1), "due": k < count ? pp + ip : repayable - (pp + ip) * (count - 1), "cum": k < count ? (pp + ip) * k : repayable, "before": (pp + ip) * (k - 1)})` },
  ],
  views: [
    { key: 'arrears', label: '延滞の報告', type: 'disbursement',
      where: `date <= as_of && [${PAID('loan_no')}].map(p, ${OUT('loan_no', 'principal')})[0] > 0`,
      columns: {
        Loan_No: 'loan_no', Product: 'product', Officer: 'officer',
        Principal_Outstanding: `[${PAID('loan_no')}].map(p, ${OUT('loan_no', 'principal')})[0]`,
        Arrears: `[${PAID('loan_no')}].map(p, max(sum(installment.filter(i, i.loan == loan_no && i.due_date <= as_of).map(i, i.due)) - p, 0))[0]`,
        Days_Past_Due: `[${PAID('loan_no')}].map(p, ${DPD('loan_no')})[0]`,
        Classification: `[${PAID('loan_no')}].map(p, ${DPD('loan_no')}).map(d, ${CLASS('d')})[0]`,
        Provision: `[${PAID('loan_no')}].map(p, [${OUT('loan_no', 'principal')}, ${DPD('loan_no')}]).map(x, round(x[0] * ${RATE('x[1]')}))[0]`,
        Paid: PAID('loan_no'),
      },
      order: [{ column: 'Days_Past_Due', desc: true }, { column: 'Loan_No' }],
      export: { columns: [
        { column: 'Loan_No', name: 'Loan No' }, { column: 'Product' }, { column: 'Officer' }, { column: 'Principal_Outstanding', name: 'Principal Outstanding' },
        { column: 'Arrears' }, { column: 'Days_Past_Due', name: 'Days Past Due' }, { column: 'Classification' }, { column: 'Provision' },
      ] } },
    { key: 'par', label: 'PAR の報告', type: 'band',
      columns: {
        Classification: 'name', Seq: 'seq',
        Loans: `count(${BOOK}.filter(x, ${IN_BAND}))`,
        Principal_Outstanding: `sum(${BOOK}.filter(x, ${IN_BAND}).map(x, x[0]))`,
        Provision: `sum(${BOOK}.filter(x, ${IN_BAND}).map(x, round(x[0] * ${RATE('x[1]')})))`,
        // 行のない段階の和は単位のない 0 になり、金額で割れないので、KES の 0（0 * tolerance）を足して金額にする
        Share: `[${BOOK}].map(b, ${PCT('(sum(b.filter(x, ' + IN_BAND + ').map(x, x[0])) + 0 * tolerance) * 100 / sum(b.map(x, x[0]))')})[0]`,
      },
      order: [{ column: 'Seq' }],
      export: { columns: [{ column: 'Classification' }, { column: 'Loans' }, { column: 'Principal_Outstanding', name: 'Principal Outstanding' }, { column: 'Provision' }, { column: 'Share' }] } },
    { key: 'schedule', label: '返済の予定表', type: 'installment',
      where: 'start <= as_of',
      columns: {
        Loan: 'loan', K: 'k', Due_Date: 'due_date', Original_Due: 'orig', Due: 'due', Principal: 'principal', Interest: 'interest',
        B2C_Receipt: 'disb.receipt', Disbursed: 'disb.date', Interest_Rate: 'disb.interest / disb.principal',
      },
      order: [{ column: 'Loan' }, { column: 'K' }] },
    { key: 'loan_history', label: '貸付の返済の履歴', type: 'repayment',
      // 読む人が貸付番号を渡す入口が射影にないので、行ごとに貸付を出し、読む側で絞る（build.md C5）
      where: 'day <= as_of',
      columns: {
        Loan: 'kind == "Reversal" ? repayment.filter(r, r.receipt == original).map(r, r.account)[0] : confirmed(apply).exists(a, a.receipt == receipt) ? confirmed(apply).filter(a, a.receipt == receipt)[0].loan : account',
        Receipt: 'receipt', Time: 'time', Type: 'kind', Paid_In: 'paid_in', Account: 'account', Original: 'has(original) ? original : "-"',
        Counted: 'kind == "Pay Bill" && (disbursement.exists(d, d.loan_no == account) || confirmed(apply).exists(a, a.receipt == receipt)) && !repayment.exists(v, v.kind == "Reversal" && v.original == receipt)',
      },
      order: [{ column: 'Time' }] },
  ],
  closings: [
    { key: 'month', label: '月の締め（Finance Manager）', types: ['repayment', 'apply', 'disbursement'], role: 'owner', requires: ['confirmed'], views: ['arrears', 'par'] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
const long = []
for (const n of def.norms) if (n.expr && n.expr.length > 1500) long.push([n.key, n.expr.length])
for (const v of def.views) { for (const [k, e] of Object.entries(v.columns)) if (e.length > 1500) long.push([`${v.key}.${k}`, e.length]); if (v.where?.length > 1500) long.push([`${v.key}.where`, v.where.length]) }
for (const a of def.allocations) if (a.lines.length > 1500) long.push([a.key, a.lines.length])
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', WITH_V2 ? '(with kik_rate v2)' : '', 'long expressions:', JSON.stringify(long))
