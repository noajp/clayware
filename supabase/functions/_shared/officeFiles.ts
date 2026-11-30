// Word, PowerPoint and Excel files written from what an AI hands over:
// Markdown for a document, slides for a deck, rows for a workbook. Pure and
// dependency-free — the ZIP container is written here too (entries stored,
// not deflated: every Office reader accepts it), so the same bytes come out
// in an Edge Function and in the tests. What a reader opens is the file's
// contract; the tests open the output with the zip reader and check the
// parts each format needs.

import { parseMarkdown, type Block, type Inline, type ListBlock } from "./noteMarkdown.ts";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type OfficeFormat = "docx" | "pptx" | "xlsx";
export const OFFICE_MIME: Record<OfficeFormat, string> = { docx: DOCX_MIME, pptx: PPTX_MIME, xlsx: XLSX_MIME };

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  // Characters XML 1.0 cannot carry at all.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

// ── ZIP (stored) ────────────────────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Pure. A ZIP archive of the entries, in order, stored uncompressed, names in UTF-8. */
export function zipStored(entries: { name: string; data: string | Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // 1980-01-01 00:00, the format's earliest date: the bytes depend on the input alone.
  const time = 0, date = (0 << 9) | (1 << 5) | 1;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const data = typeof e.data === "string" ? enc.encode(e.data) : e.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) { out.set(c, at); at += c.length; }
  return out;
}

const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list: [id: string, type: string, target: string, external?: boolean][]) =>
  `${XML}<Relationships xmlns="${REL_NS}">${list.map(([id, type, target, ext]) =>
    `<Relationship Id="${id}" Type="${OFFICE_REL}/${type}" Target="${esc(target)}"${ext ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

const coreProps = (title: string) => `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Clayware</dc:creator></cp:coreProperties>`;

// ── Word ────────────────────────────────────────────────────────────────────

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

interface Look { b?: boolean; i?: boolean; s?: boolean; code?: boolean; link?: boolean }

function wRun(text: string, look: Look): string {
  const pr = [
    look.link && '<w:rStyle w:val="Hyperlink"/>',
    look.b && "<w:b/>", look.i && "<w:i/>", look.s && "<w:strike/>",
    look.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>',
  ].filter(Boolean).join("");
  // A line break inside a paragraph (a Markdown soft break) stays a break.
  return text.split("\n").map((part, i) =>
    `${i ? "<w:r><w:br/></w:r>" : ""}${part ? `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(part)}</w:t></w:r>` : ""}`).join("");
}

/** Pure. The plain text of inline nodes. */
function inlineText(nodes: Inline[]): string {
  return nodes.map((n) => (n.t === "text" || n.t === "code" ? n.v : inlineText(n.c))).join("");
}

/** Pure. Column widths sharing `total` by how much each column holds (East
 *  Asian characters count twice), each at least half its even share and the
 *  widest capped, so one long column cannot squeeze the rest to nothing. */
export function columnWidths(rows: string[][], cols: number, total: number): number[] {
  const len = (t: string) => [...t].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0);
  const need = Array.from({ length: cols }, (_, i) => {
    let longest = 1;
    for (const r of rows.slice(0, 200)) longest = Math.max(longest, Math.min(len(r[i] ?? ""), 60));
    return longest;
  });
  const sum = need.reduce((a, b) => a + b, 0);
  // Every column first gets half its even share; the other half of the
  // width is shared by how much each holds.
  const floor = total / cols / 2;
  const rest = total - floor * cols;
  return need.map((n) => Math.floor(floor + (n / sum) * rest));
}

class DocWriter {
  links: string[] = [];
  numbered = 0;
  out: string[] = [];

  inline(nodes: Inline[], look: Look = {}): string {
    return nodes.map((n) => {
      switch (n.t) {
        case "text": return wRun(n.v, look);
        case "strong": return this.inline(n.c, { ...look, b: true });
        case "em": return this.inline(n.c, { ...look, i: true });
        case "del": return this.inline(n.c, { ...look, s: true });
        case "code": return wRun(n.v, { ...look, code: true });
        case "link": {
          this.links.push(n.href);
          return `<w:hyperlink r:id="rLink${this.links.length}">${this.inline(n.c, { ...look, link: true })}</w:hyperlink>`;
        }
      }
    }).join("");
  }

  para(runs: string, opts: { style?: string; num?: [number, number]; border?: boolean } = {}): string {
    const pr = [
      opts.style && `<w:pStyle w:val="${opts.style}"/>`,
      opts.num && `<w:numPr><w:ilvl w:val="${opts.num[1]}"/><w:numId w:val="${opts.num[0]}"/></w:numPr>`,
      opts.border && '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>',
    ].filter(Boolean).join("");
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${runs}</w:p>`;
  }

  list(b: ListBlock, level: number) {
    // Bullets share instance 1; each numbered list gets its own (2, 3, …), so each counts from 1.
    const numId = b.t === "ol" ? 2 + this.numbered++ : 1;
    for (const it of b.items) {
      const box = b.task ? wRun(it.checked ? "☑ " : "☐ ", {}) : "";
      this.out.push(this.para(box + this.inline(it.c), b.task ? { style: "ListParagraph" } : { style: "ListParagraph", num: [numId, Math.min(level, 8)] }));
      if (it.sub) this.list(it.sub, level + 1);
    }
  }

  table(head: Inline[][], rows: Inline[][][]) {
    let cols = Math.max(head.length, 1);
    for (const r of rows) if (r.length > cols) cols = r.length;
    // Columns share the text width (A4 less 25 mm margins = 9070 twips) by
    // how much they hold — a name column is not squeezed to a number's width.
    const widths = columnWidths([head, ...rows].map((r) => r.map((c) => inlineText(c))), cols, 9070);
    const w = (i: number) => widths[i];
    const row = (cells: Inline[][], header: boolean) => `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ""}${
      Array.from({ length: cols }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="${w(i)}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ""}</w:tcPr>${
        this.para(this.inline(cells[i] ?? [], header ? { b: true } : {}))}</w:tc>`).join("")}</w:tr>`;
    const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
    this.out.push(`<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>`
      + `<w:tblGrid>${widths.map((cw) => `<w:gridCol w:w="${cw}"/>`).join("")}</w:tblGrid>${head.length ? row(head, true) : ""}${rows.map((r) => row(r, false)).join("")}</w:tbl>`);
    // Word needs a paragraph between a table and whatever follows it.
    this.out.push("<w:p/>");
  }

  block(b: Block) {
    switch (b.t) {
      case "h": this.out.push(this.para(this.inline(b.c), { style: `Heading${b.level}` })); break;
      case "p": this.out.push(this.para(this.inline(b.c))); break;
      case "quote": this.out.push(this.para(this.inline(b.c), { style: "Quote" })); break;
      case "code": for (const line of b.v.split("\n")) this.out.push(this.para(wRun(line, {}), { style: "Code" })); break;
      case "hr": this.out.push(this.para("", { border: true })); break;
      case "ul": case "ol": this.list(b, 0); break;
      case "table": this.table(b.head, b.rows); break;
    }
  }
}

const DOC_STYLES = `${XML}<w:styles ${W_NS}>`
  + '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Yu Gothic" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="ja-JP"/></w:rPr></w:rPrDefault>'
  + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>'
  + [[1, 32], [2, 28], [3, 24]].map(([n, sz]) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${360 - n * 60}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`).join("")
  + '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/></w:pPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BFBFBF"/></w:pBdr><w:ind w:left="240"/></w:pPr><w:rPr><w:i/><w:color w:val="595959"/></w:rPr></w:style>'
  + '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>'
  + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>'
  + "</w:styles>";

function docNumbering(numberedLists: number): string {
  const bullets = ["•", "◦", "▪"];
  const level = (i: number, fmt: string, text: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${420 * (i + 1)}" w:hanging="300"/></w:pPr></w:lvl>`;
  const decimal = (i: number) => (["decimal", "lowerLetter", "lowerRoman"] as const)[i % 3];
  return `${XML}<w:numbering ${W_NS}>`
    + `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(i, "bullet", bullets[i % 3])).join("")}</w:abstractNum>`
    + `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => level(i, decimal(i), `%${i + 1}.`)).join("")}</w:abstractNum>`
    + '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
    + Array.from({ length: numberedLists }, (_, k) => `<w:num w:numId="${k + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join("")
    + "</w:numbering>";
}

/** Pure. Markdown as a Word document (A4), with `title` as its title line when given. */
export function writeDocx(markdown: string, title?: string): Uint8Array {
  const w = new DocWriter();
  if (title?.trim()) w.out.push(w.para(wRun(title.trim(), {}), { style: "Title" }));
  for (const b of parseMarkdown(markdown)) w.block(b);
  const body = w.out.join("") || "<w:p/>";
  return zipStored([
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
      + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: "_rels/.rels", data: `${XML}<Relationships xmlns="${REL_NS}">`
      + `<Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="word/document.xml"/>`
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: "docProps/core.xml", data: coreProps(title?.trim() || "") },
    { name: "word/_rels/document.xml.rels", data: rels([
      ["rStyles", "styles", "styles.xml"], ["rNumbering", "numbering", "numbering.xml"],
      ...w.links.map((href, i): [string, string, string, boolean] => [`rLink${i + 1}`, "hyperlink", href, true]),
    ]) },
    { name: "word/styles.xml", data: DOC_STYLES },
    { name: "word/numbering.xml", data: docNumbering(w.numbered) },
    { name: "word/document.xml", data: `${XML}<w:document ${W_NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>` },
  ]);
}

// ── Excel ───────────────────────────────────────────────────────────────────

export type CellValue = string | number | boolean | null;
export interface SheetInput { name: string; columns: string[]; rows: CellValue[][] }

/** "A", "B", … "Z", "AA", … for a 0-based column. */
export function columnName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Sheet names Excel accepts: no []:*?/\, at most 31 characters, unique. */
function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    // Excel also refuses a name starting or ending with an apostrophe, and "History".
    let base = raw.replace(/[[\]:*?/\\]/g, " ").trim().replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Sheet${i + 1}`;
    if (base.toLowerCase() === "history") base = `${base} 1`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Pure. A yyyy-mm-dd day as Excel's serial (days from 1899-12-30), or null. */
export function excelDay(v: string): number | null {
  const m = ISO_DAY.exec(v);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return Math.round(t / 86_400_000) + 25569;
}

// Styles: 0 plain, 1 bold header, 2 date.
const XLSX_STYLES = `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
  + "</styleSheet>";

function xCell(ref: string, v: CellValue): string {
  if (v === null || v === "") return "";
  if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
  if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : "";
  // A formula: "=SUM(B2:B9)" — Excel computes it on open.
  if (v.startsWith("=") && v.length > 1) return `<c r="${ref}"><f>${esc(v.slice(1))}</f></c>`;
  const day = excelDay(v);
  if (day !== null) return `<c r="${ref}" s="2"><v>${day}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v.slice(0, MAX_CELL_CHARS))}</t></is></c>`;
}

/** Excel's own limits: 16,384 columns (XFD), 32,767 characters in a cell. */
export const MAX_COLUMNS = 16_384;
const MAX_CELL_CHARS = 32_767;

function sheetXml(s: SheetInput): string {
  // A loop, not Math.max(...rows): a spread of 100k+ rows overflows the stack.
  let n = s.columns.length;
  for (const r of s.rows) if (r.length > n) n = r.length;
  n = Math.min(n, MAX_COLUMNS);
  // East Asian characters are about twice as wide as Latin ones.
  const textWidth = (v: unknown) => [...String(v ?? "")].reduce((w, ch) => w + (/[　-鿿＀-￯]/.test(ch) ? 2 : 1), 0);
  const width = (i: number) => Math.min(60, Math.max(8, Math.max(textWidth(s.columns[i]), ...s.rows.slice(0, 200).map((r) => textWidth(typeof r[i] === "string" && (r[i] as string).startsWith("=") ? "0000000000" : r[i]))) * 1.1 + 2));
  const cols = n ? `<cols>${Array.from({ length: n }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${width(i).toFixed(1)}" customWidth="1"/>`).join("")}</cols>` : "";
  const hasHeader = s.columns.length > 0;
  const header = hasHeader ? `<row r="1">${s.columns.slice(0, MAX_COLUMNS).map((c, i) => `<c r="${columnName(i)}1" t="inlineStr" s="1"><is><t xml:space="preserve">${esc(c)}</t></is></c>`).join("")}</row>` : "";
  const first = hasHeader ? 2 : 1;
  const body = s.rows.map((row, r) => `<row r="${r + first}">${row.slice(0, MAX_COLUMNS).map((v, i) => xCell(`${columnName(i)}${r + first}`, v)).join("")}</row>`).join("");
  const last = `${columnName(Math.max(0, n - 1))}${s.rows.length + first - 1}`;
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + (hasHeader ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : "")
    + `${cols}<sheetData>${header}${body}</sheetData>`
    + (hasHeader && s.rows.length ? `<autoFilter ref="A1:${last}"/>` : "")
    + "</worksheet>";
}

/** Pure. A workbook: one sheet per input, its columns as a bold frozen header with a filter. */
export function writeXlsx(sheets: SheetInput[]): Uint8Array {
  const list = sheets.length ? sheets : [{ name: "Sheet1", columns: [], rows: [] }];
  const names = sheetNames(list.map((s) => s.name));
  return zipStored([
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
      + "</Types>" },
    { name: "_rels/.rels", data: rels([["rId1", "officeDocument", "xl/workbook.xml"]]) },
    { name: "xl/workbook.xml", data: `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE_REL}"><sheets>`
      + names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")
      + "</sheets><calcPr fullCalcOnLoad=\"1\"/></workbook>" },
    { name: "xl/_rels/workbook.xml.rels", data: rels([
      ...list.map((_, i): [string, string, string] => [`rId${i + 1}`, "worksheet", `worksheets/sheet${i + 1}.xml`]),
      [`rId${list.length + 1}`, "styles", "styles.xml"],
    ]) },
    { name: "xl/styles.xml", data: XLSX_STYLES },
    ...list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ]);
}

// ── PowerPoint ──────────────────────────────────────────────────────────────

/** One slide: a title, and below it bullets (indent a bullet with two
 *  spaces per level), a paragraph of text, or a table. */
export interface SlideInput {
  title: string;
  subtitle?: string;
  bullets?: string[];
  body?: string;
  table?: { columns: string[]; rows: string[][] };
  notes?: string;
}

const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
// 16:9, in EMU.
const SW = 12192000, SH = 6858000;
const MARGIN = 609600;

const aRun = (text: string, opts: { sz?: number; b?: boolean; color?: string } = {}) =>
  `<a:r><a:rPr lang="ja-JP" altLang="en-US"${opts.sz ? ` sz="${opts.sz}"` : ""}${opts.b ? ' b="1"' : ""} dirty="0">${opts.color ? `<a:solidFill><a:srgbClr val="${opts.color}"/></a:solidFill>` : ""}<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;

/** Inline Markdown in a line (**bold**) as runs; other marks read as their text. */
function aRuns(text: string, opts: { sz?: number; color?: string; b?: boolean }): string {
  const plain = (nodes: Inline[]): string => nodes.map((n) => (n.t === "text" || n.t === "code" ? n.v : plain(n.c))).join("");
  const first = parseMarkdown(text)[0];
  const nodes: Inline[] = first?.t === "p" ? first.c : [{ t: "text", v: text }];
  const runs = nodes.map((n) => (n.t === "strong"
    ? aRun(plain(n.c), { ...opts, b: true })
    : aRun(n.t === "text" || n.t === "code" ? n.v : plain(n.c), opts)));
  return runs.join("") || aRun(text, opts);
}

function spTree(shapes: string): string {
  return '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
    + shapes + "</p:spTree>";
}

function textBox(id: number, name: string, x: number, y: number, cx: number, cy: number, paras: string, anchor: "t" | "ctr" = "t"): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
    + `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

function slideTable(id: number, t: NonNullable<SlideInput["table"]>, y: number): string {
  const cols = Math.max(t.columns.length, ...t.rows.map((r) => r.length), 1);
  const width = SW - MARGIN * 2;
  const colW = Math.floor(width / cols);
  const rowH = 370840;
  const cell = (text: string, header: boolean) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${aRun(text, { sz: 1400, b: header, color: header ? "FFFFFF" : "262626" })}</a:p></a:txBody>`
    + `<a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr">${["lnL", "lnR", "lnT", "lnB"].map((l) => `<a:${l} w="6350"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:${l}>`).join("")}<a:solidFill><a:srgbClr val="${header ? "404040" : "FFFFFF"}"/></a:solidFill></a:tcPr></a:tc>`;
  const row = (cells: string[], header: boolean) => `<a:tr h="${rowH}">${Array.from({ length: cols }, (_, i) => cell(cells[i] ?? "", header)).join("")}</a:tr>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
    + `<p:xfrm><a:off x="${MARGIN}" y="${y}"/><a:ext cx="${colW * cols}" cy="${rowH * (t.rows.length + 1)}"/></p:xfrm>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join("")}</a:tblGrid>`
    + row(t.columns, true) + t.rows.map((r) => row(r, false)).join("")
    + "</a:tbl></a:graphicData></a:graphic></p:graphicFrame>";
}

function slideXml(s: SlideInput, cover: boolean): string {
  const shapes: string[] = [];
  if (cover) {
    shapes.push(textBox(2, "Title", MARGIN, 2286000, SW - MARGIN * 2, 1143000, `<a:p><a:pPr algn="l"/>${aRuns(s.title, { sz: 4000, color: "1F1F1F", b: true })}</a:p>`, "ctr"));
    if (s.subtitle) shapes.push(textBox(3, "Subtitle", MARGIN, 3505200, SW - MARGIN * 2, 762000, `<a:p>${aRuns(s.subtitle, { sz: 2000, color: "595959" })}</a:p>`));
  } else {
    shapes.push(textBox(2, "Title", MARGIN, 381000, SW - MARGIN * 2, 838200, `<a:p>${aRuns(s.title, { sz: 2800, color: "1F1F1F", b: true })}</a:p>`, "ctr"));
    let y = 1371600;
    if (s.subtitle) {
      shapes.push(textBox(3, "Subtitle", MARGIN, 1219200, SW - MARGIN * 2, 381000, `<a:p>${aRuns(s.subtitle, { sz: 1600, color: "595959" })}</a:p>`));
      y = 1752600;
    }
    const bottom = SH - 457200;
    if (s.table) {
      shapes.push(slideTable(4, s.table, y));
    } else {
      const paras: string[] = [];
      for (const raw of s.bullets ?? []) {
        const lvl = Math.min(4, Math.floor((raw.match(/^ */)?.[0].length ?? 0) / 2));
        const text = raw.trim().replace(/^[-*•・]\s*/, "");
        if (!text) continue;
        const sz = lvl ? 1600 : 2000;
        paras.push(`<a:p><a:pPr marL="${342900 + lvl * 342900}" indent="-285750"><a:spcBef><a:spcPts val="${lvl ? 300 : 900}"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="${lvl ? "–" : "•"}"/></a:pPr>${aRuns(text, { sz, color: "262626" })}</a:p>`);
      }
      for (const line of (s.body ?? "").split(/\n{1,}/)) {
        if (line.trim()) paras.push(`<a:p><a:pPr><a:spcBef><a:spcPts val="600"/></a:spcBef></a:pPr>${aRuns(line.trim(), { sz: 1800, color: "262626" })}</a:p>`);
      }
      if (paras.length) shapes.push(textBox(4, "Body", MARGIN, y, SW - MARGIN * 2, bottom - y, paras.join("")));
    }
  }
  return `${XML}<p:sld ${P_NS}><p:cSld>${spTree(shapes.join(""))}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function notesXml(text: string): string {
  const paras = text.split("\n").map((l) => `<a:p>${l ? aRun(l, { sz: 1200 }) : ""}</a:p>`).join("");
  return `${XML}<p:notes ${P_NS}><p:cSld>${spTree(
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>'
    + `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody></p:sp>`,
  )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Clayware"><a:themeElements>`
  + '<a:clrScheme name="Clayware"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="262626"/></a:dk2><a:lt2><a:srgbClr val="F2F2F2"/></a:lt2>'
  + '<a:accent1><a:srgbClr val="404040"/></a:accent1><a:accent2><a:srgbClr val="7F7F7F"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="5B9BD5"/></a:accent4><a:accent5><a:srgbClr val="70AD47"/></a:accent5><a:accent6><a:srgbClr val="ED7D31"/></a:accent6>'
  + '<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>'
  + '<a:fontScheme name="Clayware"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Yu Gothic"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Yu Gothic"/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
  + '<a:fmtScheme name="Clayware"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>'
  + '<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>'
  + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
  + '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>'
  + "</a:themeElements></a:theme>";

const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const MASTER = `${XML}<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${spTree("")}</p:cSld>${CLR_MAP}`
  + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>';
const LAYOUT = `${XML}<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank">${spTree("")}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const NOTES_MASTER = `${XML}<p:notesMaster ${P_NS}><p:cSld>${spTree("")}</p:cSld>${CLR_MAP}</p:notesMaster>`;

/** Pure. A 16:9 deck: the first slide is the cover when `cover` is set,
 *  then one slide per input. Notes become speaker notes. */
export function writePptx(slides: SlideInput[], opts: { cover?: { title: string; subtitle?: string } } = {}): Uint8Array {
  const all: { s: SlideInput; cover: boolean }[] = [
    ...(opts.cover?.title ? [{ s: { title: opts.cover.title, subtitle: opts.cover.subtitle }, cover: true }] : []),
    ...slides.map((s) => ({ s, cover: false })),
  ];
  if (!all.length) all.push({ s: { title: " " }, cover: false });
  const withNotes = all.map((x, i) => (x.s.notes?.trim() ? i : -1)).filter((i) => i >= 0);
  const entries: { name: string; data: string }[] = [
    { name: "[Content_Types].xml", data: `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
      + '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
      + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
      + '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
      + (withNotes.length ? '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' : "")
      + all.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")
      + withNotes.map((i) => `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`).join("")
      + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>' },
    { name: "_rels/.rels", data: `${XML}<Relationships xmlns="${REL_NS}">`
      + `<Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="ppt/presentation.xml"/>`
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>' },
    { name: "docProps/core.xml", data: coreProps(opts.cover?.title ?? all[0].s.title) },
    { name: "ppt/presentation.xml", data: `${XML}<p:presentation ${P_NS} saveSubsetFonts="1">`
      + '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
      + (withNotes.length ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${all.length + 3}"/></p:notesMasterIdLst>` : "")
      + `<p:sldIdLst>${all.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst>`
      + `<p:sldSz cx="${SW}" cy="${SH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
    { name: "ppt/_rels/presentation.xml.rels", data: rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ...all.map((_, i): [string, string, string] => [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`]),
      [`rId${all.length + 2}`, "theme", "theme/theme1.xml"],
      ...(withNotes.length ? [[`rId${all.length + 3}`, "notesMaster", "notesMasters/notesMaster1.xml"] as [string, string, string]] : []),
    ]) },
    { name: "ppt/slideMasters/slideMaster1.xml", data: MASTER },
    { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]) },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: LAYOUT },
    { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]) },
    { name: "ppt/theme/theme1.xml", data: THEME },
  ];
  if (withNotes.length) {
    entries.push(
      { name: "ppt/notesMasters/notesMaster1.xml", data: NOTES_MASTER },
      { name: "ppt/notesMasters/_rels/notesMaster1.xml.rels", data: rels([["rId1", "theme", "../theme/theme2.xml"]]) },
      { name: "ppt/theme/theme2.xml", data: THEME },
    );
  }
  all.forEach(({ s, cover }, i) => {
    entries.push({ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s, cover) });
    const slideRels: [string, string, string][] = [["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]];
    if (s.notes?.trim()) {
      slideRels.push(["rId2", "notesSlide", `../notesSlides/notesSlide${i + 1}.xml`]);
      entries.push(
        { name: `ppt/notesSlides/notesSlide${i + 1}.xml`, data: notesXml(s.notes.trim()) },
        { name: `ppt/notesSlides/_rels/notesSlide${i + 1}.xml.rels`, data: rels([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${i + 1}.xml`]]) },
      );
    }
    entries.push({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels(slideRels) });
  });
  return zipStored(entries);
}

// ── Text for search ─────────────────────────────────────────────────────────

/** Pure. The words a deck carries, for the file index. */
export function slidesText(slides: SlideInput[], cover?: { title: string; subtitle?: string }): string {
  const lines: string[] = [];
  if (cover?.title) lines.push(cover.title, cover.subtitle ?? "");
  for (const s of slides) {
    lines.push(`# ${s.title}`, s.subtitle ?? "", ...(s.bullets ?? []).map((b) => b.trim()), s.body ?? "");
    if (s.table) lines.push(s.table.columns.join("\t"), ...s.table.rows.map((r) => r.join("\t")));
    if (s.notes) lines.push(s.notes);
  }
  return lines.filter(Boolean).join("\n");
}

/** Pure. A workbook's cells as tab-separated text, for the file index. */
export function sheetsText(sheets: SheetInput[]): string {
  return sheets.map((s) => [`# ${s.name}`, s.columns.join("\t"), ...s.rows.map((r) => r.map((v) => (v === null ? "" : String(v))).join("\t"))].join("\n")).join("\n\n");
}
