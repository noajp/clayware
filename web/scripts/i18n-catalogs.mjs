// Writes one file of translations per language into public/i18n/<locale>.json
// from the catalog the app is written against (src/Function/i18n/messages.ts).
// A viewer downloads only their own language, and someone reading English
// downloads none; the head of the page starts the download before the app's
// JavaScript (app/layout.tsx), and Function/i18n/catalog.ts takes it from there.
//
// The catalog is TypeScript: Node reads it with its own type stripping, and a
// resolve hook finds the files its imports name without an extension or with
// the '@/' alias. Generated output is not committed (.gitignore).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'public', 'i18n');

if (!process.features.typescript) {
  throw new Error('i18n-catalogs: this Node cannot read TypeScript (needs 22.18 or later)');
}

const hook = `
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const src = ${JSON.stringify(join(web, 'src'))};
export async function resolve(specifier, context, next) {
  let base = null;
  if (specifier.startsWith('@/')) base = join(src, specifier.slice(2));
  else if (/^\\.\\.?\\//.test(specifier) && context.parentURL && !/\\.[mc]?[jt]sx?$/.test(specifier)) {
    base = join(dirname(fileURLToPath(context.parentURL)), specifier);
  }
  if (base) {
    for (const ext of ['.ts', '/index.ts']) {
      if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, format: 'module-typescript', shortCircuit: true };
    }
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hook)}`);

// Type stripping says it is experimental on every run; that is expected here.
process.removeAllListeners('warning');
const { MESSAGES } = await import('@/Function/i18n/messages');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [locale, messages] of Object.entries(MESSAGES)) {
  writeFileSync(join(out, `${locale}.json`), JSON.stringify(messages));
}
console.log(`i18n-catalogs: ${Object.keys(MESSAGES).join(', ')} → public/i18n`);
