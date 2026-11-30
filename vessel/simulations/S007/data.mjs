#!/usr/bin/env node
// S007 の試験のデータ（scenario.md「試験のデータ」）を、取り込む日ごとの CSV に書き出す。
// 使い方: node vessel/simulations/S007/data.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'data')
mkdirSync(OUT, { recursive: true })
const cell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
const csv = (name, header, rows) => writeFileSync(join(OUT, name), [header.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\n') + '\n')

const RATE_H = ['Date', 'Currency', 'Unit', 'Rate']
const unit = (c) => (c === 'JPY' ? '100' : '1')
const rates = (date, pairs) => pairs.map(([c, r]) => [date, c, unit(c), r])
csv('rates-2026-11-02.csv', RATE_H, rates('2026-11-02', [['USD', '1.3000'], ['EUR', '1.4000'], ['JPY', '0.8700'], ['MYR', '0.2900']]))
csv('rates-2026-11-02-aud.csv', RATE_H, rates('2026-11-02', [['AUD', '0.8500']]))
csv('rates-2026-11-13.csv', RATE_H, rates('2026-11-13', [['USD', '1.3010']]))
csv('rates-2026-11-13-fix.csv', RATE_H, rates('2026-11-13', [['USD', '1.3100']]))
csv('rates-2026-11-20.csv', RATE_H, rates('2026-11-20', [['USD', '1.3150']]))
csv('rates-2026-11-30.csv', RATE_H, rates('2026-11-30', [['USD', '1.3200'], ['EUR', '1.4100'], ['JPY', '0.8600'], ['MYR', '0.2950'], ['AUD', '0.8600']]))
csv('rates-2026-12-10.csv', RATE_H, rates('2026-12-10', [['USD', '1.3080'], ['EUR', '1.4050'], ['JPY', '0.8650'], ['MYR', '0.2920'], ['AUD', '0.8550']]))

const SALES_H = ['Invoice', 'Date', 'Customer', 'Currency', 'Amount']
csv('sales-2026-11-04.csv', SALES_H, [['S-1101', '2026-11-04', '【架空】PT Sinar Lestari Pangan', 'USD', '20000.00']])
csv('sales-2026-11-10.csv', SALES_H, [['S-1102', '2026-11-10', '【架空】Kedai Rempah Selatan Sdn Bhd', 'MYR', '50000.00']])
csv('sales-2026-11-16.csv', SALES_H, [
  ['S-1103', '2026-11-14', '【架空】Harbourline Provisions Pte Ltd', 'SGD', '8500.00'],
  ['S-1104', '2026-11-15', '【架空】PT Sinar Lestari Pangan', 'USD', '12345.67'],
])
csv('sales-2026-11-25.csv', SALES_H, [['S-1105', '2026-11-25', '【架空】Pacific Crest Foods Pty Ltd', 'AUD', '6000.00']])

const PURCH_H = ['Invoice', 'Date', 'Supplier', 'Currency', 'Amount']
csv('purchases-2026-11-05.csv', PURCH_H, [['P-2041', '2026-11-05', '【架空】Mizunara Foods Co., Ltd.', 'JPY', '3000000']])
csv('purchases-2026-11-12.csv', PURCH_H, [['P-2042', '2026-11-12', '【架空】Valdorne Ingredients B.V.', 'EUR', '15000.00']])
csv('purchases-2026-11-18.csv', PURCH_H, [['P-2043', '2026-11-18', '【架空】Great Plains Nut Co.', 'USD', '40000.00']])
csv('purchases-2026-11-23.csv', PURCH_H, [['P-2044', '2026-11-23', '【架空】Mizunara Foods Co., Ltd.', 'JPY', '1250000']])

const BANK_H = ['Date', 'Currency', 'In/Out', 'Amount', 'Counterparty', 'Reference']
csv('bank-2026-11.csv', BANK_H, [
  ['2026-11-20', 'USD', 'IN', '8000.00', '【架空】PT Sinar Lestari Pangan', 'S-1101'],
  ['2026-11-27', 'SGD', 'IN', '8500.00', '【架空】Harbourline Provisions Pte Ltd', 'S-1103'],
])
csv('bank-2026-12.csv', BANK_H, [
  ['2026-12-10', 'EUR', 'OUT', '15000.00', '【架空】Valdorne Ingredients B.V.', 'P-2042'],
  ['2026-12-11', 'USD', 'IN', '12000.00', '【架空】PT Sinar Lestari Pangan', 'S-1101'],
  ['2026-12-11', 'MYR', 'IN', '50000.00', '【架空】Kedai Rempah Selatan Sdn Bhd', 'S-1102'],
  ['2026-12-14', 'USD', 'OUT', '40000.00', '【架空】Great Plains Nut Co.', 'P-2043'],
  ['2026-12-15', 'JPY', 'OUT', '3000000', '【架空】Mizunara Foods Co., Ltd.', 'P-2041'],
])
console.log('data/ written')
