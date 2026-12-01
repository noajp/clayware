// Finding knowledge for a question or a task about to start, and Clay's
// answer when no AI is configured: the closest knowledge, quoted, with where
// it came from — or, when nothing fits, who to ask.

import { keySentence } from "./curriculum";
import { similarity, tokenize } from "./text";
import type { Card } from "./types";

export interface Hit {
  card: Card;
  score: number;
}

const live = (c: Card) => c.status !== "rejected" && c.status !== "outdated";

export function search(cards: Card[], query: string, opts: { boostRisk?: boolean; limit?: number } = {}): Hit[] {
  const q = query.normalize("NFKC").trim();
  if (!q) return [];
  const words = tokenize(q);
  const hits: Hit[] = [];
  for (const c of cards.filter(live)) {
    const hay = `${c.title}\n${c.body}`.normalize("NFKC");
    let score = 0;
    for (const w of words) {
      if (c.title.includes(w)) score += 3;
      else if (hay.includes(w)) score += 1.5;
      else if (c.keywords.includes(w)) score += 1;
    }
    score += similarity(q, c.title) * 4;
    if (opts.boostRisk && (c.type === "pitfall" || c.type === "procedure" || c.type === "case")) score *= 1.3;
    if (c.status === "verified") score *= 1.1;
    if (score >= 2) hits.push({ card: c, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 8);
}

export interface Answer {
  answer: string;
  cardIds: string[];
  found: boolean;
  by: "rule" | "ai";
}

export function ruleAnswer(question: string, cards: Card[]): Answer {
  const hits = search(cards, question, { limit: 3 });
  if (!hits.length || hits[0].score < 3) {
    const contacts = cards.filter((c) => live(c) && c.type === "contact").slice(0, 2);
    return {
      answer:
        "ごめんなさい、チームの記録にはまだこの答えが見つかりません。" +
        (contacts.length ? `聞く相手の手がかりは「${contacts.map((c) => c.title).join("」「")}」にあります。` : "") +
        "分かったことは管理者がナレッジに足せるので、聞いた答えを伝えてください。",
      cardIds: contacts.map((c) => c.id),
      found: false,
      by: "rule",
    };
  }
  // When the best match was overtaken by a newer record, teach the newer one.
  const byId = new Map(cards.map((c) => [c.id, c]));
  const swapped = hits.map((h) => {
    const newer = h.card.conflictWith ? byId.get(h.card.conflictWith) : undefined;
    return newer && live(newer) && h.card.status !== "verified" ? { card: newer, score: h.score } : h;
  });
  const seen = new Set<string>();
  const [top, ...rest] = swapped.filter((h) => !seen.has(h.card.id) && seen.add(h.card.id));
  const more = rest.filter((h) => h.score >= top.score * 0.6 && h.card.topic === top.card.topic).slice(0, 1);
  const parts = [`記録では、${keySentence(top.card, 120)}`, ...more.map((h) => keySentence(h.card, 100))];
  return { answer: parts.join(" "), cardIds: [top.card.id, ...more.map((h) => h.card.id)], found: true, by: "rule" };
}
