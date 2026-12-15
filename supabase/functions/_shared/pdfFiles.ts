// A PDF written from Markdown, pure and dependency-free. Japanese text uses
// the standard Adobe CID font HeiseiKakuGo-W5 with UniJIS-UCS2-H encoding,
// so no font file is embedded and readers can extract the text.
import { parseMarkdown, type Block, type Inline, type ListBlock } from "./noteMarkdown.ts";

const plain = (c: Inline[]): string => c.map((x) => x.t === "text" || x.t === "code" ? x.v : plain(x.c)).join("");
interface Line { text: string; size: number; gap: number; indent: number }

function linesOf(md: string, title?: string): Line[] {
  const out: Line[] = [];
  if (title) out.push({ text: title, size: 20, gap: 18, indent: 0 });
  const list = (b: ListBlock, depth: number) => b.items.forEach((it, i) => {
    out.push({ text: `${b.t === "ol" ? `${i + 1}.` : "・"} ${plain(it.c)}`, size: 11, gap: 4, indent: depth * 18 });
    if (it.sub) list(it.sub, depth + 1);
  });
  for (const b of parseMarkdown(md) as Block[]) {
    if (b.t === "h") out.push({ text: plain(b.c), size: b.level === 1 ? 17 : b.level === 2 ? 14 : 12, gap: 12, indent: 0 });
    else if (b.t === "p" || b.t === "quote") out.push({ text: plain(b.c), size: 11, gap: 8, indent: b.t === "quote" ? 18 : 0 });
    else if (b.t === "ul" || b.t === "ol") list(b, 0);
    else if (b.t === "table") {
      out.push({ text: b.head.map(plain).join(" | "), size: 11, gap: 4, indent: 0 });
      b.rows.forEach((r) => out.push({ text: r.map(plain).join(" | "), size: 11, gap: 4, indent: 0 }));
    } else if (b.t === "code") b.v.split("\n").forEach((t) => out.push({ text: t, size: 10, gap: 2, indent: 12 }));
    else if (b.t === "hr") out.push({ text: "────────", size: 11, gap: 8, indent: 0 });
  }
  return out.filter((l) => l.text.trim());
}

const width = (s: string) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) < 0x100 ? 0.55 : 1), 0);
function wrap(l: Line): string[] {
  const max = (595 - 112 - l.indent) / l.size;
  const rows: string[] = []; let cur = "";
  for (const ch of l.text) {
    if (ch === "\n" || (cur && width(cur + ch) > max)) { rows.push(cur); cur = ch === "\n" ? "" : ch; }
    else cur += ch;
  }
  if (cur) rows.push(cur);
  return rows.length ? rows : [""];
}
const hex = (s: string) => [...s].map((ch) => {
  const c = ch.codePointAt(0)!;
  return (c > 0xffff ? 0x3013 : c).toString(16).padStart(4, "0");
}).join("");

export function writePdf(markdown: string, title?: string): Uint8Array {
  const pages: string[][] = [[]]; let y = 785;
  for (const l of linesOf(markdown, title)) {
    for (const row of wrap(l)) {
      if (y < 64) { pages.push([]); y = 785; }
      pages[pages.length - 1].push(`BT /F1 ${l.size} Tf ${56 + l.indent} ${y} Td <${hex(row)}> Tj ET`);
      y -= l.size * 1.45;
    }
    y -= l.gap;
  }
  const objs: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objs[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = `<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /UniJIS-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 5 >> /DW 1000 >>] >>`;
  pages.forEach((p, i) => {
    const stream = p.join("\n");
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let pdf = "%PDF-1.4\n"; const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = pdf.length; pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n` +
    offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n `).join("\n") +
    `\ntrailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
