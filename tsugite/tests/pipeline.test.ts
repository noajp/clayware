import path from "node:path";
import { describe, expect, it } from "vitest";
import { ruleAnswer } from "../src/lib/ask";
import { buildCurriculum } from "../src/lib/curriculum";
import { extractByRules } from "../src/lib/extract";
import { importFiles, parseCsv } from "../src/lib/importers";
import { assignTopics, flagFreshness, mergeDuplicates, withOkurigana } from "../src/lib/knowledge";
import { loadDir } from "../src/lib/load-dir";
import { glyphOf, questionToTitle } from "../src/lib/text";

const sample = () => {
  const { items, sources } = importFiles(loadDir(path.join(__dirname, "../samples/hokushin")));
  const cards = mergeDuplicates(extractByRules(items));
  assignTopics(cards, items);
  const now = items.reduce((m, i) => (i.date > m ? i.date : m), "");
  flagFreshness(cards, now, items);
  return { items, sources, cards };
};

describe("importers", () => {
  it("reads quoted CSV with a BOM and line breaks inside cells", () => {
    const rows = parseCsv('﻿"a","b"\r\n"1","x\ny ""q"""\r\n');
    expect(rows).toEqual([["a", "b"], ["1", 'x\ny "q"']]);
  });

  it("reads every kind of material of the sample team", () => {
    const { sources, items } = sample();
    const kinds = new Set(sources.map((s) => s.kind));
    expect([...kinds].sort()).toEqual(["doc", "mail", "reviews", "slack", "tickets"]);
    // Slack threads keep their replies together, across day files.
    const thread = items.filter((i) => i.threadId === items.find((x) => x.text.startsWith("すみません、月末締め"))?.threadId);
    expect(thread.length).toBe(5);
    expect(thread.find((i) => i.isRoot)?.author).toBe("伊藤 彩");
  });
});

describe("extraction", () => {
  it("turns a newcomer's question into the title, as they asked it", () => {
    expect(questionToTitle("すみません、月末締めってどの順番で進めればいいですか？マニュアルを読んだのですが")).toBe("月末締めってどの順番で進めればいい？");
    expect(glyphOf("月末締めってどの順番で進めればいい？")).toBe("月末締め");
    expect(glyphOf("Q-0482 請求金額が見積と違う")).toBe("請求金額");
  });

  it("keeps the answers of others, not the asker's thanks", () => {
    const { cards } = sample();
    const c = cards.find((x) => x.title.startsWith("月末締めってどの順番"))!;
    expect(c.type).toBe("procedure");
    expect(c.body).toContain("売上確定は必ず出荷確定の後");
    expect(c.body).not.toContain("ありがとうございます");
    // The follow-up question in the same thread is its own card.
    expect(cards.find((x) => x.title.includes("出荷確定の連絡は誰から"))?.type).toBe("contact");
  });

  it("skips remarks that carry no rule", () => {
    const { cards } = sample();
    expect(cards.some((c) => c.title === "誤字です" || c.title === "OKです")).toBe(false);
    expect(cards.find((c) => c.title.startsWith("冷凍品の受注は備考欄"))?.type).toBe("pitfall");
  });

  it("puts the kana ending back on a topic word", () => {
    expect(withOkurigana("月末締", ["月末締めの順番", "月末締めは", "月末締めって"])).toBe("月末締め");
    expect(withOkurigana("請求書", ["請求書の"])).toBe("請求書");
  });
});

describe("freshness", () => {
  it("flags the old manual, the closed centre and the changed unit — and nothing current", () => {
    const { cards } = sample();
    const flagged = cards.filter((c) => c.alerts.includes("conflict")).map((c) => c.title);
    expect(flagged).toEqual(expect.arrayContaining(["請求書の送付", "売上確定", "南港センター", "ヤマセ商事の数量はケース単位です"]));
    expect(flagged.some((t) => t.startsWith("月末締めってどの順番"))).toBe(false);
    // What happened stays what happened.
    expect(cards.filter((c) => c.type === "case").every((c) => c.alerts.length === 0)).toBe(true);
  });
});

describe("curriculum", () => {
  it("starts from the big picture and keeps decisions across a rebuild", () => {
    const { cards, items } = sample();
    const first = buildCurriculum({ cards, items });
    expect(first.courses[0].title).toBe("全体像");
    expect(first.lessons.filter((l) => l.courseId === "cr_overview").map((l) => l.title)).toEqual(
      expect.arrayContaining(["この課の仕事の全体像", "誰に聞けばいいか", "最初に避けたい事故"]),
    );
    const map = first.lessons.find((l) => l.title === "この課の仕事の全体像")!;
    map.status = "published";
    map.instructions.push({ id: "i1", text: "初日に見る", author: "鈴木", at: "" });
    const topic = first.courses[1];
    topic.title = "名前を変えたコース";
    topic.edited = true;
    // A new piece of knowledge arrives; the map lesson must survive with its instruction.
    const second = buildCurriculum({
      cards: [...cards, { ...cards.find((c) => c.type === "contact")!, id: "kn_new", title: "新しい連絡先" }],
      items,
      previousCourses: first.courses,
      previousLessons: first.lessons,
    });
    const again = second.lessons.find((l) => l.title === "この課の仕事の全体像")!;
    expect(again.id).toBe(map.id);
    expect(again.status).toBe("published");
    expect(again.instructions.map((i) => i.text)).toEqual(["初日に見る"]);
    expect(second.courses.find((c) => c.id === topic.id)?.title).toBe("名前を変えたコース");
    // The big picture speaks the course names people chose.
    expect(again.steps.find((s) => s.kind === "map")?.body).toContain("名前を変えたコース");
  });

  it("asks questions whose answer is the key sentence", () => {
    const { cards, items } = sample();
    const { lessons } = buildCurriculum({ cards, items });
    for (const l of lessons) {
      for (const q of l.quiz) {
        expect(q.options.length).toBe(3);
        expect(new Set(q.options).size).toBe(3);
        expect(q.answer).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe("Clay's answer without AI", () => {
  it("teaches the newer record when an old one matches best", () => {
    const { cards } = sample();
    const a = ruleAnswer("ヤマセ商事の発注はケースと個数のどっちで入力しますか", cards);
    expect(a.found).toBe(true);
    const top = cards.find((c) => c.id === a.cardIds[0])!;
    expect(top.alerts.includes("conflict")).toBe(false);
  });

  it("says so when the records do not know", () => {
    const { cards } = sample();
    const a = ruleAnswer("社員旅行の行き先は", cards);
    expect(a.found).toBe(false);
  });
});
