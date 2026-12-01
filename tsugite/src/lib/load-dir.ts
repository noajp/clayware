import fs from "node:fs";
import path from "node:path";
import type { InputFile } from "./importers";

/** Every file under `dir` as an InputFile with a path relative to `dir`. */
export function loadDir(dir: string): InputFile[] {
  const out: InputFile[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push({ path: path.relative(dir, p).split(path.sep).join("/"), content: fs.readFileSync(p, "utf8") });
    }
  };
  walk(dir);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
