#!/usr/bin/env node
// S013 の届くもの（scenario「試験のデータ」）を、器に渡すファイルにして data/ に書き出す。
//   - NF-e の XML：全文（nfeProc）、要約（resNFe）、承認のない XML（NFe だけ）、取り消し（procEventoNFe）
//   - 届いた道ごとの包み：メールは .eml（X-Recebido-Em は会社のメールの入口が付ける受け取りの時刻）、
//     配信は会社の受け取りの道具が書く distDFe（問い合わせた CNPJ・受け取りの時刻・NSU）
//   - Clay が全文の XML を読んで品目ごとに出す行（items-<記号>.json。列の名前は XML のパス）
// 使い方: node vessel/simulations/S013/data.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = join(HERE, 'data')
mkdirSync(OUT, { recursive: true })

export const ESTAB = { UDI: '28415903000152', FSA: '28415903000233' }
export const EMIT = {
  E1: ['07321654000166', '【架空】Bebidas Campo Limpo Ltda', 'SP', '35'],
  E2: ['19874302000117', '【架空】Química Lar Paranaense Ltda', 'PR', '41'],
  E3: ['33102957000106', '【架空】Cerealista Planalto Goiano Ltda', 'GO', '52'],
  E4: ['41660238000120', '【架空】Importadora Porto Seco Campinas Ltda', 'SP', '35'],
  E5: ['52907415000147', '【架空】Comercial Rio Tapajós Ltda', 'PA', '15'],
}
const OTHER_DEST = '36229471000113'

// 品目：[xProd, NCM, orig, CST, qCom, vUnCom, vProd, pICMS, vICMS, pMVAST, vBCST, vICMSST]
export const NFE = {
  A: { dest: 'UDI', chave: '52261133102957000106550010000187341407182534', nNF: '18734', serie: '1', dhEmi: '2026-11-27 16:20', emit: 'E3', vNF: '25000.00', items: [['Arroz tipo 1 fardo 30 kg', '10063021', '0', '00', '1000', '25.00', '25000.00', '12.00', '3000.00']] },
  B: { dest: 'UDI', chave: '41261219874302000117550020000502111610938473', nNF: '50211', serie: '2', dhEmi: '2026-12-08 10:15', emit: 'E2', vNF: '42000.00', items: [
    ['Detergente líquido 500 ml cx 24', '34025000', '0', '00', '2000', '18.00', '36000.00', '12.00', '4320.00'],
    ['Palha de aço pct 60', '73231000', '0', '00', '1000', '6.00', '6000.00', '12.00', '720.00']] },
  C: { dest: 'UDI', chave: '41261219874302000117550020000503881274509160', nNF: '50388', serie: '2', dhEmi: '2026-12-13 14:30', emit: 'E2', vNF: '18000.00', items: [['Detergente líquido 500 ml cx 24', '34025000', '0', '00', '1000', '18.00', '18000.00', '12.00', '2160.00']] },
  D: { dest: 'UDI', chave: '35261207321654000166550010000991021831265743', nNF: '99102', serie: '1', dhEmi: '2026-12-14 09:05', emit: 'E1', vNF: '52639.38', items: [['Refrigerante 2 l fardo 6', '22021000', '0', '10', '3000', '15.00', '45000.00', '12.00', '5400.00', '60.98', '72441.00', '7639.38']] },
  E: { dest: 'UDI', chave: '35261241660238000120550010000073151509382614', nNF: '7315', serie: '1', dhEmi: '2026-12-16 17:40', emit: 'E4', vNF: '60000.00', items: [['Azeite de oliva extra virgem cx 12', '15092000', '1', '00', '500', '120.00', '60000.00', '12.00', '7200.00']] },
  F: { dest: 'FSA', chave: '35261207321654000166550010000991671193740269', nNF: '99167', serie: '1', dhEmi: '2026-12-09 08:50', emit: 'E1', vNF: '29000.00', items: [['Refrigerante 2 l fardo 6', '22021000', '0', '00', '2000', '14.50', '29000.00', '7.00', '2030.00']] },
  G: { dest: 'FSA', chave: '52261233102957000106550010000188021762018431', nNF: '18802', serie: '1', dhEmi: '2026-12-10 07:30', emit: 'E3', vNF: '20000.00', items: [['Arroz tipo 1 fardo 30 kg', '10063021', '0', '00', '800', '25.00', '20000.00', '12.00', '2400.00']] },
  H: { dest: 'UDI', chave: '15261252907415000147550010000004121348571206', nNF: '412', serie: '1', dhEmi: '2026-12-17 22:10', emit: 'E5', vNF: '10000.00', items: [['Papel sulfite A4 resma', '48025610', '0', '00', '2500', '4.00', '10000.00', '12.00', '1200.00']] },
  I: { dest: 'UDI', chave: '41261219874302000117550020000504301926483014', nNF: '50430', serie: '2', dhEmi: '2026-12-17 09:20', emit: 'E2', vNF: '9000.00', items: [['Detergente líquido 500 ml cx 24', '34025000', '0', '00', '500', '18.00', '9000.00', '12.00', '1080.00']] },
  J: { dest: 'UDI', chave: '52261233102957000106550010000190111583104678', nNF: '19011', serie: '1', dhEmi: '2026-12-29 15:00', emit: 'E3', vNF: '10000.00', items: [['Arroz tipo 1 fardo 30 kg', '10063021', '0', '00', '400', '25.00', '10000.00', '12.00', '1200.00']] },
  K: { dest: OTHER_DEST, chave: '35261207321654000166550010000991401140697357', nNF: '99140', serie: '1', dhEmi: '2026-12-09 09:30', emit: 'E1', vNF: '15000.00', items: [['Refrigerante 2 l fardo 6', '22021000', '0', '00', '1000', '15.00', '15000.00', '12.00', '1800.00']] },
}

// 届くもの：[時刻, 道, 記号, もの]。もの：full（全文）/ res（要約）/ raw（承認のない NFe）/ cancel（取り消し）
export const ARRIVALS = [
  ['2026-12-01 08:00', 'dfe', 'A', 'res'], ['2026-12-01 08:30', 'dfe', 'A', 'full'], ['2026-12-01 09:10', 'mail', 'A', 'full'],
  ['2026-12-08 11:00', 'mail', 'B', 'full'], ['2026-12-08 12:00', 'dfe', 'B', 'res'],
  ['2026-12-09 09:00', 'mail', 'F', 'full'], ['2026-12-09 10:00', 'mail', 'K', 'full'],
  ['2026-12-10 08:00', 'dfe', 'G', 'full'],
  ['2026-12-13 15:00', 'mail', 'C', 'raw'], ['2026-12-13 16:00', 'dfe', 'C', 'full'],
  ['2026-12-14 10:00', 'mail', 'D', 'full'], ['2026-12-14 12:00', 'dfe', 'D', 'full'],
  ['2026-12-17 08:00', 'mail', 'E', 'full'], ['2026-12-17 10:00', 'dfe', 'I', 'full'], ['2026-12-17 16:00', 'dfe', 'I', 'cancel'],
  ['2026-12-18 08:00', 'dfe', 'H', 'res'], ['2026-12-18 08:30', 'dfe', 'H', 'full'],
  ['2027-01-06 08:00', 'dfe', 'J', 'full'],
]

const iso = (t) => `${t.replace(' ', 'T')}:00-03:00`
const destCnpj = (n) => ESTAB[n.dest] ?? n.dest
const nProt = (n) => `1${n.chave.slice(0, 2)}26${n.chave.slice(25, 34)}`.slice(0, 15)
const PROT_AT = { A: '2026-11-27 16:22', B: '2026-12-08 10:16', C: '2026-12-13 15:40', D: '2026-12-14 09:06', E: '2026-12-16 17:41', F: '2026-12-09 08:51', G: '2026-12-10 07:31', H: '2026-12-17 22:11', I: '2026-12-17 09:21', J: '2026-12-29 15:01', K: '2026-12-09 09:31' }

function det(it, i) {
  const [xProd, ncm, orig, cst, q, vUn, vProd, pICMS, vICMS, pMVAST, vBCST, vICMSST] = it
  const st = cst === '10'
    ? `<ICMS10><orig>${orig}</orig><CST>10</CST><modBC>3</modBC><vBC>${vProd}</vBC><pICMS>${pICMS}</pICMS><vICMS>${vICMS}</vICMS><modBCST>4</modBCST><pMVAST>${pMVAST}</pMVAST><vBCST>${vBCST}</vBCST><pICMSST>18.00</pICMSST><vICMSST>${vICMSST}</vICMSST></ICMS10>`
    : `<ICMS00><orig>${orig}</orig><CST>00</CST><modBC>3</modBC><vBC>${vProd}</vBC><pICMS>${pICMS}</pICMS><vICMS>${vICMS}</vICMS></ICMS00>`
  return `    <det nItem="${i + 1}">
      <prod><cProd>${ncm}-${i + 1}</cProd><xProd>${xProd}</xProd><NCM>${ncm}</NCM><CFOP>6102</CFOP><uCom>UN</uCom><qCom>${q}.0000</qCom><vUnCom>${vUn}</vUnCom><vProd>${vProd}</vProd><vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vOutro>0.00</vOutro></prod>
      <imposto><ICMS>${st}</ICMS></imposto>
    </det>`
}

function nfeXml(k) {
  const n = NFE[k]
  const [cnpj, nome, uf, cuf] = EMIT[n.emit]
  const vProd = n.items.reduce((s, it) => s + Number(it[6]), 0).toFixed(2)
  const vST = n.items.reduce((s, it) => s + Number(it[11] ?? 0), 0).toFixed(2)
  return `<NFe xmlns="http://www.portalfiscal.inf.br/nfe">
  <infNFe Id="NFe${n.chave}" versao="4.00">
    <ide><cUF>${cuf}</cUF><natOp>Venda de mercadoria</natOp><mod>55</mod><serie>${n.serie}</serie><nNF>${n.nNF}</nNF><dhEmi>${iso(n.dhEmi)}</dhEmi><tpNF>1</tpNF><tpEmis>1</tpEmis></ide>
    <emit><CNPJ>${cnpj}</CNPJ><xNome>${nome}</xNome><enderEmit><UF>${uf}</UF></enderEmit></emit>
    <dest><CNPJ>${destCnpj(n)}</CNPJ></dest>
${n.items.map(det).join('\n')}
    <total><ICMSTot><vProd>${vProd}</vProd><vST>${vST}</vST><vNF>${n.vNF}</vNF></ICMSTot></total>
  </infNFe>
</NFe>`
}

function doc(k, kind) {
  const n = NFE[k]
  const [cnpj, nome] = EMIT[n.emit]
  if (kind === 'res') {
    return `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${n.chave}</chNFe><CNPJ>${cnpj}</CNPJ><xNome>${nome}</xNome><tpNF>1</tpNF><vNF>${n.vNF}</vNF><dhEmi>${iso(n.dhEmi)}</dhEmi><cSitNFe>1</cSitNFe></resNFe>`
  }
  if (kind === 'raw') return nfeXml(k)
  if (kind === 'cancel') {
    return `<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">
  <evento versao="1.00"><infEvento Id="ID110111${n.chave}01"><cOrgao>41</cOrgao><CNPJ>${cnpj}</CNPJ><chNFe>${n.chave}</chNFe><dhEvento>2026-12-17T15:45:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>${nProt(n)}</nProt><xJust>Pedido cancelado pelo cliente antes da saida</xJust></detEvento></infEvento></evento>
  <retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${n.chave}</chNFe><tpEvento>110111</tpEvento><dhRegEvento>2026-12-17T15:46:00-03:00</dhRegEvento></infEvento></retEvento>
</procEventoNFe>`
  }
  return `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
${nfeXml(k)}
<protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${n.chave}</chNFe><dhRecbto>${iso(PROT_AT[k])}</dhRecbto><nProt>${nProt(n)}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>
</nfeProc>`
}

export const fileName = (t, route, k, kind) => `${t.slice(0, 10)}-${t.slice(11, 13)}${t.slice(14, 16)}-${route}-${k}-${kind}.${route === 'mail' ? 'eml' : 'xml'}`

let nsu = 4180
for (const [t, route, k, kind] of ARRIVALS) {
  const n = NFE[k]
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n${doc(k, kind)}\n`
  let text
  if (route === 'mail') {
    const [, nome] = EMIT[n.emit]
    text = [
      `From: "${nome}" <nfe@fornecedor-${n.emit.toLowerCase()}.example>`,
      `To: nfe-entrada@atacadista-rio-paranaiba.example`,
      `Date: ${new Date(Date.parse(iso(t))).toUTCString().replace('GMT', '+0000')}`,
      `X-Recebido-Em: ${iso(t)}`,
      `Subject: NF-e ${n.nNF} serie ${n.serie}`,
      `Content-Type: text/xml; charset=UTF-8; name="${n.chave}${kind === 'raw' ? '' : '-procNFe'}.xml"`,
      '',
      body,
    ].join('\n')
  } else {
    nsu += 1
    const consulted = ESTAB[n.dest] ?? n.dest
    text = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Distribuição DF-e: documento recebido pelo coletor do Atacadista (descompactado do docZip) -->
<distDFe cnpjConsulta="${consulted}" recebido="${iso(t)}" NSU="${String(nsu).padStart(15, '0')}" schema="${kind === 'res' ? 'resNFe_v1.01' : kind === 'cancel' ? 'procEventoNFe_v1.00' : 'procNFe_v4.00'}">
${doc(k, kind)}
</distDFe>
`
  }
  writeFileSync(join(OUT, fileName(t, route, k, kind)), text)
}

// Clay の読み：全文の XML の品目ごとに 1 行。列の名前は XML のパス（function.json の取り込み口 itens_xml）
for (const k of Object.keys(NFE)) {
  const n = NFE[k]
  const [cnpj, nome, uf] = EMIT[n.emit]
  const rows = n.items.map((it, i) => {
    const [xProd, ncm, orig, cst, q, vUn, vProd, pICMS, vICMS, pMVAST, vBCST, vICMSST] = it
    return {
      'protNFe/infProt/chNFe': n.chave, 'det@nItem': String(i + 1), 'ide/nNF': n.nNF, 'ide/serie': n.serie, 'ide/dhEmi': n.dhEmi,
      'emit/CNPJ': cnpj, 'emit/xNome': nome, 'emit/enderEmit/UF': uf, 'dest/CNPJ': destCnpj(n), 'total/ICMSTot/vNF': n.vNF,
      'prod/xProd': xProd, 'prod/NCM': ncm, 'prod/qCom': q, 'prod/vUnCom': vUn, 'prod/vProd': vProd,
      'prod/vFrete': '0.00', 'prod/vSeg': '0.00', 'prod/vOutro': '0.00', 'prod/vDesc': '0.00',
      'ICMS/orig': orig, 'ICMS/CST': cst, 'ICMS/vBC': vProd, 'ICMS/pICMS': pICMS, 'ICMS/vICMS': vICMS,
      // ST の欄を持たない品目は空のまま（XML にない）
      'ICMS/pMVAST': pMVAST ?? '', 'ICMS/vBCST': vBCST ?? '', 'ICMS/vICMSST': vICMSST ?? '',
    }
  })
  writeFileSync(join(OUT, `items-${k}.json`), JSON.stringify(rows, null, 2) + '\n')
}
console.log('data/', ARRIVALS.length, 'arrivals,', Object.keys(NFE).length, 'item files')
