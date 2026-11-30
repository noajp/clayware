#!/usr/bin/env node
// S012 の届くもの（scenario.md「試験のデータ」）を data/ に書き出す：店ごと・日ごとの Corte Z の CSV、Arqueo の用紙（写真の代わりに用紙の文字）、銀行の明細の CSV。
// 使い方: node vessel/simulations/S012/data.mjs
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data')
mkdirSync(DATA, { recursive: true })

// 日付・店・レジ・Cajero・Efectivo・Tarjeta・Devoluciones Efectivo・Retiros・Arqueo の合計・500・200・100・50・20・硬貨
export const ROWS = [
  ['2026-12-14', 'GDL-01', 'CAJA-1', 'CJ-1101', '18452.50', '9310.00', '120.00', '10000.00', '9832.50', 12, 10, 15, 5, 4, '2.50'],
  ['2026-12-14', 'GDL-01', 'CAJA-2', 'CJ-1102', '15310.00', '7845.50', '0.00', '8000.00', '8795.00', 10, 12, 10, 6, 4, '15.00'],
  ['2026-12-14', 'GDL-04', 'CAJA-1', 'CJ-4101', '12780.40', '6120.00', '85.40', '6000.00', '7345.00', 8, 10, 10, 5, 4, '15.00'],
  ['2026-12-14', 'GDL-04', 'CAJA-2', 'CJ-4102', '9904.00', '4388.90', '0.00', '5000.00', '5964.00', 6, 8, 10, 5, 5, '14.00'],
  ['2026-12-14', 'ZAP-02', 'CAJA-1', 'CJ-2101', '7215.00', '3050.00', '0.00', '3000.00', '5215.00', 5, 8, 8, 5, 3, '5.00'],
  ['2026-12-15', 'GDL-01', 'CAJA-1', 'CJ-1101', '16980.00', '8902.00', '0.00', '9000.00', '9980.00', 12, 12, 12, 6, 4, '0.00'],
  ['2026-12-15', 'GDL-01', 'CAJA-2', 'CJ-1102', '14620.00', '7410.00', '250.00', '7000.00', '8570.00', 10, 12, 9, 4, 3, '10.00'],
  ['2026-12-15', 'GDL-04', 'CAJA-1', 'CJ-4101', '11450.00', '5876.25', '0.00', '6000.00', '6470.00', 7, 8, 10, 6, 3, '10.00'],
  ['2026-12-15', 'GDL-04', 'CAJA-2', 'CJ-4102', '10212.30', '4960.00', '112.30', '5000.00', '6079.50', 6, 10, 8, 4, 3, '19.50'],
  ['2026-12-15', 'ZAP-02', 'CAJA-1', 'GT-02', '6840.00', '2815.00', '0.00', '3000.00', '4840.00', 5, 7, 6, 3, 4, '10.00'],
]
const HEAD = 'Sucursal,Caja,Turno,Fecha,Cajero,Efectivo,Tarjeta,Devoluciones Efectivo,Retiros'
const line = (r, turno = 'T1') => [r[1], r[2], turno, r[0], r[3], r[4], r[5], r[6], r[7]].join(',')

for (const day of ['2026-12-14', '2026-12-15']) for (const store of ['GDL-01', 'GDL-04', 'ZAP-02']) {
  const rows = ROWS.filter((r) => r[0] === day && r[1] === store)
  writeFileSync(join(DATA, `corte-${store}-${day}.csv`), [HEAD, ...rows.map((r) => line(r))].join('\n') + '\n')
}
// 2026-12-16 12:00 に、締めた GDL-01 の 2026-12-15 の Corte Z に CAJA-2・T2 の行が足されて届く
{
  const rows = ROWS.filter((r) => r[0] === '2026-12-15' && r[1] === 'GDL-01')
  writeFileSync(join(DATA, 'corte-GDL-01-2026-12-15-T2.csv'), [HEAD, ...rows.map((r) => line(r)), 'GDL-01,CAJA-2,T2,2026-12-15,CJ-1102,300.00,0.00,0.00,0.00'].join('\n') + '\n')
}

// Arqueo の用紙：担当が書いた合計と金種ごとの枚数。写真の代わりに、用紙に書いてある文字をそのままテキストのファイルにする
const sheet = (r, total) => [
  'ARQUEO DE CAJA', `Sucursal: ${r[1]}`, `Caja: ${r[2]}`, 'Turno: T1', `Fecha: ${r[0]}`, `Cajero: ${r[3]}`,
  `Billetes de 500: ${r[9]}`, `Billetes de 200: ${r[10]}`, `Billetes de 100: ${r[11]}`, `Billetes de 50: ${r[12]}`, `Billetes de 20: ${r[13]}`,
  `Monedas (importe): ${r[14]}`, `Total contado: ${total ?? r[8]}`, `Firma del cajero: ${r[3]}`,
].join('\n') + '\n'
for (const r of ROWS) writeFileSync(join(DATA, `arqueo-${r[1]}-${r[2]}-${r[0]}.txt`), sheet(r))
// ZAP-02 の 2026-12-15 は 2026-12-16 09:50 に数え直した用紙を送り直す（合計 4,740.00）
writeFileSync(join(DATA, 'arqueo-ZAP-02-CAJA-1-2026-12-15-resent.txt'), sheet(ROWS.at(-1), '4740.00').replace('ARQUEO DE CAJA', 'ARQUEO DE CAJA (RECONTEO)'))

// 銀行の明細
const BANK = [
  ['M-5501', '2026-12-15', '33627.50', 'GDL-01-20261214', 'DEPOSITO TRASLADO VALORES'],
  ['M-5502', '2026-12-15', '22309.00', 'GDL-04-20261214', 'DEPOSITO TRASLADO VALORES'],
  ['M-5503', '2026-12-15', '7215.00', 'ZAP-02-20261214', 'DEPOSITO TRASLADO VALORES'],
  ['M-5504', '2026-12-16', '30550.00', 'GDL-01-20261215', 'DEPOSITO TRASLADO VALORES'],
  ['M-5505', '2026-12-16', '21049.50', 'GDL-04-20261215', 'DEPOSITO TRASLADO VALORES BILLETE FALSO 500'],
  ['M-5506', '2026-12-17', '6740.00', 'ZAP-02-20261215', 'DEPOSITO TRASLADO VALORES'],
]
for (const day of ['2026-12-15', '2026-12-16', '2026-12-17']) {
  writeFileSync(join(DATA, `bank-${day}.csv`), ['Movimiento,Fecha,Importe,Referencia,Concepto', ...BANK.filter((b) => b[1] === day).map((b) => b.join(','))].join('\n') + '\n')
}
console.log('data written')
