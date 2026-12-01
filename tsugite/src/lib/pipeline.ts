// The whole run: files → items → knowledge → topics → freshness → courses.
// Human decisions (review status, notes, edits, publishing) survive a rerun.

import { aiAvailable, aiExtract, describeAiError } from "./ai";
import { buildCurriculum } from "./curriculum";
import { extractByRules } from "./extract";
import { importFiles, type InputFile } from "./importers";
import { assignTopics, flagFreshness, mergeDuplicates } from "./knowledge";
import { log } from "./store";
import type { Card, Store } from "./types";

/** Newest date in the material: what "old" is measured against. */
function materialNow(store: Store): string {
  return store.items.reduce((m, i) => (i.date > m ? i.date : m), new Date(0).toISOString());
}

/** Rebuild knowledge from every item, keeping what people decided. */
export async function rebuildKnowledge(store: Store, opts: { useAi?: boolean } = {}): Promise<void> {
  const useAi = opts.useAi ?? aiAvailable();
  const previous = new Map(store.cards.map((c) => [c.id, c]));
  const manual = store.cards.filter((c) => c.extractedBy === "manual");
  let extracted: Card[];
  if (useAi) {
    try {
      extracted = await aiExtract(store.items, [...new Set(store.cards.map((c) => c.topic).filter(Boolean))]);
      store.extractor = "ai";
      log(store, `Clay（AI）が ${store.items.length} 件の素材から ${extracted.length} 件のナレッジを取り出しました`);
    } catch (e) {
      log(store, `AI での抽出に失敗したため、ルールで抽出しました：${describeAiError(e)}`);
      extracted = extractByRules(store.items);
      store.extractor = "rule";
    }
  } else {
    extracted = extractByRules(store.items);
    store.extractor = "rule";
    log(store, `Clay（ルール）が ${store.items.length} 件の素材から ${extracted.length} 件のナレッジ候補を取り出しました`);
  }
  let cards = mergeDuplicates(extracted);
  // Decisions people made on a card stay with it.
  for (const c of cards) {
    const p = previous.get(c.id);
    if (!p) continue;
    c.status = p.status;
    c.reviewerNote = p.reviewerNote;
    c.reviewedAt = p.reviewedAt;
    if (p.reviewedAt) {
      c.title = p.title;
      c.body = p.body;
      c.type = p.type;
    }
    if (p.topic && p.reviewedAt) c.topic = p.topic;
  }
  cards = [...cards, ...manual.filter((m) => !cards.some((c) => c.id === m.id))];
  assignTopics(cards, store.items);
  flagFreshness(cards, materialNow(store), store.items);
  store.cards = cards;
  const conflicts = cards.filter((c) => c.alerts.includes("conflict")).length;
  log(store, `重複をまとめて ${cards.length} 件。トピック ${new Set(cards.map((c) => c.topic)).size} 個。新しい記録と食い違う可能性 ${conflicts} 件`);
}

export function rebuildCourses(store: Store): void {
  const { courses, lessons } = buildCurriculum({
    cards: store.cards,
    items: store.items,
    previousCourses: store.courses,
    previousLessons: store.lessons,
  });
  store.courses = courses;
  store.lessons = lessons;
  log(store, `Clay が教材を組み直しました：コース ${courses.length}、教材 ${lessons.length}`);
}

/** Import files into the store and run everything after. */
export async function ingest(store: Store, files: InputFile[], opts: { useAi?: boolean } = {}): Promise<{ added: number; skipped: string[] }> {
  const res = importFiles(files);
  const knownItems = new Set(store.items.map((i) => i.id));
  const fresh = res.items.filter((i) => !knownItems.has(i.id));
  for (const s of res.sources) {
    const prev = store.sources.find((x) => x.id === s.id);
    const count = res.items.filter((i) => i.sourceId === s.id && !knownItems.has(i.id)).length;
    if (prev) {
      prev.itemCount += count;
      prev.importedAt = s.importedAt;
    } else store.sources.push({ ...s, itemCount: count });
  }
  store.items.push(...fresh);
  log(store, `${files.length} ファイルを取り込みました（新しい素材 ${fresh.length} 件${res.skipped.length ? `、読めなかったファイル ${res.skipped.length}` : ""}）`);
  await rebuildKnowledge(store, opts);
  rebuildCourses(store);
  store.lastRunAt = new Date().toISOString();
  return { added: fresh.length, skipped: res.skipped };
}
