import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';

// The Agent's Office files (_shared/officeFiles.ts + fileTools' createDocument):
// each comes out as a ZIP an Office reader opens — checked here with JSZip
// (the container and its CRCs) and with the app's own readers, the ones the
// Files preview draws them with, so a file the Agent makes is a file the app shows.

// The app's readers parse XML with the browser's DOMParser.
const JSDOM_MODULE = 'jsdom';
const { JSDOM } = await import(/* @vite-ignore */ JSDOM_MODULE) as { JSDOM: new (html: string) => { window: Record<string, unknown> } };
const win = new JSDOM('').window;
Object.assign(globalThis, { DOMParser: win.DOMParser, Node: win.Node, Element: win.Element, XMLSerializer: win.XMLSerializer });
const { readDocLayout } = await import('@/Function/office/docLayout');
const { readDeck } = await import('@/Function/office/deckLayout');
const { readWorkbook } = await import('@/Function/office/sheetLayout');

// A path tsc does not follow: the Edge Functions are Deno code, checked by deno.
const SHARED = new URL('../../supabase/functions/_shared/', import.meta.url).pathname;
const office = await import(/* @vite-ignore */ SHARED + 'officeFiles.ts') as unknown as {
  writeDocx: (md: string, title?: string) => Uint8Array;
  writePptx: (slides: Record<string, unknown>[], opts?: { cover?: { title: string; subtitle?: string } }) => Uint8Array;
  writeXlsx: (sheets: { name: string; columns: string[]; rows: (string | number | boolean | null)[][] }[]) => Uint8Array;
  excelDay: (v: string) => number | null;
  columnWidths: (rows: string[][], cols: number, total: number) => number[];
  columnName: (i: number) => string;
};
const files = await import(/* @vite-ignore */ SHARED + 'fileTools.ts') as unknown as {
  buildDocument: (input: Record<string, unknown>) => { name: string; mime: string; bytes: Uint8Array; text: string } | { error: string };
};

const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
const wellFormed = async (bytes: Uint8Array) => {
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  for (const name of Object.keys(zip.files).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))) {
    const xml = await zip.file(name)!.async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror').length, name).toBe(0);
  }
  return zip;
};

describe('writeDocx', () => {
  const md = '## 要点\n\n完了は **5 件** / 16 件。[詳細](https://clayware.app) <b>&</b>\n\n| 状態 | 件数 |\n|---|---|\n| 完了 | 5 |\n\n1. 一つ目\n   - 下の段\n\n- [x] 済み\n\n> 引用\n\n```\na < b\n```';
  it('is a Word package with well-formed parts', async () => {
    const zip = await wellFormed(office.writeDocx(md, '週次報告書'));
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels']));
    expect(await zip.file('word/_rels/document.xml.rels')!.async('string')).toContain('Target="https://clayware.app" TargetMode="External"');
  });
  it('reads back through the app’s document reader with its headings, bold, table and lists', async () => {
    const layout = await readDocLayout(buf(office.writeDocx(md, '週次報告書')));
    const paras = layout.blocks.filter((b) => b.kind === 'p') as { runs: { text: string; bold: boolean }[]; heading: boolean }[];
    const text = (p: { runs: { text: string }[] }) => p.runs.map((r) => r.text).join('');
    expect(text(paras[0])).toBe('週次報告書');
    expect(paras.some((p) => p.heading && text(p) === '要点')).toBe(true);
    expect(paras.flatMap((p) => p.runs).some((r) => r.text === '5 件' && r.bold)).toBe(true);
    expect(paras.some((p) => text(p).includes('<b>&</b>'))).toBe(true);
    expect(layout.blocks.some((b) => b.kind === 'table')).toBe(true);
    expect(paras.some((p) => text(p).includes('☑ 済み'))).toBe(true);
  });
});

describe('columnWidths', () => {
  it('gives a long-named column more room than a number column, and never squeezes one below half its share', () => {
    const w = office.columnWidths([['Object', '完了'], ['オンボーディング改善', '3'], ['休眠顧客フォロー', '1']], 2, 9000);
    expect(w[0]).toBeGreaterThan(w[1]);
    expect(w[1]).toBeGreaterThanOrEqual(Math.floor(9000 / 2 / 2) - 1);
    expect(w.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(9000);
  });
});

describe('writePptx', () => {
  const slides = [
    { title: '今週の状況', bullets: ['完了 **5 件**', '  進行中 4 件'], notes: '話す内容' },
    { title: 'Object 別', table: { columns: ['Object', '完了'], rows: [['新規開拓', '2']] } },
    { title: '次の一手', body: '期日を見直す。' },
  ];
  it('is a 16:9 deck with a cover, one slide per input and speaker notes where given', async () => {
    const zip = await wellFormed(office.writePptx(slides, { cover: { title: '週次報告', subtitle: '2026-11-30' } }));
    expect(zip.file('ppt/slides/slide4.xml')).not.toBeNull();
    expect(zip.file('ppt/slides/slide5.xml')).toBeNull();
    expect(zip.file('ppt/notesSlides/notesSlide2.xml')).not.toBeNull();
    expect(zip.file('ppt/notesSlides/notesSlide3.xml')).toBeNull();
    const deck = await readDeck(buf(office.writePptx(slides, { cover: { title: '週次報告' } })));
    expect(deck.slides).toHaveLength(4);
    expect(deck.width / deck.height).toBeCloseTo(16 / 9, 2);
    expect(deck.slides[2].items.some((i) => i.kind === 'table')).toBe(true);
    expect(JSON.stringify(deck.slides[1])).toContain('進行中 4 件');
  });
  it('writes no notes master when no slide has notes', async () => {
    const zip = await wellFormed(office.writePptx([{ title: 'A' }]));
    expect(zip.file('ppt/notesMasters/notesMaster1.xml')).toBeNull();
  });
});

describe('writeXlsx', () => {
  it('writes numbers as numbers, yyyy-mm-dd as dates, = as formulas, and a frozen bold header', async () => {
    const bytes = office.writeXlsx([
      { name: 'Elements', columns: ['名前', '期日', '時間', '完了'], rows: [['A', '2026-11-20', 3, true], ['合計', null, '=SUM(C2:C2)', null]] },
      { name: 'Bad/Name:*?', columns: [], rows: [['x']] },
    ]);
    const zip = await wellFormed(bytes);
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).toContain('<f>SUM(C2:C2)</f>');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain(`<c r="B2" s="2"><v>${office.excelDay('2026-11-20')}</v></c>`);
    expect(await zip.file('xl/workbook.xml')!.async('string')).toContain('name="Bad Name"');
    const sheets = await readWorkbook(buf(bytes));
    expect(sheets.map((s) => s.name)).toEqual(['Elements', 'Bad Name']);
    expect(sheets[0].rows[1].cells[2]).toMatchObject({ numeric: true, value: 3 });
  });
  it('stays inside Excel’s limits: many rows, wide rows, long cells, reserved sheet names', async () => {
    const rows = Array.from({ length: 150_000 }, (_, i) => [i]);
    expect(() => office.writeXlsx([{ name: 'Big', columns: ['n'], rows }])).not.toThrow();
    const zip = await wellFormed(office.writeXlsx([
      { name: "'Q1'", columns: [], rows: [Array.from({ length: 20_000 }, () => 1)] },
      { name: 'History', columns: [], rows: [['x'.repeat(40_000)]] },
    ]));
    const book = await zip.file('xl/workbook.xml')!.async('string');
    expect(book).toContain('name="Q1"');
    expect(book).not.toContain('name="History"');
    const wide = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(wide).toContain('r="XFD1"');
    expect(wide).not.toContain('r="XFE1"');
    const long = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
    expect(long.match(/x{100,}/)![0].length).toBe(32_767);
  });
  it('reads Excel serials and column letters right', () => {
    expect(office.excelDay('1970-01-01')).toBe(25569);
    expect(office.excelDay('2026-02-30')).toBeNull();
    expect(office.columnName(0)).toBe('A');
    expect(office.columnName(27)).toBe('AB');
  });
});

describe('buildDocument (createDocument)', () => {
  it('picks the format from the extension and indexes the words', () => {
    const doc = files.buildDocument({ name: 'report.docx', title: '報告', markdown: '# 見出し\n本文' });
    expect('error' in doc ? doc.error : doc.mime).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    if (!('error' in doc)) expect(doc.text).toContain('本文');
    const xl = files.buildDocument({ name: 'a.xlsx', sheets: [{ name: 'S', columns: ['x'], rows: [[1]] }] });
    expect('error' in xl ? xl.error : xl.text).toContain('x\n1');
  });
  it('makes a Japanese PDF with extractable UCS2 text and pages', () => {
    const pdf = files.buildDocument({ name: '報告.pdf', title: '週次報告', markdown: '# 要点\n完了は5件です。\n\n- 次の仕事' });
    if ('error' in pdf) throw new Error(pdf.error);
    const raw = new TextDecoder().decode(pdf.bytes);
    expect(pdf.mime).toBe('application/pdf');
    expect(raw.startsWith('%PDF-1.4')).toBe(true);
    expect(raw).toContain('/HeiseiKakuGo-W5');
    expect(raw).toContain('90316b215831544a'); // 週次報告 in UTF-16BE
    expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
  });
  it('refuses a missing body, an unknown extension and a slide without a title', () => {
    expect(files.buildDocument({ name: 'a.docx' })).toHaveProperty('error');
    expect(files.buildDocument({ name: 'a.rtf', markdown: 'x' })).toHaveProperty('error');
    expect(files.buildDocument({ name: 'a.pptx', slides: [{ bullets: ['x'] }] })).toHaveProperty('error');
  });
});
