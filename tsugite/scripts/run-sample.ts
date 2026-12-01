// Runs the whole pipeline on the fictional team's raw material from scratch:
// npm run sample   (writes .data/store.json)
import { ingest } from "../src/lib/pipeline";
import { emptyStore, writeStore } from "../src/lib/store";
import { loadDir } from "../src/lib/load-dir";

const dir = process.argv[2] ?? "samples/hokushin";

async function main() {
  const store = emptyStore({
    company: "北辰食品株式会社",
    name: "営業部 受注課",
    newcomer: "佐藤 美咲",
    manager: "鈴木 健太",
    goal: "3月の月末締めを一人で回せるようになる（田中さんは4月に異動）",
  });
  const files = loadDir(dir);
  const res = await ingest(store, files);
  writeStore(store);
  for (const l of store.log) console.log("・" + l.message);
  console.log(`skipped: ${res.skipped.join(", ") || "なし"}`);
  for (const c of store.courses) {
    console.log(`\n■ ${c.title}（${c.lessonIds.length}本）`);
    for (const id of c.lessonIds) {
      const l = store.lessons.find((x) => x.id === id)!;
      console.log(`  - [${l.level}] ${l.title}  〈${l.glyph}〉 ${l.minutes}分 steps:${l.steps.length} quiz:${l.quiz.length}`);
    }
  }
}
main();
