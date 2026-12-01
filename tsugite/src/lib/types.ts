// The whole model of Tsugite. Raw material comes in as Sources, is split
// into Items (one message, one ticket, one doc section), Items become
// Cards (one piece of knowledge with its evidence), and Cards are taught
// through Courses of Lessons.

export type SourceKind = "slack" | "tickets" | "reviews" | "doc" | "mail";

export const SOURCE_KIND_LABEL: Record<SourceKind, string> = {
  slack: "チャット",
  tickets: "台帳・チケット",
  reviews: "チェック・差し戻し",
  doc: "文書",
  mail: "メール",
};

export interface Source {
  id: string;
  kind: SourceKind;
  /** File or channel name as the team knows it. */
  name: string;
  importedAt: string;
  itemCount: number;
}

export interface Item {
  id: string;
  sourceId: string;
  kind: SourceKind;
  /** Where it was said: "#juchu-soudan", "Q-0311", "J-250120-005", a file name. */
  place: string;
  author: string;
  /** What the author does (from the Slack profile and the like). */
  authorRole?: string;
  /** ISO date-time. */
  date: string;
  text: string;
  title?: string;
  /** Slack thread / ticket / PR the item belongs to. */
  threadId?: string;
  /** True for the first message of a thread. */
  isRoot?: boolean;
}

export type CardType =
  | "procedure"
  | "criterion"
  | "pitfall"
  | "term"
  | "contact"
  | "background"
  | "case";

export const CARD_TYPE_LABEL: Record<CardType, string> = {
  procedure: "手順",
  criterion: "判断の基準",
  pitfall: "落とし穴",
  term: "用語",
  contact: "誰に聞くか",
  background: "経緯",
  case: "過去の事例",
};

/** Human decisions on a card. Alerts (below) are computed, not decided. */
export type CardStatus = "unverified" | "verified" | "outdated" | "rejected";

export const CARD_STATUS_LABEL: Record<CardStatus, string> = {
  unverified: "未確認",
  verified: "確認済み",
  outdated: "古い",
  rejected: "除外",
};

export type CardAlert = "conflict" | "old";

export interface Evidence {
  itemId: string;
  quote: string;
}

export interface Card {
  id: string;
  type: CardType;
  title: string;
  /** The question a newcomer would ask, when the card came from one. */
  question?: string;
  body: string;
  topic: string;
  keywords: string[];
  evidence: Evidence[];
  firstSeen: string;
  lastSeen: string;
  status: CardStatus;
  alerts: CardAlert[];
  /** Newer card that seems to contradict this one. */
  conflictWith?: string;
  extractedBy: "rule" | "ai" | "manual";
  reviewerNote?: string;
  reviewedAt?: string;
}

export type StepKind = CardType | "map" | "people" | "note";

export interface LessonStep {
  kind: StepKind;
  heading: string;
  body: string;
  /** Ordered lines when the body is a procedure. */
  lines?: string[];
  /** The card the step teaches; none for computed or hand-written steps. */
  cardId?: string;
  /** Lessons this step points to ("詳しくは…"). */
  links?: { lessonId: string; label: string }[];
  /** What Clay says while showing the step. */
  narration?: string;
  /** Shown when the knowledge behind the step is in doubt. */
  caution?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  answer: number;
  explain: string;
  cardId: string;
}

/** Where a lesson sits between the big picture and the details. */
export type LessonLevel = "overview" | "whole" | "judge" | "detail";

export const LESSON_LEVEL_LABEL: Record<LessonLevel, string> = {
  overview: "全体像",
  whole: "流れと手順",
  judge: "判断",
  detail: "落とし穴と事例",
};

export type PublishStatus = "draft" | "published";

/** A manager's instruction pinned to a lesson ("3日目までに", "実作業は伊藤さんと"). */
export interface Instruction {
  id: string;
  text: string;
  author: string;
  at: string;
}

/** Material a manager attaches: a link, or text pasted from a file. */
export interface Attachment {
  id: string;
  name: string;
  kind: "link" | "text";
  content: string;
  at: string;
}

export interface Lesson {
  id: string;
  courseId: string;
  level: LessonLevel;
  status: PublishStatus;
  /** "clay": built from knowledge by Clay. "manual": written in Studio. */
  origin: "clay" | "manual";
  /** Edited in Studio: rebuilding the curriculum keeps it as it is. */
  edited?: boolean;
  instructions: Instruction[];
  attachments: Attachment[];
  title: string;
  /** Big text drawn on the thumbnail. */
  glyph: string;
  /** Type of the leading card: decides the thumbnail tone and label. */
  lead: CardType;
  cardIds: string[];
  steps: LessonStep[];
  quiz: QuizQuestion[];
  minutes: number;
  order: number;
}

export interface Course {
  id: string;
  title: string;
  description: string;
  order: number;
  lessonIds: string[];
  status: PublishStatus;
  /** The topic the course teaches; "" for the big-picture course. */
  topic: string;
  edited?: boolean;
}

export interface Progress {
  lessonId: string;
  completedAt: string;
  correct: number;
  total: number;
}

export interface RunLogEntry {
  at: string;
  message: string;
}

export interface Team {
  company: string;
  name: string;
  newcomer: string;
  /** Who manages the training (writes in Studio). */
  manager: string;
  /** What the newcomer should be able to do, and by when. */
  goal: string;
}

export interface Store {
  team: Team;
  sources: Source[];
  items: Item[];
  cards: Card[];
  courses: Course[];
  lessons: Lesson[];
  progress: Progress[];
  extractor: "rule" | "ai";
  lastRunAt?: string;
  log: RunLogEntry[];
}
