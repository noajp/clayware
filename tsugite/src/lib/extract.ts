// Rule-based extraction: works with no AI at all. It reads the shapes that
// everyday work leaves behind — a question answered by someone else, a
// tagged note, a closed inquiry's cause and fix, a supervisor's remark that
// states a rule, a document section — and turns each into a Card with its
// evidence.

import {
  cleanMessage,
  firstSentence,
  hashId,
  isQuestion,
  questionToTitle,
  sentences,
  statementToTitle,
  tokenize,
} from "./text";
import type { Card, CardType, Evidence, Item } from "./types";

const TYPE_SIGNALS: Record<CardType, RegExp[]> = {
  pitfall: [/必ず/u, /絶対/u, /禁止/u, /しない(で|こと)/u, /ダメ|だめ/u, /事故/u, /ずれ/u, /NG/, /やめて/u, /てはダメ/u, /使わないで/u, /二重/u, /崩す/u, /回収/u, /誤出荷|取り違え|漏れ/u, /クレーム/u],
  procedure: [/順番|順序/u, /^\s*\d+[.．、)]/mu, /→/u, /まず/u, /次に|その後/u, /流す|流して|実行/u, /してから/u],
  criterion: [/場合|ときは|なら[、。]/u, /基準/u, /判断/u, /優先/u, /例外/u, /条件/u, /基本は/u, /だけ[、。]/u],
  term: [/とは/u, /のこと/u, /[＝=]/u, /呼ぶ|呼んで/u, /略/u, /^\s*-\s*\*\*/mu],
  contact: [/連絡|電話/u, /当番/u, /担当/u, /窓口|エスカレ/u, /さん[）)]?(に|から)/u, /から.{0,20}来る|が来る/u, /困ったら/u],
  background: [/経緯|もともと|昔/u, /それ以来|以来/u, /ため[。、]/u, /から[。]/u, /理由/u, /決定|決まった/u],
  case: [/原因/u, /対応[：:]/u, /再発防止/u],
};

/** What the asker wanted tells the type before the answer does. */
const QUESTION_HINTS: [RegExp, CardType][] = [
  [/誰|だれ|連絡先|困ったら|窓口/u, "contact"],
  [/順番|どうすれば|どうしたら|進め方|手順|流れ|どこを見れば|どこで確認/u, "procedure"],
  [/なぜ|どうして|理由/u, "background"],
  [/合って|どちら|てよい|よいの|いいの|何日まで|どこまで/u, "criterion"],
  [/とは|ってどこ|って何(?!日)|意味/u, "term"],
  [/したこと|前例/u, "case"],
];

export function hintFromQuestion(question: string): CardType | undefined {
  return QUESTION_HINTS.find(([re]) => re.test(question))?.[1];
}

/** Pick the card type whose signals the text matches most. */
export function classify(text: string, fallback: CardType = "background", hint?: CardType): CardType {
  let best: CardType = hint ?? fallback;
  // A hint from the question counts as two signals.
  let bestScore = hint ? 2 : 0;
  for (const [type, signals] of Object.entries(TYPE_SIGNALS) as [CardType, RegExp[]][]) {
    const score = signals.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    if (score > bestScore) {
      best = type;
      bestScore = score;
    }
  }
  return best;
}

const THANKS = /^(ありがとう|承知|了解|なるほど|助かり|わかりました|分かりました|すみません、後で)/u;

function quote(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function makeCard(
  type: CardType,
  title: string,
  body: string,
  evidenceItems: Item[],
  question?: string,
  context = "",
): Card {
  const dates = evidenceItems.map((i) => i.date).sort();
  const evidence: Evidence[] = evidenceItems.map((i) => ({ itemId: i.id, quote: quote(i.title ? `${i.title}：${i.text}` : i.text) }));
  return {
    id: `kn_${hashId(evidenceItems.map((i) => i.id).join("|") + title)}`,
    type,
    title,
    question,
    body: body.trim(),
    topic: "",
    keywords: tokenize(`${title}\n${body}\n${context}`),
    evidence,
    firstSeen: dates[0],
    lastSeen: dates[dates.length - 1],
    status: "unverified",
    alerts: [],
    extractedBy: "rule",
  };
}

/** Slack threads: questions with others' answers, and tagged notes. */
function fromThreads(items: Item[]): Card[] {
  const cards: Card[] = [];
  const threads = new Map<string, Item[]>();
  for (const it of items.filter((i) => i.kind === "slack")) {
    const key = it.threadId ?? it.id;
    threads.set(key, [...(threads.get(key) ?? []), it]);
  }
  for (const msgs of threads.values()) {
    msgs.sort((a, b) => a.date.localeCompare(b.date));
    const root = msgs.find((m) => m.isRoot) ?? msgs[0];
    const rest = msgs.filter((m) => m !== root);

    // A tagged note stands on its own ("【注意】…", "【共有】…").
    const tag = root.text.match(/^【([^】]{1,6})】/u)?.[1];
    if (tag && rest.length === 0) {
      const body = cleanMessage(root.text).replace(/^【[^】]{1,6}】\s*/u, "");
      const fallback: CardType = tag === "注意" ? "pitfall" : "background";
      cards.push(makeCard(classify(body, fallback), statementToTitle(root.text), body, [root]));
      continue;
    }
    if (rest.length === 0) continue;

    // Walk the thread: the asker may ask a follow-up, answered further down.
    const asker = root.author;
    let current: { q: Item; answers: Item[] } = { q: root, answers: [] };
    const exchanges = [current];
    for (const m of rest) {
      if (m.author === asker && isQuestion(m.text)) {
        current = { q: m, answers: [] };
        exchanges.push(current);
      } else if (m.author !== asker) {
        const t = cleanMessage(m.text);
        if (THANKS.test(t) && t.length < 40) continue;
        if (t.length < 40 && !/[A-Z_]{3,}|\d/.test(t)) continue;
        current.answers.push(m);
      }
    }
    for (const ex of exchanges) {
      if (!ex.answers.length) continue;
      const asked = isQuestion(ex.q.text);
      const body = ex.answers.map((a) => cleanMessage(a.text)).join("\n");
      const title = asked ? questionToTitle(ex.q.text) : statementToTitle(ex.q.text);
      const type = classify(body, "background", asked ? hintFromQuestion(title) : undefined);
      cards.push(makeCard(type, title, body, [ex.q, ...ex.answers], asked ? cleanMessage(ex.q.text) : undefined));
    }
  }
  return cards;
}

/** Closed inquiries, claims and tickets: what happened, why, and what to do next time. */
function fromTickets(items: Item[]): Card[] {
  return items
    .filter((i) => i.kind === "tickets" && i.text.trim().length > 20)
    .map((i) => {
      const title = (i.title ?? i.place).replace(/^［[^］]*］/u, "");
      const kind = i.title?.match(/^［([^］]*)］/u)?.[1] ?? "";
      const type: CardType = /障害|不具合|事故|クレーム|誤出荷/u.test(kind) || /原因[：:]/u.test(i.text) ? "case" : classify(i.text, "case");
      return makeCard(type, `${i.place} ${title}`, i.text, [i]);
    });
}

/** Remarks that state a rule (typo notes and approvals carry none). */
function fromReviews(items: Item[]): Card[] {
  return items
    .filter((i) => i.kind === "reviews")
    .filter((i) => {
      const t = i.text.trim();
      if (/^(nit|typo|LGTM|lgtm|👍|OK|誤字)/u.test(t)) return false;
      return t.length >= 30;
    })
    .map((i) => {
      // A remark on someone's slip is, before anything, a mistake to avoid.
      const type = classify(i.text, "pitfall");
      return makeCard(type === "criterion" ? "criterion" : "pitfall", statementToTitle(i.text), i.text, [i]);
    });
}

/** Document sections and mail: each section that says something. */
function fromDocs(items: Item[]): Card[] {
  const cards: Card[] = [];
  for (const i of items.filter((x) => x.kind === "doc" || x.kind === "mail")) {
    const text = i.text.trim();
    if (text.length < 20) continue;
    // A heading-less first section that only repeats the document's title says nothing.
    if (!i.title?.includes(" — ") && !text.includes("\n") && (i.title ?? "").includes(text.slice(0, 12))) continue;
    const heading = i.title?.split(" — ").pop() ?? i.title ?? i.place;

    // A glossary: one card per "- **term**: meaning" line.
    const glossary = [...text.matchAll(/^\s*-\s*\*\*(.+?)\*\*\s*[：:]\s*(.+)$/gmu)];
    if (glossary.length >= 3) {
      for (const g of glossary) {
        cards.push(makeCard("term", g[1].trim(), g[2].trim(), [i], undefined, i.title ?? ""));
      }
      continue;
    }

    // Decisions in minutes: one card per decided line.
    if (/決定事項/u.test(heading)) {
      for (const line of text.split("\n").map((l) => l.replace(/^\s*[-・*]\s*/u, "").trim()).filter((l) => l.length > 10)) {
        cards.push(makeCard(classify(line, "background"), statementToTitle(line), line, [i]));
      }
      continue;
    }
    if (/^(議題|宿題|出席)/u.test(heading)) continue;
    // Front matter ("作成：…", "日時：…") is about the document, not the work.
    const lines = text.split("\n").filter((l) => l.trim());
    if (lines.length && lines.every((l) => /^[^：:]{1,8}[：:]/u.test(l.trim()))) continue;

    const title = i.kind === "mail" ? (i.title ?? heading) : heading.replace(/^\d+[.．]\s*/u, "");
    const body = i.kind === "mail" ? sentences(text).filter((s) => !/(お世話になっております|よろしくお願い|ご担当者様|株式会社$)/u.test(s) && s.length > 12).join("\n") : text;
    cards.push(makeCard(classify(body, i.kind === "mail" ? "criterion" : "procedure", hintFromQuestion(heading)), title, body, [i], undefined, i.title ?? ""));
  }
  return cards;
}

export function extractByRules(items: Item[]): Card[] {
  return [...fromThreads(items), ...fromTickets(items), ...fromReviews(items), ...fromDocs(items)];
}

export { firstSentence };
