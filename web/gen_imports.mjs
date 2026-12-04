import ts from 'typescript';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

const RA = '/home/hatch/workspace/dev/athenya-refactor-wt/supabase/functions/run-agent';
function parse(path) {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}
function exportKinds(sf) {
  const kinds = new Map();
  const isExported = (s) => (s.modifiers ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);
  for (const st of sf.statements) {
    if (!isExported(st) && !ts.isExportDeclaration(st)) continue;
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) kinds.set(st.name.text, 'type');
    else if (ts.isFunctionDeclaration(st) && st.name) kinds.set(st.name.text, 'value');
    else if (ts.isClassDeclaration(st) && st.name) kinds.set(st.name.text, 'value');
    else if (ts.isEnumDeclaration(st)) kinds.set(st.name.text, 'value');
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) kinds.set(d.name.text, 'value');
    else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) if (!kinds.has(el.name.text)) kinds.set(el.name.text, 'value');
    }
  }
  return kinds;
}
const idx = parse(join(RA, 'index.ts'));
const exe = parse(join(RA, 'clay/execute.ts'));
const idxDecl = new Map();
const idxImports = new Map();
for (const st of idx.statements) {
  if (ts.isImportDeclaration(st)) {
    const src = st.moduleSpecifier.text; const c = st.importClause;
    if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const el of c.namedBindings.elements) idxImports.set(el.name.text, src);
    if (c?.name) idxImports.set(c.name.text, src);
    continue;
  }
  const exported = (st.modifiers ?? []).some(m => m.kind === ts.SyntaxKind.ExportKeyword);
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) idxDecl.set(st.name.text, 'value');
  else if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && st.name) idxDecl.set(st.name.text, 'type');
  else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) idxDecl.set(d.name.text, 'value');
  void exported;
}
const exeDecl = new Set(); const exeRefs = new Set();
(function walk(n, decl) {
  if (decl) {
    if (ts.isFunctionDeclaration(n) && n.name) exeDecl.add(n.name.text);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) exeDecl.add(n.name.text);
    if (ts.isParameter(n) && ts.isIdentifier(n.name)) exeDecl.add(n.name.text);
    if ((ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isClassDeclaration(n)) && n.name) exeDecl.add(n.name.text);
  }
  ts.forEachChild(n, c => walk(c, true));
})(exe, true);
(function refs(n) {
  if (ts.isIdentifier(n)) {
    const p = n.parent;
    const isProp = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
    if (!isProp) exeRefs.add(n.text);
  }
  ts.forEachChild(n, refs);
})(exe);
const globals = new Set(['console','JSON','Math','Date','Promise','Set','Map','Array','Object','String','Number','Boolean','Error','TypeError','RegExp','parseInt','parseFloat','isNaN','isFinite','encodeURIComponent','decodeURIComponent','setTimeout','clearTimeout','setInterval','clearInterval','fetch','URL','URLSearchParams','TextEncoder','TextDecoder','undefined','NaN','Infinity','globalThis','Deno','crypto','AbortController','AbortSignal','Request','Response','Headers','Record','ReturnType','Extract','NonNullable','PromiseLike','Partial','Readonly','Awaited','Parameters','InstanceType','btoa','atob','queueMicrotask','structuredClone','Blob','FormData','File']);
const free = [...exeRefs].filter(n => !exeDecl.has(n) && !globals.has(n));
const adjust = (src) => src.startsWith('../_shared/') ? '../../' + src.slice(3) : src.startsWith('./') ? '../' + src.slice(2) : src;
const bySrc = new Map();
const fromIndex = [];
for (const n of free.sort()) {
  if (idxDecl.has(n)) { fromIndex.push([n, idxDecl.get(n)]); continue; }
  const src = idxImports.get(n);
  if (!src) continue;
  const file = src.startsWith('npm:') || src.startsWith('https:') ? null : join(RA, src);
  let kind = 'value';
  if (file) { try { kind = exportKinds(parse(file)).get(n) ?? 'value'; } catch { kind = 'value'; } }
  if (!bySrc.has(src)) bySrc.set(src, []);
  bySrc.get(src).push([n, kind]);
}
let out = '';
for (const [src, names] of [...bySrc.entries()].sort()) {
  const parts = names.map(([n, k]) => k === 'type' ? `type ${n}` : n);
  out += `import { ${parts.join(', ')} } from "${adjust(src)}";\n`;
}
const idxParts = fromIndex.map(([n, k]) => k === 'type' ? `type ${n}` : n);
out += `import { ${idxParts.join(', ')} } from "../index.ts";\n`;
writeFileSync('/tmp/execute_imports.txt', out);
console.log(out.split('\n').length + ' import lines; fromIndex=' + fromIndex.length + ' names; sources=' + bySrc.size);
