#!/usr/bin/env node
// S006 の試験のデータ（scenario.md の表）を、会社の仕組みが書き出す CSV の形で書き出す。
// 銀行・寄付のサイト・給与計算の会社・会計ソフトの書き出しの列名は、会社の側の取り込み口の読み替え（function.json）が読む。
// 使い方: node vessel/simulations/S006/data.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const csv = (file, head, rows) => writeFileSync(join(HERE, file), [head, ...rows].map((r) => r.join(',')).join('\n') + '\n')

csv('bank-2026-10.csv', ['Date', 'Amount', 'Reference'], [
  ['2026-10-05', '9000.00', 'ALDERMOOR FC 1/4'],
  ['2026-10-08', '9000.00', 'NORTHCOTE AL 1/2'],
])

const DON = ['Donation ID', 'Date', 'Donor ID', 'Amount', 'Appeal code', 'Gift Aid']
csv('donations-2026-10.csv', DON, [
  ['D1001', '2026-10-03', 'DN-001', '50.00', '', 'Y'],
  ['D1002', '2026-10-03', 'DN-002', '20.00', 'GENERAL', 'N'],
  ['D1003', '2026-10-12', 'DN-003', '500.00', 'KITCHEN', 'Y'],
  ['D1004', '2026-10-19', 'DN-004', '33.33', '', 'Y'],
  ['D1005', '2026-10-28', 'DN-005', '1000.00', 'KITCHEN', 'N'],
])
csv('donations-2026-11.csv', DON, [
  ['D1006', '2026-11-02', 'DN-001', '50.00', '', 'Y'],
  ['D1007', '2026-11-14', 'DN-006', '750.00', 'KITCHEN', 'Y'],
  ['D1008', '2026-11-20', 'DN-007', '40.00', 'KITCHN', 'Y'],
])
csv('donations-2026-12.csv', DON, [
  ['D1009', '2026-12-01', 'DN-001', '50.00', '', 'Y'],
  ['D1010', '2026-12-05', 'DN-008', '200.00', 'KITCHEN', 'Y'],
])

const PAY = ['Employee', 'Pay month', 'Pay date', 'Gross cost']
for (const [m, d] of [['10', '30'], ['11', '30'], ['12', '31']]) {
  csv(`payroll-2026-${m}.csv`, PAY, [
    ['Kemi Ashdown', `2026-${m}`, `2026-${m}-${d}`, '2412.37'],
    ['Ruth Penhallow', `2026-${m}`, `2026-${m}-${d}`, '1250.00'],
  ])
}

const PUR = ['Ref', 'Date', 'Supplier', 'Net', 'Description']
const S = {
  food: '【架空】Ryburn Wholesale Foods',
  hall: '【架空】Copley Lane Community Hall',
  tel: '【架空】Brightline Telecom',
  office: '【架空】Hebble Office Supplies',
  print: '【架空】Moorside Print Ltd',
  kitchen: '【架空】Oakhurst Catering Equipment',
}
csv('purchases-2026-10.csv', PUR, [
  ['P01', '2026-10-07', S.food, '742.18', 'Food Club の食材'],
  ['P02', '2026-10-09', S.hall, '250.00', '会場 10 月'],
  ['P03', '2026-10-15', S.tel, '86.40', '相談の電話 10 月'],
  ['P04', '2026-10-21', S.office, '63.99', '事務用品'],
])
csv('purchases-2026-11.csv', PUR, [
  ['P05', '2026-11-04', S.food, '815.62', 'Food Club の食材'],
  ['P06', '2026-11-06', S.hall, '250.00', '会場 11 月'],
  ['P07', '2026-11-15', S.tel, '86.40', '相談の電話 11 月'],
  ['P08', '2026-11-18', S.print, '120.00', '募金のちらしの印刷'],
])
csv('purchases-2026-12.csv', PUR, [
  ['P09', '2026-12-02', S.food, '1093.40', 'Food Club の食材'],
  ['P10', '2026-12-04', S.hall, '250.00', '会場 12 月'],
  ['P11', '2026-12-09', S.kitchen, '3180.00', '業務用のオーブン'],
  ['P12', '2026-12-15', S.tel, '86.40', '相談の電話 12 月'],
])
console.log('written')
