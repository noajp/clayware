// Clay's lesson draft without AI: the chosen knowledge in teaching order
// (big picture → flow → judgment → pitfalls), with Clay's lines and a quiz.

import { NARRATION, quizFor } from "./curriculum";
import { glyphOf } from "./text";
import type { Card, CardType } from "./types";
import type { Draft } from "./ai";

const ORDER: CardType[] = ["background", "procedure", "term", "criterion", "contact", "pitfall", "case"];

export function draftFromCards(cards: Card[], title = ""): Draft {
  const sorted = [...cards].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  const t = title || sorted[0]?.title || "新しい教材";
  return {
    title: t,
    glyph: glyphOf(t),
    steps: sorted.map((c) => ({ kind: c.type, heading: c.title, body: c.body, cardId: c.id, narration: NARRATION[c.type] })),
    quiz: quizFor(sorted, cards, `draft:${t}`, 3),
  };
}
