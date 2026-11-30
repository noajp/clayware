#!/usr/bin/env node
// S008 の機能の定義書（sustainment/v0）を書き出す。中身はすべて会社の側の定義（scenario.md「会社の側の定義」）。
// 長い式（有効の最後の日・持ち場の時刻・数え方）を一か所から組み立てるために、JSON を手で書かずにここで作る。
// 使い方: node vessel/simulations/S008/define.mjs  → function.json
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

const QUALS = ['Diplôme IDE', 'Diplôme AS', 'AFGSU 2', 'Incendie']
const POSTES = ['Matin', 'Soir', 'Nuit']

// 取得の日 D から N 年後の同じ日の前の日。器の式は日を足すこと（addDays）しかできず、年を足せない
// （build.md「気づいたこと」）。年 Y を候補の年の一覧から引き、3 月 1 日より前なら 1 月 1 日、後なら 3 月 1 日を
// 起点に、Y 年と Y+N 年の起点の間の日数を足す（うるう年の 2 月 29 日をまたぐかどうかが、起点からの日数で揃う）。
// 式は 2000 文字までなので、年・起点・年数を証明の項目に分けて規範で埋める
const YEARS = Array.from({ length: 41 }, (_, i) => 1995 + i)

// 持ち場の始まりと長さ（会社の側の値は規範に置く）
const START = (d, p) => `${d} + " " + (${p} == "Matin" ? start_matin : ${p} == "Soir" ? start_soir : start_nuit)`
const LENGTH = (p) => `(${p} == "Matin" ? length_matin : ${p} == "Soir" ? length_soir : length_nuit)`

// 職員 M の資格・研修 Q が、日 D に有効で確定しているか（確認待ちの証明は数えない）
const VALID = (M, Q, D) => `confirmed(cert).exists(c, c.matricule == ${M} && c.qual == ${Q} && c.obtained <= ${D} && (!has(c.valid_until) || c.valid_until >= ${D}))`
const ANY_PENDING = (M) => `cert.exists(c, c.matricule == ${M}) && !confirmed(cert).exists(c, c.matricule == ${M}) || cert.filter(c, c.matricule == ${M}).size() > confirmed(cert).filter(c, c.matricule == ${M}).size()`

// 同じ持ち場の行
const IN_SHIFT = 'assignment.filter(a, a.date == date && a.poste == poste)'
const RATIO = (n, need) => `string(${n}) + "/" + string(${need})`

const def = {
  contract: 'sustainment/v0',
  intent: '【架空】EHPAD Résidence Les Charmilles の IDEC・施設長・人事の担当が、職員の資格と研修の有効期限を台帳から計算して知らせ、週の勤務表が持ち場ごとの人員の基準と休息の決まりを満たしているかを検査し、例外の承認を残して掲示するために使う',
  sections: {
    things: ['職員（職員番号）', '資格と研修（Diplôme IDE・Diplôme AS・AFGSU 2・Incendie）', '持ち場（Matin・Soir・Nuit）'],
    commitments: ['勤務表の行（日付・持ち場・職員）', '持ち場'],
    facts: ['資格・研修の証明（取得の日・出どころ）', '期限の知らせ', '休息の例外'],
    matches: [],
    norms: ['有効の長さ：AFGSU 2 は 4 年、Incendie は 1 年（取得の日から N 年後の同じ日の前の日まで）', '知らせ：有効の最後の日の 60 日前から', '人員の基準（版 1：2026-01-01 から、版 2：2027-01-01 から Nuit の AS 3）', '数え方：資格が確定し AFGSU 2 が持ち場の始まる日に有効な人', '休息：持ち場の間に 11 時間'],
    time: ['持ち場：Matin 07:00〜14:00、Soir 14:00〜21:00、Nuit 21:00〜翌日 07:00（始まる日の持ち場）', '掲示は週ごと（月曜〜日曜）'],
    intake: ['人事の担当の職員の台帳の CSV（registre）', '派遣会社の証明を読んだ行（agence）', '勤怠のソフトの勤務表の CSV', '持ち場（Clay が勤務表の行から日付と持ち場ごとに一つ出す）', '期限の知らせ（Clay が報告から出す）'],
    approvals: ['registre の証明：Clay', 'agence の証明：IDEC（理由つき）', '勤務表の取り込み：Clay、行の追加：IDEC', '期限の知らせ：IDEC が受け取る', '休息の例外：施設長（申請した本人と Clay は不可）', '掲示：IDEC'],
  },
  types: [
    { key: 'cert', label: '資格・研修の証明', kind: 'fact', fields: [
      { key: 'matricule', label: '職員番号', type: 'text' },
      { key: 'qual', label: '資格・研修', type: 'choice', options: QUALS },
      { key: 'obtained', label: '取得の日', type: 'date' },
      { key: 'source', label: '出どころ', type: 'choice', options: ['registre', 'agence'] },
      { key: 'years', label: '有効の年数（期限のない資格は 0）', type: 'number' },
      { key: 'y', label: '取得の年', type: 'number' },
      { key: 'anchor', label: '起点（3 月 1 日より前は -01-01、後は -03-01）', type: 'text' },
      { key: 'valid_until', label: '有効の最後の日', type: 'date' },
    ] },
    { key: 'notice', label: '期限の知らせ', kind: 'fact', fields: [
      { key: 'matricule', label: '職員番号', type: 'text' },
      { key: 'qual', label: '資格・研修', type: 'choice', options: QUALS },
      { key: 'valid_until', label: '有効の最後の日', type: 'date' },
      { key: 'state', label: '状態', type: 'choice', options: ['Expirée', 'À renouveler'] },
      { key: 'day', label: '知らせた日', type: 'date' },
    ] },
    { key: 'shift', label: '持ち場', kind: 'commitment', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'poste', label: '持ち場', type: 'choice', options: POSTES },
      { key: 'std', label: '当てた人員の基準の版', type: 'text' },
      { key: 'need_ide', label: '基準 IDE', type: 'number' },
      { key: 'need_as', label: '基準 AS', type: 'number' },
      { key: 'n_ide', label: '数えた IDE', type: 'number' },
      { key: 'n_as', label: '数えた AS', type: 'number' },
      { key: 'n_afgsu', label: 'AFGSU 2 が有効な人', type: 'number' },
      { key: 'n_inc', label: 'Incendie が有効な人', type: 'number' },
      { key: 'n_pending', label: '確認待ちの証明の職員', type: 'number' },
      { key: 'rest', label: '休息の違反', type: 'text' },
      { key: 'rest_open', label: '例外の承認のない休息の違反', type: 'number' },
    ] },
    { key: 'assignment', label: '勤務表の行', kind: 'commitment', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'poste', label: '持ち場', type: 'choice', options: POSTES },
      { key: 'matricule', label: '職員番号', type: 'text' },
      { key: 'reason', label: '追加の理由（IDEC）', type: 'text' },
      { key: 'start', label: '始まり', type: 'text' },
      { key: 'end', label: '終わり', type: 'text' },
      { key: 'role', label: '役割', type: 'text' },
      { key: 'counted', label: '役割の人数に数える', type: 'boolean' },
      { key: 'afgsu', label: 'AFGSU 2 が有効', type: 'boolean' },
      { key: 'inc', label: 'Incendie が有効', type: 'boolean' },
      { key: 'pending', label: '確認待ちの証明がある', type: 'boolean' },
      { key: 'why', label: '数えない理由', type: 'text' },
      { key: 'rest_short', label: '休息が足りない', type: 'boolean' },
      { key: 'rest_min', label: '前の持ち場の終わりからの分（足りないときだけ）', type: 'number' },
      { key: 'rest_text', label: '休息の時間', type: 'text' },
      { key: 'waived', label: '例外の承認がある', type: 'boolean' },
    ] },
    { key: 'derogation', label: '休息の例外', kind: 'fact', fields: [
      { key: 'date', label: '日付', type: 'date' },
      { key: 'poste', label: '持ち場', type: 'choice', options: POSTES },
      { key: 'matricule', label: '職員番号', type: 'text' },
      { key: 'violation', label: '違反の種類', type: 'choice', options: ['repos', 'effectif', 'formation'] },
      { key: 'reason', label: '理由', type: 'text' },
    ] },
  ],
  norms: [
    // 有効の長さ・知らせ・休息（単位つきの値）
    { key: 'validity_afgsu2', label: 'AFGSU 2 の有効の長さ', value: { amount: '4', unit: 'year' }, version: 1 },
    { key: 'validity_incendie', label: 'Incendie の有効の長さ', value: { amount: '1', unit: 'year' }, version: 1 },
    { key: 'notice_window', label: '期限の知らせを出す日数', value: { amount: '60', unit: 'day' }, version: 1 },
    { key: 'min_rest', label: '持ち場の間の休息', value: { amount: '11', unit: 'h' }, version: 1 },
    // 持ち場の時間
    { key: 'start_matin', value: '07:00', version: 1 }, { key: 'length_matin', value: { amount: '7', unit: 'h' }, version: 1 },
    { key: 'start_soir', value: '14:00', version: 1 }, { key: 'length_soir', value: { amount: '7', unit: 'h' }, version: 1 },
    { key: 'start_nuit', value: '21:00', version: 1 }, { key: 'length_nuit', value: { amount: '10', unit: 'h' }, version: 1 },
    // 人員の基準（版 1 は 2026-01-01 から、版 2 は 2027-01-01 から Nuit の AS 3）
    { key: 'std_name', label: '人員の基準の版', value: 'v1', valid_from: '2026-01-01', valid_to: '2026-12-31', version: 1 },
    { key: 'std_name', label: '人員の基準の版', value: 'v2', valid_from: '2027-01-01', version: 2 },
    { key: 'ide_matin', value: { amount: '2' }, valid_from: '2026-01-01', version: 1 },
    { key: 'as_matin', value: { amount: '5' }, valid_from: '2026-01-01', version: 1 },
    { key: 'ide_soir', value: { amount: '1' }, valid_from: '2026-01-01', version: 1 },
    { key: 'as_soir', value: { amount: '4' }, valid_from: '2026-01-01', version: 1 },
    { key: 'ide_nuit', value: { amount: '0' }, valid_from: '2026-01-01', version: 1 },
    { key: 'as_nuit', label: 'Nuit の AS', value: { amount: '2' }, valid_from: '2026-01-01', valid_to: '2026-12-31', version: 1 },
    { key: 'as_nuit', label: 'Nuit の AS', value: { amount: '3' }, valid_from: '2027-01-01', version: 2 },
    { key: 'need_afgsu', value: { amount: '1' }, valid_from: '2026-01-01', version: 1 },
    { key: 'need_inc', value: { amount: '1' }, valid_from: '2026-01-01', version: 1 },

    // 証明：有効の最後の日
    { key: 'cert_years', label: '有効の年数', on: 'cert', derive: 'years', version: 1, expr: 'qual == "AFGSU 2" ? validity_afgsu2.amount : qual == "Incendie" ? validity_incendie.amount : 0' },
    { key: 'cert_y', label: '取得の年', on: 'cert', derive: 'y', version: 1, expr: `max([${YEARS.join(', ')}].filter(x, string(x) + "-01-01" <= obtained))` },
    { key: 'cert_anchor', on: 'cert', derive: 'anchor', version: 1, expr: 'obtained < string(y) + "-03-01" ? "-01-01" : "-03-01"' },
    { key: 'cert_valid_until', label: '有効の最後の日（取得の日から N 年後の同じ日の前の日。期限のない資格は空）', on: 'cert', derive: 'valid_until', version: 1,
      expr: 'years == 0 ? null : addDays(obtained, daysBetween(string(y) + anchor, string(y + years) + anchor) - 1)' },
    // 知らせ：証明の今の有効の最後の日と状態に合う
    { key: 'notice_matches', label: '知らせは、今の証明の有効の最後の日と状態に合う', on: 'notice', refuse: true, version: 1,
      expr: 'cert.exists(c, c.matricule == matricule && c.qual == qual && c.valid_until == valid_until) && (state == "Expirée" ? valid_until < day : daysBetween(day, valid_until) <= notice_window.amount)' },

    // 勤務表の行：時刻・役割・数え方・休息
    { key: 'as_start', on: 'assignment', derive: 'start', version: 1, expr: START('date', 'poste') },
    { key: 'as_end', on: 'assignment', derive: 'end', version: 1, expr: `addMinutes(start, ${LENGTH('poste')})` },
    { key: 'as_role', on: 'assignment', derive: 'role', version: 1,
      expr: `${VALID('matricule', '"Diplôme IDE"', 'date')} ? "IDE" : ${VALID('matricule', '"Diplôme AS"', 'date')} ? "AS" : "-"` },
    { key: 'as_afgsu', on: 'assignment', derive: 'afgsu', version: 1, expr: VALID('matricule', '"AFGSU 2"', 'date') },
    { key: 'as_inc', on: 'assignment', derive: 'inc', version: 1, expr: VALID('matricule', '"Incendie"', 'date') },
    { key: 'as_pending', on: 'assignment', derive: 'pending', version: 1, expr: ANY_PENDING('matricule') },
    { key: 'as_counted', on: 'assignment', derive: 'counted', version: 1, expr: 'role != "-" && afgsu' },
    { key: 'as_why', on: 'assignment', derive: 'why', version: 1,
      expr: 'counted ? "-" : pending ? "certificat en attente de vérification" : role == "-" ? "diplôme non valide" : "AFGSU 2 expirée"' },
    { key: 'as_rest_short', on: 'assignment', derive: 'rest_short', version: 1,
      expr: 'assignment.exists(b, b.matricule == matricule && minutesBetween(b.end, start) >= 0 * min_rest && minutesBetween(b.end, start) < min_rest)' },
    { key: 'as_rest_min', on: 'assignment', derive: 'rest_min', version: 1,
      expr: 'rest_short ? min(assignment.filter(b, b.matricule == matricule && minutesBetween(b.end, start) >= 0 * min_rest).map(b, minutesBetween(b.end, start).amount)) : 0' },
    { key: 'as_rest_text', on: 'assignment', derive: 'rest_text', version: 1,
      expr: 'rest_short ? matricule + " " + string(int(rest_min / 60)) + "h" + (rest_min - 60 * int(rest_min / 60) < 10 ? "0" : "") + string(rest_min - 60 * int(rest_min / 60)) : "-"' },
    { key: 'as_waived', on: 'assignment', derive: 'waived', version: 1,
      expr: 'confirmed(derogation).exists(d, d.violation == "repos" && d.date == date && d.poste == poste && d.matricule == matricule)' },
    { key: 'as_rest_ok', label: '休息（11 時間）', on: 'assignment', version: 1, expr: '!rest_short || waived' },
    { key: 'as_added_reason', label: '追加の行は理由つき', on: 'assignment', refuse: true, version: 1, expr: '!has(reason) || size(reason) > 0' },

    // 持ち場：当てた版・基準・数えた人数
    { key: 'sh_std', on: 'shift', derive: 'std', version: 1, expr: 'std_name' },
    { key: 'sh_need_ide', on: 'shift', derive: 'need_ide', version: 1, expr: 'poste == "Matin" ? ide_matin : poste == "Soir" ? ide_soir : ide_nuit' },
    { key: 'sh_need_as', on: 'shift', derive: 'need_as', version: 1, expr: 'poste == "Matin" ? as_matin : poste == "Soir" ? as_soir : as_nuit' },
    { key: 'sh_n_ide', on: 'shift', derive: 'n_ide', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.counted && a.role == "IDE"))` },
    { key: 'sh_n_as', on: 'shift', derive: 'n_as', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.counted && a.role == "AS"))` },
    { key: 'sh_n_afgsu', on: 'shift', derive: 'n_afgsu', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.afgsu))` },
    { key: 'sh_n_inc', on: 'shift', derive: 'n_inc', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.inc))` },
    { key: 'sh_n_pending', on: 'shift', derive: 'n_pending', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.pending))` },
    { key: 'sh_rest', on: 'shift', derive: 'rest', version: 1, expr: `${IN_SHIFT}.exists(a, a.rest_short) ? ${IN_SHIFT}.filter(a, a.rest_short).map(a, a.rest_text)[0] : "OK"` },
    { key: 'sh_rest_open', on: 'shift', derive: 'rest_open', version: 1, expr: `count(${IN_SHIFT}.filter(a, a.rest_short && !a.waived))` },
    { key: 'sh_ok_ide', label: 'IDE の人数', on: 'shift', version: 1, expr: 'n_ide >= need_ide' },
    { key: 'sh_ok_as', label: 'AS の人数', on: 'shift', version: 1, expr: 'n_as >= need_as' },
    { key: 'sh_ok_afgsu', label: 'AFGSU 2 が有効な人', on: 'shift', version: 1, expr: 'n_afgsu >= need_afgsu' },
    { key: 'sh_ok_inc', label: 'Incendie が有効な人', on: 'shift', version: 1, expr: 'n_inc >= need_inc' },
    { key: 'sh_ok_pending', label: '確認待ちの証明の職員がいない', on: 'shift', version: 1, expr: 'n_pending == 0' },

    // 例外：休息の違反にだけ、理由つき
    { key: 'dg_only_rest', label: '例外は休息の違反にだけ申請できる', on: 'derogation', refuse: true, version: 1,
      expr: 'violation == "repos" && assignment.exists(a, a.date == date && a.poste == poste && a.matricule == matricule && a.rest_short)' },
    { key: 'dg_reason', label: '例外は理由つき', on: 'derogation', refuse: true, version: 1, expr: 'size(reason) > 0' },
  ],
  intakes: [
    { key: 'registre_csv', label: '人事の担当の職員の台帳', type: 'cert', columns: { matricule: 'Matricule', qual: 'Qualification', obtained: "Date d'obtention", source: 'Source' }, row_key: ['matricule', 'qual', 'obtained'], occurred: 'obtained', date_format: 'yyyy-MM-dd' },
    { key: 'roster_csv', label: '勤怠のソフトの勤務表（行）', type: 'assignment', columns: { date: 'Date', poste: 'Poste', matricule: 'Matricule' }, row_key: ['date', 'poste', 'matricule'], occurred: 'date', date_format: 'yyyy-MM-dd' },
    { key: 'notices_rows', label: '期限の知らせ（Clay が報告から出す）', type: 'notice', columns: { matricule: 'Matricule', qual: 'Qualification', valid_until: 'Fin de validité', state: 'État', day: 'Date' }, row_key: ['matricule', 'qual', 'valid_until'], occurred: 'day', date_format: 'yyyy-MM-dd' },
  ],
  approvals: [
    { key: 'cert_confirm', label: '証明の確定', type: 'cert', steps: [
      { label: '人事の台帳（Clay）', role: 'member', ai: true, when: 'source == "registre"' },
      { label: '派遣会社の証明（IDEC）', role: 'member', when: 'source == "agence"' },
    ] },
    { key: 'notice_confirm', label: '期限の知らせ', type: 'notice', steps: [{ label: 'IDEC が受け取る', role: 'member' }] },
    { key: 'shift_confirm', label: '持ち場', type: 'shift', steps: [{ label: '勤務表の取り込み（Clay）', role: 'member', ai: true }] },
    { key: 'assignment_confirm', label: '勤務表の行', type: 'assignment', steps: [
      { label: '勤務表の取り込み（Clay）', role: 'member', ai: true, when: '!has(reason)' },
      { label: 'IDEC の追加', role: 'member', when: 'has(reason)' },
    ] },
    { key: 'derogation_confirm', label: '休息の例外', type: 'derogation', steps: [{ label: '施設長', role: 'owner', not_by: ['claimant'] }] },
  ],
  matches: [],
  allocations: [],
  views: [
    { key: 'expiry', label: '研修の期限', type: 'cert',
      where: `confirmed(cert).exists(x, x.matricule == matricule && x.qual == qual && x.obtained == obtained) && !cert.exists(c, c.matricule == matricule && c.qual == qual && c.obtained > obtained) && has(valid_until) && daysBetween(as_of, valid_until) <= notice_window.amount`,
      columns: {
        Matricule: 'matricule', Qualification: 'qual', Fin_de_validite: 'valid_until',
        Jours_restants: 'daysBetween(as_of, valid_until)',
        Etat: 'valid_until < as_of ? "Expirée" : "À renouveler"',
      },
      export: { columns: [{ column: 'Matricule' }, { column: 'Qualification' }, { column: 'Fin_de_validite', name: 'Fin de validité' }, { column: 'Jours_restants', name: 'Jours restants' }, { column: 'Etat', name: 'État' }] } },
    { key: 'shift_report', label: '持ち場の基準', type: 'shift',
      // 期間：読む日（as_of）とその前の日。IDEC が範囲を渡す入口が射影にないので、読む日で終わる 2 日に決めた（build.md C7）
      where: 'date <= as_of && daysBetween(date, as_of) <= 1',
      columns: {
        Date: 'date', Poste: 'poste', Norme: 'std',
        IDE: RATIO('n_ide', 'need_ide'), AS: RATIO('n_as', 'need_as'), AFGSU: RATIO('n_afgsu', 'need_afgsu'), Incendie: RATIO('n_inc', 'need_inc'),
        Repos: 'rest',
        Statut: 'n_ide >= need_ide && n_as >= need_as && n_afgsu >= need_afgsu && n_inc >= need_inc && n_pending == 0 && rest_open == 0 ? (rest == "OK" ? "Conforme" : "Dérogation") : "Non conforme"',
      },
      export: { columns: ['Date', 'Poste', 'Norme', 'IDE', 'AS', 'AFGSU', 'Incendie', 'Repos', 'Statut'].map((column) => ({ column })) } },
  ],
  closings: [
    { key: 'week', label: '週の掲示（IDEC）', types: ['assignment', 'shift', 'derogation'], role: 'member', requires: ['confirmed', 'no_exceptions'], views: ['shift_report'] },
  ],
}

writeFileSync(join(HERE, 'function.json'), JSON.stringify(def, null, 2) + '\n')
console.log('function.json', def.types.length, 'types', def.norms.length, 'norms')
