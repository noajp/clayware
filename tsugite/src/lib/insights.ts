// Who the team's knowledge comes from. On a busy team one person answers
// almost everything; this makes that visible, per topic, so a manager can see
// what would be lost if that person left.

import type { Card, Item } from "./types";

export interface Answerer {
  author: string;
  role?: string;
  answers: number;
  topics: { topic: string; answers: number }[];
}

export interface TopicReliance {
  topic: string;
  answers: number;
  top: string;
  /** Share of answers given by the top person, 0..1. */
  share: number;
}

/** Items in a card that answer, rather than ask. */
function answeringItems(card: Card, byId: Map<string, Item>): Item[] {
  const its = card.evidence.map((e) => byId.get(e.itemId)).filter((i): i is Item => !!i);
  if (card.question) {
    const asker = its[0]?.author;
    return its.slice(1).filter((i) => i.author !== asker);
  }
  return its.filter((i) => i.kind !== "doc" && i.kind !== "mail");
}

export function answerers(cards: Card[], items: Item[]): Answerer[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const map = new Map<string, Answerer>();
  for (const c of cards) {
    if (c.status === "rejected") continue;
    for (const it of answeringItems(c, byId)) {
      const a = map.get(it.author) ?? { author: it.author, role: it.authorRole, answers: 0, topics: [] };
      a.role ??= it.authorRole;
      a.answers += 1;
      const t = a.topics.find((x) => x.topic === c.topic);
      if (t) t.answers += 1;
      else a.topics.push({ topic: c.topic, answers: 1 });
      map.set(it.author, a);
    }
  }
  const list = [...map.values()].sort((a, b) => b.answers - a.answers);
  for (const a of list) a.topics.sort((x, y) => y.answers - x.answers);
  return list;
}

export function reliance(cards: Card[], items: Item[]): TopicReliance[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const per = new Map<string, Map<string, number>>();
  for (const c of cards) {
    if (c.status === "rejected") continue;
    for (const it of answeringItems(c, byId)) {
      const m = per.get(c.topic) ?? new Map<string, number>();
      m.set(it.author, (m.get(it.author) ?? 0) + 1);
      per.set(c.topic, m);
    }
  }
  return [...per.entries()]
    .map(([topic, m]) => {
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      const [top, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
      return { topic, answers: total, top, share: n / total };
    })
    .sort((a, b) => b.share - a.share || b.answers - a.answers);
}
