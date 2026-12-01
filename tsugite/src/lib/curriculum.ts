// Clay turns the knowledge into something it can teach. The order goes from
// the big picture to the details:
//   1. 全体像 — what the team does, its day and year, who knows what, the
//      words everyone uses, the accidents to avoid first;
//   2. one course per topic, each from its flow and procedures, to the
//      judgment calls, to the pitfalls and past cases.
// Lessons a manager wrote or edited in Studio are kept as they are.

import { answerers } from "./insights";
import { firstSentence, glyphOf, hashId, sentences } from "./text";
import {
  CARD_TYPE_LABEL,
  type Card,
  type CardType,
  type Course,
  type Item,
  type Lesson,
  type LessonLevel,
  type LessonStep,
  type QuizQuestion,
  type StepKind,
} from "./types";

export const NARRATION: Record<StepKind, string> = {
  procedure: "順番どおりに見ていきましょう。順番そのものに意味があります。",
  criterion: "迷ったときの判断の基準です。どんな場合に、どうするかを押さえましょう。",
  pitfall: "ここは実際に事故やクレームにつながったところです。理由と一緒に覚えましょう。",
  case: "実際にあったことです。何が起きて、どう防ぐのかを見ましょう。",
  term: "現場でよく出てくる言葉です。言葉が分かると、会話についていけます。",
  contact: "困ったときに誰に聞けばいいかです。一人で抱えなくて大丈夫です。",
  background: "なぜそうなっているかの背景です。理由が分かると忘れにくくなります。",
  map: "まずはこの課の仕事の全体を見渡しましょう。細かいことは後のコースで一つずつ見ます。",
  people: "誰が何に詳しいかです。聞く相手が分かれば、仕事は止まりません。",
  note: "管理者からの補足です。",
};

const CAUTION_CONFLICT = "この内容は、もっと新しいやり取りと食い違っているかもしれません。いまベテランに確認してもらっています。";

const ORG = /配属|異動|引き継ぎ|受け入れ|教える時間|しか知らない|しか回せて/u;
const LEVEL_OF: Record<CardType, LessonLevel> = {
  background: "whole",
  procedure: "whole",
  term: "whole",
  criterion: "judge",
  contact: "judge",
  pitfall: "detail",
  case: "detail",
};
const LEVEL_ORDER: LessonLevel[] = ["whole", "judge", "detail"];
const TYPE_ORDER: CardType[] = ["background", "procedure", "term", "criterion", "contact", "pitfall", "case"];

const usable = (c: Card) => c.status !== "rejected" && c.status !== "outdated";

function lineCount(body: string, re: RegExp) {
  return body.split("\n").filter((l) => re.test(l)).length;
}
const isDayFlow = (c: Card) => lineCount(c.body, /\d{1,2}[:：]\d{2}/) >= 3;
const isYearFlow = (c: Card) => lineCount(c.body, /(\d{1,2}月|毎月|月末|年度末)/) >= 3;
const isOrg = (c: Card) => (c.type === "background" || c.type === "criterion" || c.type === "procedure" || c.type === "contact") && ORG.test(`${c.title}\n${c.body}`) && !isDayFlow(c) && !isYearFlow(c);

/** The sentence that carries the point: a rule, an order, a condition. */
export function keySentence(card: Card, max = 72): string {
  const ss = sentences(card.body).filter((s) => s.length >= 8);
  const s = ss.find((x) => /必ず|絶対|ダメ|しない|場合|ときは|順番|→|まず|だけ|必要/u.test(x)) ?? ss[0] ?? card.body;
  const t = s.replace(/^\d+[.．、)]\s*/u, "");
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function stepFromCard(card: Card): LessonStep {
  const lines = card.body
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^(\d+[.．、)]|[-・])\s*/u.test(l))
    .map((l) => l.replace(/^(\d+[.．、)]|[-・])\s*/u, ""));
  return {
    kind: card.type,
    heading: card.title,
    body: card.body,
    lines: lines.length >= 2 ? lines : undefined,
    cardId: card.id,
    narration: NARRATION[card.type],
    caution: card.alerts.includes("conflict") ? CAUTION_CONFLICT : undefined,
  };
}

/** A deterministic shuffle so a rebuild does not move the answers around. */
function seededOrder<T>(xs: T[], seed: string): T[] {
  return xs
    .map((x, i) => ({ x, k: hashId(`${seed}:${i}`) }))
    .sort((a, b) => a.k.localeCompare(b.k))
    .map((v) => v.x);
}

export function quizFor(cards: Card[], pool: Card[], seed: string, max = 2): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  const askable = cards.filter((c) => c.type !== "term" && c.type !== "background");
  for (const c of [...askable, ...cards.filter((c) => !askable.includes(c))]) {
    if (out.length >= max) break;
    const correct = keySentence(c);
    if (correct.length < 10) continue;
    // Wrong answers that look like right ones: same topic first, then the same kind of knowledge.
    const others = [
      ...seededOrder(pool.filter((p) => p.id !== c.id && p.topic === c.topic), `${seed}:${c.id}:t`),
      ...seededOrder(pool.filter((p) => p.id !== c.id && p.topic !== c.topic && p.type === c.type), `${seed}:${c.id}:k`),
      ...seededOrder(pool.filter((p) => p.id !== c.id && p.topic !== c.topic && p.type !== c.type), `${seed}:${c.id}:o`),
    ]
      .map((p) => keySentence(p))
      .filter((s, i, a) => s !== correct && s.length >= 10 && a.indexOf(s) === i)
      .slice(0, 2);
    if (others.length < 2) continue;
    const options = seededOrder([correct, ...others], `${seed}:${c.id}:o`);
    out.push({
      id: `q_${hashId(`${seed}:${c.id}`)}`,
      question: c.question || c.title.endsWith("？") ? `${c.title.replace(/[?？]$/u, "")}？ 正しいものを選んでください。` : `「${glyphOf(c.title, 20)}」について、正しいものを選んでください。`,
      options,
      answer: options.indexOf(correct),
      explain: firstSentence(c.body, 160),
      cardId: c.id,
    });
  }
  return out;
}

const minutesOf = (steps: LessonStep[]) => Math.max(1, Math.ceil(steps.reduce((n, s) => n + s.body.length + s.heading.length, 0) / 400));

interface BuildInput {
  cards: Card[];
  items: Item[];
  previousCourses?: Course[];
  previousLessons?: Lesson[];
}

function lesson(courseId: string, level: LessonLevel, cards: Card[], steps: LessonStep[], pool: Card[], order: number, title?: string, glyph?: string): Lesson {
  const lead = cards[0];
  const t = title ?? lead.title;
  // A lesson with a fixed title keeps its id when its cards change.
  const id = `ls_${hashId(title ? `${courseId}:${title}` : `${courseId}:${level}:${cards.map((c) => c.id).join(",")}`)}`;
  return {
    id,
    courseId,
    level,
    status: "draft",
    origin: "clay",
    instructions: [],
    attachments: [],
    title: t,
    glyph: glyph ?? glyphOf(t),
    lead: lead?.type ?? "background",
    cardIds: cards.map((c) => c.id),
    steps,
    quiz: quizFor(cards, pool, id),
    minutes: minutesOf(steps),
    order,
  };
}

const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export function buildCurriculum({ cards, items, previousCourses = [], previousLessons = [] }: BuildInput): { courses: Course[]; lessons: Lesson[] } {
  const pool = cards.filter(usable);
  const courses: Course[] = [];
  const lessons: Lesson[] = [];

  // ---- What goes to the big picture.
  const org = pool.filter(isOrg);
  const day = pool.filter(isDayFlow);
  const year = pool.filter(isYearFlow);
  const contacts = pool.filter((c) => c.type === "contact" && !org.includes(c));
  const terms = pool.filter((c) => c.type === "term");
  const inOverview = new Set([...org, ...day, ...year, ...contacts, ...terms].map((c) => c.id));

  // ---- Topic courses first (the map in the big picture points to them).
  const topics = new Map<string, Card[]>();
  for (const c of pool.filter((c) => !inOverview.has(c.id))) topics.set(c.topic || "その他", [...(topics.get(c.topic || "その他") ?? []), c]);
  const asked = (cs: Card[]) => cs.filter((c) => c.question).length;
  const topicList = [...topics.entries()]
    .filter(([, cs]) => cs.length > 0)
    .sort((a, b) => (a[0] === "その他" ? 1 : 0) - (b[0] === "その他" ? 1 : 0) || asked(b[1]) - asked(a[1]) || b[1].length - a[1].length);

  topicList.forEach(([topic, cs], ti) => {
    const courseId = `cr_${hashId(topic)}`;
    const ids: string[] = [];
    let order = 0;
    for (const level of LEVEL_ORDER) {
      const at = cs
        .filter((c) => LEVEL_OF[c.type] === level)
        .sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || b.evidence.length - a.evidence.length);
      for (const group of chunk(at, 3)) {
        const l = lesson(courseId, level, group, group.map(stepFromCard), pool, order++);
        lessons.push(l);
        ids.push(l.id);
      }
    }
    courses.push({
      id: courseId,
      title: topic,
      description: `${cs.length}件のナレッジから。${asked(cs) ? `これまでの新人が実際に聞いた質問${asked(cs)}件を含みます。` : ""}`,
      order: ti + 1,
      lessonIds: ids,
      status: "draft",
      topic,
    });
  });

  // Names a manager gave to courses are what the big picture should say.
  for (const c of courses) {
    const p = previousCourses.find((x) => x.id === c.id && x.edited);
    if (p) c.title = p.title;
  }
  const courseTitleOf = (topic: string) => courses.find((c) => c.topic === topic)?.title ?? topic;
  const roleOf = (r?: string) => (r ? `・${r.replace(/[（(][^）)]*[）)]/gu, "").trim()}` : "");

  // ---- The big-picture course.
  const overviewId = "cr_overview";
  const ov: Lesson[] = [];
  const firstLessonOf = (courseId: string) => lessons.find((l) => l.courseId === courseId);

  const mapStep: LessonStep = {
    kind: "map",
    heading: "この課の仕事の地図",
    body: courses
      .map((c) => {
        const lead = lessons.find((l) => l.courseId === c.id);
        const card = pool.find((x) => x.id === lead?.cardIds[0]);
        return `${c.title}：${card ? keySentence(card, 60) : c.description}`;
      })
      .join("\n"),
    lines: courses.map((c) => {
      const lead = lessons.find((l) => l.courseId === c.id);
      const card = pool.find((x) => x.id === lead?.cardIds[0]);
      return `${c.title} — ${card ? keySentence(card, 60) : c.description}`;
    }),
    links: courses.map((c) => ({ lessonId: firstLessonOf(c.id)?.id ?? "", label: c.title })).filter((l) => l.lessonId),
    narration: NARRATION.map,
  };
  const whole: Card[] = [...org.slice(0, 2), ...day.slice(0, 1), ...year.slice(0, 1)];
  const wholeSteps: LessonStep[] = [
    ...org.slice(0, 2).map((c, k) => ({
      ...stepFromCard(c),
      kind: "background" as const,
      narration: k === 0 ? "最初に、いまのこの課の状況です。あなたがここで何を任されるのかが分かります。" : "引き継ぎで漏れやすいことです。この教材は、これを一つずつ拾っていきます。",
    })),
    mapStep,
    ...day.slice(0, 1).map((c) => ({ ...stepFromCard(c), heading: "一日の流れ", narration: "一日の仕事は、だいたいこの順番で流れます。" })),
    ...year.slice(0, 1).map((c) => ({ ...stepFromCard(c), heading: "一年の流れ", narration: "一年の中で忙しくなる時期と、決まった行事です。" })),
  ];
  const map = lesson(overviewId, "overview", whole.length ? whole : pool.slice(0, 1), wholeSteps, pool, 0, "この課の仕事の全体像", "仕事の全体像");
  // The map is for orientation; questions start with the lessons that teach something.
  map.quiz = [];
  ov.push(map);

  const people = answerers(cards, items).slice(0, 6);
  if (people.length || contacts.length) {
    const peopleStep: LessonStep = {
      kind: "people",
      heading: "誰が何を知っているか",
      body: people.map((p) => `${p.author}${roleOf(p.role)}：${[...new Set(p.topics.slice(0, 3).map((t) => courseTitleOf(t.topic)))].join("、")}`).join("\n"),
      lines: people.map((p) => `${p.author}${roleOf(p.role)} — ${[...new Set(p.topics.slice(0, 3).map((t) => courseTitleOf(t.topic)))].join("、")}（回答 ${p.answers}件）`),
      narration: NARRATION.people,
    };
    ov.push(lesson(overviewId, "overview", contacts.length ? contacts : pool.slice(0, 1), [peopleStep, ...contacts.map(stepFromCard)], pool, 1, "誰に聞けばいいか", "誰に聞くか"));
  }
  if (terms.length) {
    chunk(terms, 8).forEach((group, i) => {
      ov.push(lesson(overviewId, "overview", group, group.map(stepFromCard), pool, 2 + i, i ? `まず覚える言葉（${i + 1}）` : "まず覚える言葉", "まず覚える言葉"));
    });
  }
  const dangers = courses
    .map((c) => {
      const det = lessons.find((l) => l.courseId === c.id && l.level === "detail");
      const card = pool.find((x) => x.id === det?.cardIds[0]);
      return card && det ? { card, lesson: det, course: c } : undefined;
    })
    .filter((x): x is { card: Card; lesson: Lesson; course: Course } => !!x);
  if (dangers.length) {
    const step: LessonStep = {
      kind: "pitfall",
      heading: "最初に避けたい事故",
      body: dangers.map((d) => `${d.course.title}：${keySentence(d.card, 64)}`).join("\n"),
      lines: dangers.map((d) => `${d.course.title} — ${keySentence(d.card, 64)}`),
      links: dangers.map((d) => ({ lessonId: d.lesson.id, label: d.course.title })),
      narration: "細かいことは後で学べば大丈夫です。でも、これだけは最初の週から気をつけてください。",
    };
    ov.push(lesson(overviewId, "overview", dangers.map((d) => d.card), [step], pool, 20, "最初に避けたい事故", "避けたい事故"));
  }
  courses.unshift({
    id: overviewId,
    title: "全体像",
    description: "この課の仕事の地図、一日と一年の流れ、誰に聞けばいいか、まず覚える言葉、最初に避けたい事故。",
    order: 0,
    lessonIds: ov.map((l) => l.id),
    status: "draft",
    topic: "",
  });
  lessons.unshift(...ov);

  // ---- Keep what people decided or wrote.
  const prevCourse = new Map(previousCourses.map((c) => [c.id, c]));
  const prevLesson = new Map(previousLessons.map((l) => [l.id, l]));
  // A lesson whose cards changed is still "the same lesson" when it leads with the same card.
  const prevByLead = new Map(previousLessons.filter((l) => l.cardIds[0]).map((l) => [`${l.courseId}:${l.cardIds[0]}`, l]));
  for (const l of lessons) {
    const p = prevLesson.get(l.id) ?? prevByLead.get(`${l.courseId}:${l.cardIds[0]}`);
    if (p) {
      l.status = p.status;
      l.instructions = p.instructions;
      l.attachments = p.attachments;
    }
  }
  const kept = previousLessons.filter((l) => (l.origin === "manual" || l.edited) && !lessons.some((x) => x.id === l.id));
  const replaced = new Map(previousLessons.filter((l) => l.edited).map((l) => [l.id, l]));
  const finalLessons = lessons.map((l) => replaced.get(l.id) ?? l).concat(kept);
  for (const c of courses) {
    const p = prevCourse.get(c.id);
    if (p) {
      c.status = p.status;
      if (p.edited) {
        c.title = p.title;
        c.description = p.description;
        c.order = p.order;
        c.edited = true;
      }
    }
  }
  for (const p of previousCourses) if (!courses.some((c) => c.id === p.id) && kept.some((l) => l.courseId === p.id)) courses.push(p);
  for (const l of kept) {
    const c = courses.find((x) => x.id === l.courseId);
    if (c && !c.lessonIds.includes(l.id)) c.lessonIds.push(l.id);
  }
  // A course that was ordered by hand keeps its lesson order.
  for (const p of previousCourses.filter((x) => x.edited)) {
    const c = courses.find((x) => x.id === p.id);
    if (!c) continue;
    const known = p.lessonIds.filter((id) => c.lessonIds.includes(id));
    c.lessonIds = [...known, ...c.lessonIds.filter((id) => !known.includes(id))];
  }
  courses.sort((a, b) => a.order - b.order);
  return { courses, lessons: finalLessons };
}

export { CARD_TYPE_LABEL };
