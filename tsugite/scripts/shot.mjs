// Screenshots of the pages given, at desktop and phone widths.
// node scripts/shot.mjs <outDir> <path> [path...]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [outDir, ...paths] = process.argv.slice(2);
const base = process.env.BASE ?? "http://localhost:3100";
const widths = (process.env.WIDTHS ?? "1440,390").split(",").map(Number);
const browser = await chromium.launch();
for (const w of widths) {
  const page = await browser.newPage({ viewport: { width: w, height: w > 600 ? 900 : 844 }, deviceScaleFactor: 1 });
  for (const p of paths) {
    await page.goto(base + p, { waitUntil: "networkidle" });
    const name = `${outDir}/${w}${p.replace(/[/?=&]/g, "_") || "_home"}.png`;
    const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    await page.screenshot({ path: name, fullPage: process.env.FULL === "1" });
    console.log(name, over ? "OVERFLOW-X" : "");
  }
  await page.close();
}
await browser.close();
