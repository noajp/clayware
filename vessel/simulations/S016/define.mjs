#!/usr/bin/env node
// S016 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 信託口座のお金は、持ち主の帳簿（OWNER・DEPOSIT・MANAGER・SUSPENSE）への「仕訳の行」（型 posting）で持つ。
// 仕訳の行は、お金を動かす記録（開始の残高・入金・振り分け直し・支払いの確定・締めの確定）を配分（allocations）で分けたもので、
// 帳簿の残高は行の和。器の式に名前付きの関数がないので、同じ式（残高・未払い）を JS で組み立てて書き出す。
// 使い方: node vessel/simulations/S016/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const CAD = (amount) => ({ amount, currency: 'CAD' })
const PCT = (amount) => ({ amount, unit: '%' })
const text = (key, label) => ({ key, label, type: 'text' })
const number = (key, label) => ({ key, label, type: 'number' })
const money = (key, label) => ({ key, label, type: 'money', currency: 'CAD' })
const date = (key, label) => ({ key, label, type: 'date' })
const time = (key, label) => ({ key, label, type: 'datetime' })
const choice = (key, label, options) => ({ key, label, type: 'choice', options })
const pct = (key, label) => ({ key, label, type: 'quantity', unit: '%' })

// ---- 式の部品
const MONTH = (t) => `(string(${t}.getFullYear()) + "-" + (${t}.getMonth() < 10 ? "0" : "") + string(${t}.getMonth()))`
const DAY = (t) => `(${MONTH(t)} + "-" + (${t}.getDayOfMonth() < 10 ? "0" : "") + string(${t}.getDayOfMonth()))`
const LEASE = (code) => `tenancy.filter(t, t.code == ${code})[0]`
const BAL = (L) => `sum([0] + posting.filter(p, p.lkey == ${L}).map(p, p.amount))`
// その記録の日までの残高（自分の確定の行 src == pno を除く）。射影と例外は規範を今の台帳で当て直すので、後の行を読まない形にする
const BAL_AT = (L) => `sum([0] + posting.filter(p, p.lkey == ${L} && p.src != pno && p.day <= day).map(p, p.amount))`
const OPEN = (c) => `(${c}.amount - sum([0] + posting.filter(p, p.charge == ${c}.cno).map(p, p.amount)))`
// 請求の日の古い順、同じ日なら家賃・敷金（prio 0）を手数料（prio 1）より先、同じなら請求の番号の順
const BEFORE = (d, c) => `(${d}.day < ${c}.day || (${d}.day == ${c}.day && (${d}.prio < ${c}.prio || (${d}.prio == ${c}.prio && ${d}.cno < ${c}.cno))))`
// 入居 T の未払いの請求に、額 A を古い順に充てる行。充てきれない分は SUSPENSE に置く
const APPLY = (T, A) =>
  `charge.filter(c, c.tcode == ${T} && ${OPEN('c')} > 0).map(c, {"lkey": c.payee, "amount": min(${OPEN('c')}, max(0, ${A} - sum([0] + charge.filter(d, d.tcode == ${T} && ${OPEN('d')} > 0 && ${BEFORE('d', 'c')}).map(d, ${OPEN('d')})))), "kind": c.kind, "charge": c.cno, "src": txn, "month": month, "day": day}).filter(l, l.amount > 0)`
  + ` + [${A} - sum([0] + charge.filter(c, c.tcode == ${T}).map(c, max(0, ${OPEN('c')})))].filter(r, r > 0).map(r, {"lkey": "SUSPENSE", "amount": r, "kind": "SUSPENSE", "charge": "-", "src": txn, "month": month, "day": day})`
// お金を 2 桁で書く（string() は末尾の 0 を落とす）
const F2P = (x) => `[int(round(${x} * 100, 0))].map(c, string((c - c % 100) / 100) + "." + (c % 100 < 10 ? "0" : "") + string(c % 100))[0]`
const F2 = (x) => `(${x} < 0 ? "-" + ${F2P(`(0 - ${x})`)} : ${F2P(x)})`
const BY = (role) => `person.exists(q, q.num == by && q.role == "${role}")`
// 家賃の月額の規範（入居ごと、版つき）
const LEASES = ['T-01', 'T-02', 'T-03', 'T-04', 'T-05']
const rentKey = (code) => `rent_${code.replace('-', '').toLowerCase()}`
const RENTV = LEASES.reduceRight((rest, code) => `tcode == "${code}" ? ${rentKey(code)} : ${rest}`, '0')
// 銀行の明細の行が、確定した支払い（または敷金の返金）P と対応するか（EFT は参照、小切手は番号）
const MATCHED = (P, E) => `bank.exists(b, b.day <= ${E} && ((has(b.ref) && b.ref == ${P}) || (b.kind == "CHEQUE" && payment.exists(x, x.pno == ${P} && x.method == "CHEQUE" && x.cheque == b.cheque))))`
const MATCH_TXN = (P) => `[bank.filter(b, (has(b.ref) && b.ref == ${P}) || (b.kind == "CHEQUE" && payment.exists(x, x.pno == ${P} && x.method == "CHEQUE" && x.cheque == b.cheque)))].map(bs, size(bs) == 0 ? "" : bs[0].txn)[0]`
const MATCH_DAY = (P) => `[bank.filter(b, has(b.ref) && b.ref == ${P})].map(bs, size(bs) == 0 ? "" : bs[0].day)[0]`
const line = (lkey, amount, kind, src) => `{"lkey": ${lkey}, "amount": ${amount}, "kind": "${kind}", "charge": "-", "src": ${src}, "month": month, "day": day}`

const V = (key, label, value, from, to, version = 1) => ({ key, label, value, ...(from ? { valid_from: from } : {}), ...(to ? { valid_to: to } : {}), version })
const RULES = [
  V('fee_rate', '管理の手数料の率（その月にオーナーの帳簿に入った家賃 − NSF で戻った家賃に対して）', PCT('8')),
  V('gst_rate', '管理の手数料にかかる GST の率', PCT('5')),
  V('nsf_fee', 'NSF の手数料', CAD('25.00')),
  V('reserve', 'オーナーが口座に残しておく積立', CAD('500.00')),
  V('refund_days', '敷金を返す期限（退去日と転居先を受け取った日の遅い方から）', { amount: '15', unit: 'day' }),
  V('deposit_rate', '預かり金の利息の年率', PCT('2.70'), '2025-01-01', '2025-12-31', 1),
  V('deposit_rate', '預かり金の利息の年率', PCT('1.95'), '2026-01-01', null, 2),
  V(rentKey('T-01'), 'T-01 の家賃の月額', CAD('1800.00'), '2024-03-01'),
  V(rentKey('T-02'), 'T-02 の家賃の月額', CAD('1650.00'), '2025-12-01'),
  V(rentKey('T-03'), 'T-03 の家賃の月額', CAD('2400.00'), '2023-07-01', '2026-12-31', 1),
  V(rentKey('T-03'), 'T-03 の家賃の月額', CAD('2472.00'), '2027-01-01', null, 2),
  V(rentKey('T-04'), 'T-04 の家賃の月額', CAD('3100.00'), '2025-04-01'),
  V(rentKey('T-05'), 'T-05 の家賃の月額', CAD('1700.00'), '2026-12-15'),
]

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】Cedarline Property Management の managing broker・property manager・trust accountant が、信託口座のお金をオーナーごと・敷金ごと・自社・持ち主の分からない入金に分けて持ち、家賃と敷金の請求・入金の振り分け・NSF・支払い・敷金の利息と精算・月の締めとオーナーへの送金・三点の照合を、どの持ち主のお金もほかの持ち主に使わずに回すために使う',
  sections: {
    things: ['人（番号・名前・役割）', 'オーナー（番号・参照の番号）', '業者', '部屋（番号・オーナー）', '入居（部屋・入居者・期間・敷金・参照の番号）', '照合と精算書の行の名前'],
    commitments: ['家賃・敷金・NSF の手数料の請求（受け取り手の帳簿つき）', '支払い（払う帳簿・相手・額・方法）', '敷金の精算（利息・差し引き・返金・返す期限）', '月の締め'],
    facts: ['銀行の明細の行', '入金の振り分け', 'SUSPENSE からの振り分け直し（property manager）', '入居者の書面の同意・転居先の住所', '利息の期間（版ごと）', '支払い・精算の確定（managing broker）', '締めの確定（trust accountant）', '月末の銀行の残高', '持ち主の帳簿への仕訳の行'],
    matches: ['入金を、入居の未払いの請求に古い順に充てる（仕訳の行が請求の番号を持つ）', '確定した支払いを、銀行の出金の行（参照か小切手の番号）と対応させる'],
    norms: ['どの帳簿の残高も 0 を下回らない（支払いは払う帳簿の残高まで）', '家賃の月額（入居ごと、版つき）と日割り', 'NSF の手数料 25.00 CAD', '敷金の利息の年率（版つき）と日数の重み', '差し引きは同意した額だけ', '管理の手数料 8 % と GST 5 %', '積立 500.00 CAD', '三点の照合の差が 0 のときだけ締める'],
    time: ['日付と時刻は America/Vancouver', '締めの期間は暦の月', '記録は入れた日の月に入り、起きた日はそのまま持つ'],
    intake: ['信託口座の銀行の明細の CSV（Clay が取り込む）', '家賃・敷金・手数料の請求（Clay が規範で出す）', '入金の振り分け（Clay が参照の番号で）'],
    approvals: ['取り込み・請求・振り分け・NSF・利息：Clay の規程', '入居の登録・同意・転居先・SUSPENSE の振り分け直し：property manager', '支払い・精算の確定：managing broker', '締めの確定：trust accountant'],
  },
  types: [
    { key: 'person', label: '人', kind: 'party', fields: [text('num', '番号'), text('name', '名前'), text('role', '役割')] },
    { key: 'owner', label: 'オーナー', kind: 'party', fields: [text('code', '番号'), text('name', '名前'), text('ref', '参照の番号')] },
    { key: 'vendor', label: '業者', kind: 'party', fields: [text('code', '番号'), text('name', '名前')] },
    { key: 'unit', label: '部屋', kind: 'place', fields: [text('code', '部屋の番号'), text('ocode', 'オーナー')] },
    { key: 'tenancy', label: '入居', kind: 'commitment', fields: [text('code', '入居の番号'), text('ucode', '部屋'), text('tenant', '入居者'), date('start', '始まる日'), date('end', '終わる日'), money('deposit', '敷金'), money('pet', 'ペットの敷金'), date('deposit_on', '敷金を預かった日'), text('ref', '参照の番号'), text('ocode', 'オーナー'), text('by', '登録した人')] },
    { key: 'charge', label: '請求（家賃・敷金・NSF の手数料）', kind: 'commitment', fields: [text('cno', '請求の番号'), text('tcode', '入居'), choice('kind', '種類', ['RENT', 'DEPOSIT', 'PET', 'NSF']), time('at', '出した時刻'), text('day', '請求の日'), text('month', '月'), money('amount', '額'), text('payee', '受け取り手の帳簿'), number('prio', '充てる順')] },
    { key: 'bank', label: '銀行の明細の行', kind: 'fact', fields: [text('txn', '取引番号'), date('day', '日付'), money('amount', '金額'), choice('kind', '種類', ['PAD', 'PAD-RETURN', 'ETRANSFER-IN', 'EFT-OUT', 'CHEQUE']), text('ref', '参照'), text('cheque', '小切手の番号'), text('returns', '戻した取引番号')] },
    { key: 'bank_balance', label: '月末の銀行の残高', kind: 'fact', fields: [date('day', '日付'), money('amount', '残高')] },
    { key: 'opening', label: '開始の残高', kind: 'fact', fields: [text('lkey', '帳簿'), money('amount', '残高'), text('month', '月'), text('day', '日')] },
    { key: 'receipt', label: '入金の振り分け', kind: 'fact', fields: [text('txn', '取引番号'), time('at', '時刻'), text('day', '日'), text('month', '月'), text('ref', '参照'), money('amount', '額'), choice('via', '振り分け先の種類', ['LEASE', 'OWNER', 'SUSPENSE']), text('target', '振り分け先')] },
    { key: 'reassign', label: 'SUSPENSE からの振り分け直し', kind: 'fact', fields: [text('txn', '取引番号'), text('tcode', '入居'), text('reason', '理由'), text('by', '振り分けた人'), time('at', '時刻'), text('day', '日'), text('month', '月'), money('amount', '額'), money('net', '信託口座の増減')] },
    { key: 'consent', label: '入居者の書面の同意（差し引き）', kind: 'fact', fields: [text('tcode', '入居'), date('day', '同意の日'), money('amount', '額'), text('reason', '理由'), text('by', '記録した人')] },
    { key: 'forwarding', label: '転居先の住所を受け取った', kind: 'fact', fields: [text('tcode', '入居'), date('day', '受け取った日'), text('by', '記録した人')] },
    { key: 'accrual', label: '敷金の利息の期間', kind: 'fact', fields: [text('tcode', '入居'), date('from', '始まり'), date('to', '終わり'), money('held', '預かった額'), pct('rate', '年率'), number('days', '日数'), money('part', '利息（丸める前）')] },
    { key: 'settlement', label: '敷金の精算', kind: 'commitment', fields: [text('tcode', '入居'), time('at', '時刻'), text('day', '日'), text('month', '月'), money('held', '預かっている額'), money('interest', '利息'), money('deduction', '差し引き'), money('refund', '返金'), text('due', '返す期限'), text('pno', '支払いの番号'), choice('method', '方法', ['EFT', 'CHEQUE'])] },
    { key: 'payment', label: '支払い', kind: 'commitment', fields: [text('pno', '支払いの番号'), time('at', '時刻'), text('day', '日'), text('month', '月'), text('lkey', '払う帳簿'), text('party', '相手'), choice('kind', '種類', ['VENDOR', 'REMIT']), money('amount', '額'), choice('method', '方法', ['EFT', 'CHEQUE']), text('cheque', '小切手の番号'), text('purpose', '内容'), date('invoice_day', '請求書の日付'), text('check', '払えるか')] },
    { key: 'release', label: '支払い・精算の確定（managing broker）', kind: 'fact', fields: [text('pno', '支払いの番号'), time('at', '時刻'), text('day', '日'), text('month', '月'), text('by', '確定した人'), money('net', '信託口座の増減'), text('check', '確定できるか')] },
    { key: 'close', label: '月の締め（Clay の主張）', kind: 'commitment', fields: [text('month', '締める月'), time('at', '時刻'), text('end_day', '月の最後の日'), money('bank_end', '銀行の残高'), money('outstanding', '未決済の支払い'), money('book', '帳簿の残高'), money('ledgers', '持ち主ごとの帳簿の合計'), money('diff_bank', '銀行と帳簿の差'), money('diff_book', '帳簿と持ち主の帳簿の差')] },
    { key: 'close_ok', label: '締めの確定（trust accountant）', kind: 'fact', fields: [text('month', '締める月'), time('at', '時刻'), text('day', '日'), text('by', '確定した人'), money('net', '信託口座の増減')] },
    { key: 'posting', label: '持ち主の帳簿への仕訳の行', kind: 'fact', fields: [text('lkey', '帳簿'), money('amount', '額'), text('kind', '種類'), text('charge', '請求の番号'), text('src', '出どころ'), text('month', '月'), text('day', '日')] },
    { key: 'recon_item', label: '三点の照合の行', kind: 'document', fields: [number('seq', '順'), text('item', '行')] },
    { key: 'settle_item', label: '敷金の精算書の行', kind: 'document', fields: [number('seq', '順'), text('item', '行')] },
    { key: 'report_query', label: '精算書を引く入居', kind: 'fact', fields: [text('tcode', '入居'), time('at', '時刻'), text('by', '引いた人')] },
  ],
  norms: [
    ...RULES,
    // 入居
    { key: 'lease_owner', on: 'tenancy', derive: 'ocode', version: 1, expr: 'unit.filter(u, u.code == ucode)[0].ocode' },
    { key: 'lease_by', label: '入居を登録するのは property manager', on: 'tenancy', refuse: true, version: 1, expr: BY('property manager') },
    // 請求
    { key: 'charge_day', on: 'charge', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'charge_month', on: 'charge', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'charge_prio', on: 'charge', derive: 'prio', version: 1, expr: 'kind == "NSF" ? 1 : 0' },
    { key: 'charge_lease', label: '請求は登録した入居に出す', on: 'charge', refuse: true, version: 1, expr: 'tenancy.exists(t, t.code == tcode)' },
    { key: 'charge_payee', on: 'charge', derive: 'payee', version: 1, expr: `kind == "NSF" ? "MANAGER" : kind == "RENT" ? "OWNER " + ${LEASE('tcode')}.ocode : "DEPOSIT " + tcode` },
    { key: 'charge_amount', label: '請求の額は規範が決める（渡すなら同じ値）', on: 'charge', derive: 'amount', refuse: true, version: 1,
      expr: `kind == "NSF" ? nsf_fee : kind == "DEPOSIT" ? ${LEASE('tcode')}.deposit : kind == "PET" ? ${LEASE('tcode')}.pet : [month + "-01"].map(f, [${RENTV}].map(r, [${LEASE('tcode')}.start].map(s, s > f ? round(r * (daysBetween(f, addMonths(f, 1)) - s.getDayOfMonth() + 1) / daysBetween(f, addMonths(f, 1)), 2) : r)[0])[0])[0]` },
    { key: 'charge_rent_day', label: '家賃の請求は、その日に入居中の入居に、月の初め（月の途中で始まる入居は始まる日）に出す', on: 'charge', refuse: true, version: 1,
      expr: `kind != "RENT" || [${LEASE('tcode')}].map(t, t.start <= day && (!has(t.end) || t.end >= day) && day == (t.start > month + "-01" ? t.start : month + "-01"))[0]` },
    // 入金の振り分け：参照の番号で入居かオーナー、どちらでもなければ SUSPENSE
    { key: 'receipt_bank', label: '振り分けるのは銀行の明細の入金の行だけ', on: 'receipt', refuse: true, version: 1, expr: 'bank.exists(b, b.txn == txn && (b.kind == "PAD" || b.kind == "ETRANSFER-IN"))' },
    { key: 'receipt_day', on: 'receipt', derive: 'day', version: 1, expr: 'bank.filter(b, b.txn == txn)[0].day' },
    { key: 'receipt_month', on: 'receipt', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'receipt_ref', on: 'receipt', derive: 'ref', version: 1, expr: 'bank.filter(b, b.txn == txn)[0].ref' },
    { key: 'receipt_amount', label: '入金の額は銀行の明細の額', on: 'receipt', derive: 'amount', refuse: true, version: 1, expr: 'bank.filter(b, b.txn == txn)[0].amount' },
    { key: 'receipt_via', label: '振り分け先は参照の番号で決まる（Clay は SUSPENSE から振り分けられない）', on: 'receipt', derive: 'via', refuse: true, version: 1, expr: 'tenancy.exists(t, t.ref == ref) ? "LEASE" : owner.exists(o, o.ref == ref) ? "OWNER" : "SUSPENSE"' },
    { key: 'receipt_target', label: '振り分け先は参照の番号で決まる（Clay は SUSPENSE から振り分けられない）', on: 'receipt', derive: 'target', refuse: true, version: 1, expr: 'tenancy.exists(t, t.ref == ref) ? tenancy.filter(t, t.ref == ref)[0].code : owner.exists(o, o.ref == ref) ? owner.filter(o, o.ref == ref)[0].code : "-"' },
    // SUSPENSE からの振り分け直し：property manager が理由の文つきで入居を指定する
    { key: 'reassign_by', label: 'SUSPENSE から振り分けるのは property manager だけ', on: 'reassign', refuse: true, version: 1, expr: BY('property manager') },
    { key: 'reassign_reason', label: '振り分け直しには理由の文が要る', on: 'reassign', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    { key: 'reassign_lease', label: '振り分け先は登録した入居', on: 'reassign', refuse: true, version: 1, expr: 'tenancy.exists(t, t.code == tcode)' },
    { key: 'reassign_day', on: 'reassign', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'reassign_month', on: 'reassign', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'reassign_amount', on: 'reassign', derive: 'amount', version: 1, expr: 'sum([0] + posting.filter(p, p.src == txn && p.lkey == "SUSPENSE").map(p, p.amount))' },
    { key: 'reassign_open', label: '振り分け直せるのは、SUSPENSE に残っている入金だけ', on: 'reassign', refuse: true, version: 1, expr: 'amount > 0 && !reassign.exists(r, r.txn == txn && r.at != at)' },
    { key: 'reassign_net', on: 'reassign', derive: 'net', version: 1, expr: 'amount - amount' },
    // 同意と転居先
    { key: 'consent_by', label: '同意を記録するのは property manager', on: 'consent', refuse: true, version: 1, expr: BY('property manager') },
    { key: 'consent_reason', label: '同意には理由が要る', on: 'consent', refuse: true, version: 1, expr: 'has(reason) && size(reason) > 0' },
    { key: 'forwarding_by', label: '転居先を記録するのは property manager', on: 'forwarding', refuse: true, version: 1, expr: BY('property manager') },
    // 利息の期間：その期間の始まりの日の版の年率で、日数の重みをかける（丸めは精算で一度だけ）
    { key: 'accrual_span', label: '利息の期間は、敷金を預かった日から入居の終わる日までの中', on: 'accrual', refuse: true, version: 1, expr: `[${LEASE('tcode')}].map(t, from >= t.deposit_on && has(t.end) && to <= t.end && from <= to)[0]` },
    { key: 'accrual_held', on: 'accrual', derive: 'held', version: 1, expr: `[${LEASE('tcode')}].map(t, t.deposit + (has(t.pet) ? t.pet : 0))[0]` },
    { key: 'accrual_rate', label: '年率は期間の始まりの日の版', on: 'accrual', derive: 'rate', refuse: true, version: 1, expr: 'deposit_rate' },
    { key: 'accrual_days', on: 'accrual', derive: 'days', version: 1, expr: 'daysBetween(from, to) + 1' },
    { key: 'accrual_part', on: 'accrual', derive: 'part', version: 1, expr: 'held * double(rate) * days / 36500' },
    // 敷金の精算
    { key: 'settle_day', on: 'settlement', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'settle_month', on: 'settlement', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'settle_ended', label: '精算は入居が終わった後', on: 'settlement', refuse: true, version: 1, expr: `[${LEASE('tcode')}].map(t, has(t.end) && t.end < day)[0]` },
    // 射影は規範で埋めた項目を今の台帳で当て直すので、精算の確定（src が pno の行）を数えない形にして、確定の後も同じ値にする
    { key: 'settle_held', on: 'settlement', derive: 'held', version: 1, expr: 'sum([0] + posting.filter(p, p.lkey == "DEPOSIT " + tcode && p.src != pno).map(p, p.amount))' },
    { key: 'settle_cover', label: '利息の期間が、預かった日から入居の終わる日までを覆う', on: 'settlement', refuse: true, version: 1,
      expr: `[${LEASE('tcode')}].map(t, sum([0] + accrual.filter(a, a.tcode == tcode).map(a, a.days)) == daysBetween(t.deposit_on, t.end) + 1)[0]` },
    { key: 'settle_interest', label: '利息は規範が決める（渡すなら同じ値）', on: 'settlement', derive: 'interest', refuse: true, version: 1, expr: 'round(sum([0] + accrual.filter(a, a.tcode == tcode).map(a, a.part)), 2)' },
    { key: 'settle_deduction', label: '差し引きは、入居者が書面で同意した額だけ', on: 'settlement', derive: 'deduction', refuse: true, version: 1, expr: 'sum([0] + consent.filter(c, c.tcode == tcode).map(c, c.amount))' },
    { key: 'settle_consent', label: '差し引きには、入居者の書面の同意の記録が要る', on: 'settlement', refuse: true, version: 1, expr: 'deduction == 0 || consent.exists(c, c.tcode == tcode)' },
    { key: 'settle_refund', label: '返金は 預かった額 ＋ 利息 − 差し引き', on: 'settlement', derive: 'refund', refuse: true, version: 1, expr: 'held + interest - deduction' },
    { key: 'settle_due', on: 'settlement', derive: 'due', version: 1,
      expr: `[${LEASE('tcode')}.end].map(e, [forwarding.filter(f, f.tcode == tcode)].map(fs, size(fs) == 0 ? "" : addDays(fs[0].day > e ? fs[0].day : e, int(refund_days)))[0])[0]` },
    // 支払い：払う帳簿の残高（確定した支払いを引いた後）まで
    { key: 'pay_day', on: 'payment', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'pay_month', on: 'payment', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'pay_check', label: '払う帳簿の残高を超える支払いは主張できない', on: 'payment', derive: 'check', refuse: true, version: 1,
      expr: `[${BAL_AT('lkey')}].map(b, b >= amount ? "OK" : lkey + " balance " + ${F2('b')} + " < " + ${F2('amount')})[0]` },
    { key: 'pay_ok', label: '払えない支払いは台帳に入れない', on: 'payment', refuse: true, version: 1, expr: 'check == "OK"' },
    { key: 'pay_remit', label: '送金の額は、締めの時点の帳簿の残高 − 積立（MANAGER は残高）', on: 'payment', refuse: true, version: 1,
      expr: `kind != "REMIT" || [${BAL_AT('lkey')}].map(b, amount == (lkey == "MANAGER" ? b : max(0, b - reserve)))[0]` },
    { key: 'pay_closed', label: '締めた月には入れない（入れた日の月に入る）', on: 'payment', refuse: true, version: 1, expr: '!close_ok.exists(c, c.month == month && c.at < at)' },
    // 支払い・精算の確定：managing broker だけ。確定したときに帳簿から出る
    { key: 'release_by', label: '支払いと精算を確定するのは managing broker だけ', on: 'release', refuse: true, version: 1, expr: BY('managing broker') },
    { key: 'release_target', label: '確定するのは主張された支払いか精算', on: 'release', refuse: true, version: 1, expr: 'payment.exists(x, x.pno == pno) || settlement.exists(s, s.pno == pno)' },
    { key: 'release_once', label: '同じ支払いは一度だけ確定する', on: 'release', refuse: true, version: 1, expr: '!release.exists(r, r.pno == pno && r.at != at)' },
    { key: 'release_day', on: 'release', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'release_month', on: 'release', derive: 'month', version: 1, expr: MONTH('at') },
    { key: 'release_check', label: '払う帳簿の残高を超える支払いは確定できない', on: 'release', derive: 'check', refuse: true, version: 1,
      expr: `[payment.filter(x, x.pno == pno)].map(xs, size(xs) == 0 ? "OK" : [xs[0]].map(x, [${BAL_AT('x.lkey')}].map(b, b >= x.amount ? "OK" : x.lkey + " balance " + ${F2('b')} + " < " + ${F2('x.amount')})[0])[0])[0]` },
    { key: 'release_ok', label: '払えない支払いは確定しない', on: 'release', refuse: true, version: 1, expr: 'check == "OK"' },
    { key: 'release_net', on: 'release', derive: 'net', version: 1,
      expr: 'payment.exists(x, x.pno == pno) ? 0 - payment.filter(x, x.pno == pno)[0].amount : 0 - settlement.filter(s, s.pno == pno)[0].refund' },
    // 月の締め：三点の照合の差が 0 のときだけ
    { key: 'close_end', on: 'close', derive: 'end_day', version: 1, expr: 'addDays(addMonths(month + "-01", 1), -1)' },
    { key: 'close_bank', label: '月末の銀行の残高が届いていること', on: 'close', refuse: true, version: 1, expr: 'bank_balance.exists(b, b.day == end_day)' },
    { key: 'close_bank_end', on: 'close', derive: 'bank_end', version: 1, expr: 'bank_balance.filter(b, b.day == end_day)[0].amount' },
    { key: 'close_outstanding', on: 'close', derive: 'outstanding', version: 1, expr: `sum([0] + release.filter(r, r.month <= month && !${MATCHED('r.pno', 'end_day')}).map(r, 0 - r.net))` },
    { key: 'close_book', on: 'close', derive: 'book', version: 1,
      expr: 'sum([0] + opening.map(o, o.amount)) + sum([0] + bank.filter(b, b.day <= end_day && (b.kind == "PAD" || b.kind == "PAD-RETURN" || b.kind == "ETRANSFER-IN")).map(b, b.amount)) + sum([0] + release.filter(r, r.month <= month).map(r, r.net))' },
    { key: 'close_ledgers', on: 'close', derive: 'ledgers', version: 1, expr: 'sum([0] + posting.filter(p, p.month <= month).map(p, p.amount))' },
    { key: 'close_diff_bank', on: 'close', derive: 'diff_bank', version: 1, expr: 'bank_end - outstanding - book' },
    { key: 'close_diff_book', on: 'close', derive: 'diff_book', version: 1, expr: 'book - ledgers' },
    { key: 'close_zero', label: '三点の照合の差が 0 でなければ締めない', on: 'close', refuse: true, version: 1, expr: 'diff_bank == 0 && diff_book == 0' },
    { key: 'close_ok_by', label: '締めを確定するのは trust accountant だけ', on: 'close_ok', refuse: true, version: 1, expr: BY('trust accountant') },
    { key: 'close_ok_claim', label: '確定するのは、差が 0 の締めの主張', on: 'close_ok', refuse: true, version: 1, expr: 'close.exists(c, c.month == month && c.diff_bank == 0 && c.diff_book == 0) && !close_ok.exists(c, c.month == month && c.at != at)' },
    { key: 'close_ok_day', on: 'close_ok', derive: 'day', version: 1, expr: DAY('at') },
    { key: 'close_ok_net', on: 'close_ok', derive: 'net', version: 1, expr: '0 * nsf_fee' },
  ],
  allocations: [
    { key: 'opening_lines', label: '開始の残高 → 帳簿', from: 'opening', amount: 'amount', to: 'posting', into: 'amount',
      lines: '[{"lkey": lkey, "amount": amount, "kind": "OPENING", "charge": "-", "src": "OPENING", "month": month, "day": day}]' },
    { key: 'receipt_lines', label: '入金 → 未払いの請求（古い順）の受け取り手の帳簿、オーナーの帳簿、SUSPENSE', from: 'receipt', amount: 'amount', to: 'posting', into: 'amount',
      lines: `via == "OWNER" ? [${line('"OWNER " + target', 'amount', 'CONTRIB', 'txn')}] : via == "SUSPENSE" ? [${line('"SUSPENSE"', 'amount', 'SUSPENSE', 'txn')}] : ${APPLY('target', 'amount')}` },
    { key: 'reassign_lines', label: 'SUSPENSE → 指定した入居の未払いの請求（古い順）', from: 'reassign', amount: 'net', to: 'posting', into: 'amount',
      lines: `[${line('"SUSPENSE"', '(0 - amount)', 'SUSPENSE', 'txn')}] + ${APPLY('tcode', 'amount')}` },
    { key: 'release_lines', label: '確定した支払い・精算 → 払う帳簿から出る（精算は利息・差し引き・返金が同じ時刻に入る）', from: 'release', amount: 'net', to: 'posting', into: 'amount',
      lines: `payment.exists(x, x.pno == pno) ? [payment.filter(x, x.pno == pno)[0]].map(x, [{"lkey": x.lkey, "amount": 0 - x.amount, "kind": x.kind, "charge": "-", "src": pno, "month": month, "day": day}])[0]`
        + ` : [settlement.filter(s, s.pno == pno)[0]].map(s, ["DEPOSIT " + s.tcode].map(dk, ["OWNER " + ${LEASE('s.tcode')}.ocode].map(ok, [`
        + `{"lkey": dk, "amount": s.interest, "kind": "INTEREST", "charge": "-", "src": pno, "month": month, "day": day}, {"lkey": ok, "amount": 0 - s.interest, "kind": "INTEREST", "charge": "-", "src": pno, "month": month, "day": day}, `
        + `{"lkey": dk, "amount": 0 - s.deduction, "kind": "DEDUCTION", "charge": "-", "src": pno, "month": month, "day": day}, {"lkey": ok, "amount": s.deduction, "kind": "DEDUCTION", "charge": "-", "src": pno, "month": month, "day": day}, `
        + `{"lkey": dk, "amount": 0 - s.refund, "kind": "REFUND", "charge": "-", "src": pno, "month": month, "day": day}].filter(l, l.amount != 0))[0])[0])[0]` },
    { key: 'close_lines', label: '締めの確定 → オーナーごとの管理の手数料と GST を MANAGER へ（締めた月に入る）', from: 'close_ok', amount: 'net', to: 'posting', into: 'amount',
      lines: `sum([[]] + owner.map(o, [round(double(fee_rate) / 100 * sum([0] + posting.filter(p, p.lkey == "OWNER " + o.code && p.kind == "RENT" && p.month == month).map(p, p.amount)), 2)].map(f, [round(f * double(gst_rate) / 100, 2)].map(g, [`
        + `{"lkey": "OWNER " + o.code, "amount": 0 - f, "kind": "FEE", "charge": "-", "src": "CLOSE " + month, "month": month, "day": day}, {"lkey": "OWNER " + o.code, "amount": 0 - g, "kind": "GST", "charge": "-", "src": "CLOSE " + month, "month": month, "day": day}, {"lkey": "MANAGER", "amount": f + g, "kind": "FEE_IN", "charge": "-", "src": "CLOSE " + month, "month": month, "day": day}`
        + `])[0])[0])).filter(l, l.amount != 0)` },
  ],
  intakes: [
    { key: 'bank_csv', label: '信託口座の銀行の明細の CSV', type: 'bank', columns: { txn: 'Transaction ID', day: 'Date', amount: 'Amount', kind: 'Type', ref: 'Reference', cheque: 'Cheque No', returns: 'Returned Txn' }, row_key: ['txn'], occurred: 'day', currency: 'CAD' },
    { key: 'charges', label: '請求（Clay が規範で出す。同じ番号の請求は二度出さない）', type: 'charge', columns: { cno: 'Charge', tcode: 'Tenancy', kind: 'Kind', at: 'At' }, row_key: ['cno'], occurred: 'at' },
    { key: 'receipts', label: '入金の振り分け（Clay が銀行の入金の行ごとに。同じ行は一度）', type: 'receipt', columns: { txn: 'Txn', at: 'At' }, row_key: ['txn'], occurred: 'at' },
  ],
  approvals: [
    { key: 'bank_confirm', label: '銀行の明細の行', type: 'bank', steps: [{ label: 'Clay の規程', role: 'member', ai: true }], reversal: { label: 'trust accountant（理由つき。銀行の明細の行は Clay が消さない）', role: 'owner', reason: true } },
    ...['charge', 'bank_balance', 'opening', 'accrual'].map((type) => ({ key: `${type}_confirm`, label: type, type, steps: [{ label: 'Clay の規程', role: 'member', ai: true }] })),
    { key: 'receipt_confirm', label: '入金の振り分け', type: 'receipt', steps: [{ label: 'Clay の規程', role: 'member', ai: true }], reversal: { label: 'NSF の打ち消し（Clay の規程、理由つき）', role: 'member', ai: true, reason: true } },
    ...['tenancy', 'consent', 'forwarding', 'reassign'].map((type) => ({ key: `${type}_confirm`, label: type, type, steps: [{ label: 'property manager', role: 'member' }] })),
    { key: 'settlement_confirm', label: '敷金の精算', type: 'settlement', steps: [{ label: 'managing broker', role: 'owner' }] },
    { key: 'payment_confirm', label: '支払い', type: 'payment', steps: [{ label: 'managing broker', role: 'owner' }], reversal: { label: 'managing broker（理由つき）', role: 'owner', reason: true } },
    { key: 'release_confirm', label: '支払い・精算の確定', type: 'release', steps: [{ label: 'managing broker', role: 'owner' }] },
    { key: 'close_confirm', label: '月の締め', type: 'close', steps: [{ label: 'trust accountant', role: 'owner' }] },
    { key: 'close_ok_confirm', label: '締めの確定', type: 'close_ok', steps: [{ label: 'trust accountant', role: 'owner' }] },
  ],
  norm_approvals: [],
  matches: [],
  closings: [],
  subjects: [
    { key: 'txn', label: '銀行の明細の行（振り分けと振り分け直し）', type: 'bank', by: ['txn'], related: [{ type: 'receipt', on: { txn: 'txn' } }, { type: 'reassign', on: { txn: 'txn' } }] },
    { key: 'pno', label: '支払い（主張と確定）', type: 'payment', by: ['pno'], related: [{ type: 'release', on: { pno: 'pno' } }] },
  ],
}

// ---- 報告
const M = MONTH('as_of')
const OPENASOF = (c) => `(${c}.amount - sum([0] + posting.filter(p, p.charge == ${c}.cno && p.day <= as_of).map(p, p.amount)))`
const OC = `charge.filter(c, c.tcode == code && c.day <= as_of && ${OPENASOF('c')} > 0)`
const OWN = (cond) => `sum([0] + posting.filter(p, p.lkey == "OWNER " + code && ${cond}).map(p, p.amount))`
const LED = (prefix) => `sum([0] + posting.filter(p, p.month <= m && p.lkey.startsWith("${prefix}")).map(p, p.amount))`
const LT = 'sum([0] + posting.filter(p, p.month <= m).map(p, p.amount))'
const RECON = [
  ['Bank Balance', 'c.bank_end'], ['Outstanding Payments', '0 - c.outstanding'], ['Adjusted Bank Balance', 'c.bank_end - c.outstanding'],
  ['Book Balance', 'c.book'], ['Owner Ledgers', LED('OWNER')], ['Deposit Ledgers', LED('DEPOSIT')], ['Manager Ledger', LED('MANAGER')], ['Suspense Ledger', LED('SUSPENSE')],
  ['Ledger Total', LT], ['Bank vs Book', 'c.diff_bank'], ['Book vs Ledgers', `c.book - ${LT}`],
]
const TQ = 'report_query.filter(q1, !report_query.exists(q2, q2.at > q1.at))[0].tcode'
const SETTLE = [
  ['Security Deposit', 'ls.deposit'],
  ['Pet Deposit', '(has(ls.pet) ? ls.pet : 0)'],
  ['Interest', 'sum([0] + posting.filter(p, p.lkey == "DEPOSIT " + tq && p.kind == "INTEREST").map(p, p.amount))'],
  ['Deduction', 'sum([0] + posting.filter(p, p.lkey == "DEPOSIT " + tq && p.kind == "DEDUCTION").map(p, p.amount))'],
  ['Refund', '(0 - sum([0] + posting.filter(p, p.lkey == "DEPOSIT " + tq && p.kind == "REFUND").map(p, p.amount)))'],
  ['Tenancy End', 'ls.end'],
  ['Forwarding Address', 'forwarding.filter(f, f.tcode == tq)[0].day'],
  ['Due By', 'settlement.filter(s, s.tcode == tq)[0].due'],
  ['Refunded', `[settlement.filter(s, s.tcode == tq)[0].pno].map(pn, ${MATCH_DAY('pn')})[0]`],
]
const chain = (list, f) => list.reduceRight((rest, [item, e]) => `item == "${item}" ? ${f(e)} : ${rest}`, '""')
def.views = [
  { key: 'tenant_balance', label: '入居者の残高（Tenant balance）', type: 'tenancy',
    where: `(start <= as_of && (!has(end) || end >= as_of)) || size(${OC}) > 0`,
    columns: { Tenancy: 'code', Unit: 'ucode', Tenant: 'tenant', Open_Charges: `string(size(${OC}))`, Balance_Due: `sum([0] + ${OC}.map(c, ${OPENASOF('c')}))` },
    order: [{ column: 'Tenancy' }],
    export: { columns: [{ column: 'Tenancy' }, { column: 'Unit' }, { column: 'Tenant' }, { column: 'Open_Charges', name: 'Open Charges' }, { column: 'Balance_Due', name: 'Balance Due' }], places: 2 } },
  { key: 'deposit_ledger', label: '敷金の帳簿（Deposit ledger）', type: 'tenancy',
    where: 'posting.exists(p, p.lkey == "DEPOSIT " + code && p.day <= as_of && p.amount > 0)',
    columns: { Tenancy: 'code', Unit: 'ucode', Owner: 'ocode', Held: 'sum([0] + posting.filter(p, p.lkey == "DEPOSIT " + code && p.day <= as_of).map(p, p.amount))' },
    order: [{ column: 'Tenancy' }],
    export: { columns: [{ column: 'Tenancy' }, { column: 'Unit' }, { column: 'Owner' }, { column: 'Held' }], places: 2, total: { label: 'TOTAL', column: 'Tenancy' } } },
  { key: 'owner_statement', label: 'オーナーの明細（Owner statement）', type: 'owner',
    columns: {
      Owner: 'code', Opening: OWN(`p.month < ${M}`), Rent: OWN(`p.month == ${M} && p.kind == "RENT"`),
      Other_In: OWN(`p.month == ${M} && (p.kind == "DEDUCTION" || p.kind == "CONTRIB")`),
      Expenses: `0 - ${OWN(`p.month == ${M} && (p.kind == "VENDOR" || p.kind == "INTEREST")`)}`,
      Mgmt_Fee: `0 - ${OWN(`p.month == ${M} && p.kind == "FEE"`)}`, GST: `0 - ${OWN(`p.month == ${M} && p.kind == "GST"`)}`,
      Closing: OWN(`p.month <= ${M}`), Reserve: 'reserve', Payout: `max(0, ${OWN(`p.month <= ${M}`)} - reserve)`,
    },
    order: [{ column: 'Owner' }],
    export: { columns: ['Owner', 'Opening', 'Rent', 'Other_In', 'Expenses', 'Mgmt_Fee', 'GST', 'Closing', 'Reserve', 'Payout'].map((c) => ({ column: c, name: c.replace('_', ' ') })), places: 2 } },
  { key: 'recon', label: '三点の照合（Three-way reconciliation）', type: 'recon_item',
    columns: { Seq: 'seq', Item: 'item', Amount: `[${M}].map(m, [close.filter(c, c.month == m)[0]].map(c, ${chain(RECON, (e) => e)})[0])[0]` },
    order: [{ column: 'Seq' }],
    export: { columns: [{ column: 'Item' }, { column: 'Amount' }], places: 2 } },
  { key: 'settlement_statement', label: '敷金の精算書（Deposit settlement。入居は最後に引いた report_query）', type: 'settle_item',
    columns: { Seq: 'seq', Tenancy: TQ, Item: 'item', Amount: `[${TQ}].map(tq, [tenancy.filter(t, t.code == tq)[0]].map(ls, [${chain(SETTLE, (e) => e)}].map(v, seq > 5 ? v : ${F2('v')})[0])[0])[0]` },
    order: [{ column: 'Seq' }],
    export: { columns: [{ column: 'Tenancy' }, { column: 'Item' }, { column: 'Amount' }] } },
  { key: 'payments', label: '支払いと銀行の突き合わせ', type: 'payment',
    columns: { Pno: 'pno', Ledger: 'lkey', Party: 'party', Amount: 'amount', Method: 'method', Released: 'release.exists(r, r.pno == pno)', Bank_Txn: MATCH_TXN('pno'), Month: 'month' },
    order: [{ column: 'Pno' }] },
  { key: 'settlements', label: '敷金の精算と銀行の突き合わせ', type: 'settlement',
    columns: { Tenancy: 'tcode', Pno: 'pno', Interest: 'interest', Deduction: 'deduction', Refund: 'refund', Due: 'due', Released: 'release.exists(r, r.pno == pno)', Bank_Txn: MATCH_TXN('pno') } },
]

const long = []
const check = (where, e) => { if (e && e.length > 2000) long.push(`${where} ${e.length}`) }
for (const n of def.norms) check(n.key, n.expr)
for (const a of def.allocations) check(a.key, a.lines)
for (const v of def.views) { for (const [c, e] of Object.entries(v.columns)) check(`${v.key}.${c}`, e); check(`${v.key}.where`, v.where) }
writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms', def.views.length, 'views', long.length ? 'TOO LONG: ' + long.join(', ') : '')
