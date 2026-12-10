import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// `elements` has no activity_space_id column: an Element's Space is its home
// Object's. PostgREST fails the whole query when a select names a column that
// does not exist, so a stray `activity_space_id` turns every lookup into
// "not found" (startElementRuns refused every Element this way). The unit
// tests mock the database and cannot see it; this reads the queries.

const root = new URL('../../supabase/functions/', import.meta.url).pathname;

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsFiles(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

/** The select / insert argument of every `.from("elements")` chain. */
function elementQueries(src: string): { kind: 'select' | 'insert'; arg: string; at: number }[] {
  const out: { kind: 'select' | 'insert'; arg: string; at: number }[] = [];
  const from = /\.from\(["']elements["']\)/g;
  let m: RegExpExecArray | null;
  while ((m = from.exec(src))) {
    const rest = src.slice(m.index + m[0].length, m.index + m[0].length + 1200);
    const call = rest.match(/^\s*(?:\/\/[^\n]*\n\s*)*\.(select|insert)\(/);
    if (!call) continue;
    const start = call[0].length;
    let depth = 1;
    let i = start;
    for (; i < rest.length && depth > 0; i++) {
      if (rest[i] === '(' || rest[i] === '{') depth++;
      else if (rest[i] === ')' || rest[i] === '}') depth--;
    }
    out.push({ kind: call[1] as 'select' | 'insert', arg: rest.slice(start, i - 1), at: m.index });
  }
  return out;
}

/** The columns a select names on elements itself, embedded tables removed. */
function ownColumns(selectArg: string): string {
  let s = selectArg;
  // Drop embedded resources: name(...) / alias:table!fk(...), innermost first.
  for (let k = 0; k < 5; k++) s = s.replace(/[\w:!]+\([^()]*\)/g, '');
  return s;
}

describe('elements has no activity_space_id column', () => {
  const files = tsFiles(root);

  it('finds the element queries it checks', () => {
    const n = files.reduce((acc, f) => acc + elementQueries(readFileSync(f, 'utf8')).length, 0);
    expect(n).toBeGreaterThan(20);
  });

  it('no select or insert on elements names it', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const q of elementQueries(src)) {
        const own = q.kind === 'select' ? ownColumns(q.arg) : q.arg;
        if (/\bactivity_space_id\b/.test(own)) {
          const line = src.slice(0, q.at).split('\n').length;
          offenders.push(`${f.slice(root.length)}:${line} (${q.kind})`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
