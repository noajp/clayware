"use server";

// Every change the screens make. Studio (the manager) imports material,
// reviews knowledge, writes and distributes lessons; the learner records
// progress and asks Clay.

import path from "node:path";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiAnswer, aiAvailable, aiDraftLesson, describeAiError } from "@/lib/ai";
import { ruleAnswer, search, type Answer } from "@/lib/ask";
import { quizFor } from "@/lib/curriculum";
import { flagFreshness } from "@/lib/knowledge";
import { ingest, rebuildCourses } from "@/lib/pipeline";
import { emptyStore, log, readStore, updateStore, writeStore } from "@/lib/store";
import { glyphOf, hashId, tokenize } from "@/lib/text";
import type { Card, CardType, Lesson, LessonLevel, LessonStep, PublishStatus, Store } from "@/lib/types";
import { CARD_TYPE_LABEL } from "@/lib/types";
import { loadDir } from "@/lib/load-dir";
import { draftFromCards } from "@/lib/draft";

const now = () => new Date().toISOString();

/** Uploaded files arrive as Blob-like objects whose class differs by runtime; check the shape, not the class. */
function isUpload(v: FormDataEntryValue | null): v is File {
  return !!v && typeof v === "object" && typeof (v as Blob).text === "function" && (v as Blob).size > 0;
}
const refresh = () => revalidatePath("/", "layout");

function materialNow(s: Store) {
  return s.items.reduce((m, i) => (i.date > m ? i.date : m), new Date(0).toISOString());
}

// ---------------------------------------------------------------- material

export async function loadSampleTeam(): Promise<void> {
  const store = emptyStore({
    company: "北辰食品株式会社",
    name: "営業部 受注課",
    newcomer: "佐藤 美咲",
    manager: "鈴木 健太",
    goal: "3月の月末締めを一人で回せるようになる（田中さんは4月に異動）",
  });
  await ingest(store, loadDir(path.join(process.cwd(), "samples/hokushin")));
  writeStore(store);
  refresh();
  redirect("/studio");
}

export async function importFiles(formData: FormData): Promise<void> {
  const files = formData.getAll("files").filter(isUpload);
  if (!files.length) return;
  const inputs = await Promise.all(files.map(async (f) => ({ path: f.name, content: await f.text() })));
  const store = readStore();
  await ingest(store, inputs);
  writeStore(store);
  refresh();
}

export async function rebuild(): Promise<void> {
  updateStore((s) => rebuildCourses(s));
  refresh();
}

export async function updateTeam(formData: FormData): Promise<void> {
  updateStore((s) => {
    for (const k of ["company", "name", "newcomer", "manager", "goal"] as const) {
      const v = formData.get(k);
      if (typeof v === "string") s.team[k] = v.trim();
    }
  });
  refresh();
}

// ---------------------------------------------------------------- knowledge

type Review = "verify" | "outdated" | "reject" | "unverify";

function afterKnowledgeChange(s: Store) {
  flagFreshness(s.cards, materialNow(s), s.items);
  rebuildCourses(s);
}

export async function reviewCard(id: string, action: Review, note?: string): Promise<void> {
  updateStore((s) => {
    const c = s.cards.find((x) => x.id === id);
    if (!c) return;
    c.status = action === "verify" ? "verified" : action === "outdated" ? "outdated" : action === "reject" ? "rejected" : "unverified";
    c.reviewedAt = now();
    if (note !== undefined) c.reviewerNote = note || undefined;
    log(s, `「${c.title}」を${{ verify: "確認済み", outdated: "古い", reject: "除外", unverify: "未確認" }[action]}にしました`);
    afterKnowledgeChange(s);
  });
  refresh();
}

/** Settle a contradiction: keep the newer card or the older one. */
export async function settleConflict(olderId: string, keep: "newer" | "older"): Promise<void> {
  updateStore((s) => {
    const older = s.cards.find((x) => x.id === olderId);
    const newer = s.cards.find((x) => x.id === older?.conflictWith);
    if (!older || !newer) return;
    const t = now();
    if (keep === "newer") {
      older.status = "outdated";
      newer.status = "verified";
    } else {
      older.status = "verified";
      newer.reviewerNote = `「${older.title}」のほうが今の正解と判断されました`;
    }
    older.reviewedAt = t;
    newer.reviewedAt = t;
    log(s, `食い違いを解決：「${(keep === "newer" ? newer : older).title}」を今の正解にしました`);
    afterKnowledgeChange(s);
  });
  refresh();
}

/** Settle every old record that one newer record contradicts, in one go. */
export async function settleConflictGroup(newerId: string, keep: "newer" | "older"): Promise<void> {
  updateStore((s) => {
    const newer = s.cards.find((x) => x.id === newerId);
    if (!newer) return;
    const olders = s.cards.filter((c) => c.conflictWith === newerId && c.status === "unverified");
    const t = now();
    for (const o of olders) {
      o.status = keep === "newer" ? "outdated" : "verified";
      o.reviewedAt = t;
    }
    if (keep === "newer") newer.status = "verified";
    newer.reviewedAt = t;
    log(s, `食い違いを解決：「${newer.title}」に対して古い記録${olders.length}件を${keep === "newer" ? "古い" : "今も正しい"}にしました`);
    afterKnowledgeChange(s);
  });
  refresh();
}

export async function moveCourse(courseId: string, dir: -1 | 1): Promise<void> {
  updateStore((s) => {
    s.courses.sort((a, b) => a.order - b.order);
    const i = s.courses.findIndex((c) => c.id === courseId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= s.courses.length) return;
    [s.courses[i], s.courses[j]] = [s.courses[j], s.courses[i]];
    s.courses.forEach((c, k) => {
      c.order = k;
      c.edited = true;
    });
  });
  refresh();
}

export async function editCard(formData: FormData): Promise<void> {
  const id = String(formData.get("id"));
  updateStore((s) => {
    const c = s.cards.find((x) => x.id === id);
    if (!c) return;
    c.title = String(formData.get("title") ?? c.title).trim() || c.title;
    c.body = String(formData.get("body") ?? c.body).trim() || c.body;
    const type = formData.get("type");
    if (typeof type === "string" && type in CARD_TYPE_LABEL) c.type = type as CardType;
    const topic = formData.get("topic");
    if (typeof topic === "string" && topic.trim()) c.topic = topic.trim();
    c.keywords = tokenize(`${c.title}\n${c.body}`);
    c.status = "verified";
    c.reviewedAt = now();
    log(s, `「${c.title}」を直して確認済みにしました`);
    afterKnowledgeChange(s);
  });
  refresh();
}

export async function addKnowledge(formData: FormData): Promise<void> {
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  if (!title || !body) return;
  const type = (String(formData.get("type") ?? "background") as CardType) in CARD_TYPE_LABEL ? (String(formData.get("type")) as CardType) : "background";
  updateStore((s) => {
    const t = now();
    const topic = String(formData.get("topic") ?? "").trim() || "その他";
    const card: Card = {
      id: `kn_${hashId(`manual:${title}:${t}`)}`,
      type,
      title,
      body,
      topic,
      keywords: tokenize(`${title}\n${body}`),
      evidence: [],
      firstSeen: t,
      lastSeen: t,
      status: "verified",
      alerts: [],
      extractedBy: "manual",
      reviewerNote: `${s.team.manager} が追加`,
      reviewedAt: t,
    };
    s.cards.push(card);
    log(s, `${s.team.manager} がナレッジ「${title}」を追加しました`);
    afterKnowledgeChange(s);
  });
  refresh();
}

// ---------------------------------------------------------------- lessons

function lessonOrThrow(s: Store, id: string): Lesson {
  const l = s.lessons.find((x) => x.id === id);
  if (!l) throw new Error("教材が見つかりません");
  return l;
}

export async function setLessonStatus(id: string, status: PublishStatus): Promise<void> {
  updateStore((s) => {
    const l = lessonOrThrow(s, id);
    l.status = status;
    const c = s.courses.find((x) => x.id === l.courseId);
    if (status === "published" && c && c.status !== "published") c.status = "published";
    log(s, `「${l.title}」を${status === "published" ? "配布" : "下書きに戻"}しました`);
  });
  refresh();
}

export async function setCourseStatus(id: string, status: PublishStatus): Promise<void> {
  updateStore((s) => {
    const c = s.courses.find((x) => x.id === id);
    if (!c) return;
    c.status = status;
    for (const l of s.lessons.filter((x) => x.courseId === id)) l.status = status;
    log(s, `コース「${c.title}」の教材をまとめて${status === "published" ? "配布" : "下書きに戻"}しました`);
  });
  refresh();
}

export async function publishAll(): Promise<void> {
  updateStore((s) => {
    for (const c of s.courses) c.status = "published";
    for (const l of s.lessons) l.status = "published";
    log(s, `すべての教材（${s.lessons.length}本）を配布しました`);
  });
  refresh();
}

export async function updateCourse(formData: FormData): Promise<void> {
  const id = String(formData.get("id"));
  updateStore((s) => {
    const c = s.courses.find((x) => x.id === id);
    if (!c) return;
    const title = String(formData.get("title") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim();
    if (title) c.title = title;
    c.description = description;
    c.edited = true;
    log(s, `コースの名前を「${c.title}」にしました`);
  });
  refresh();
}

export async function moveLesson(courseId: string, lessonId: string, dir: -1 | 1): Promise<void> {
  updateStore((s) => {
    const c = s.courses.find((x) => x.id === courseId);
    if (!c) return;
    const i = c.lessonIds.indexOf(lessonId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= c.lessonIds.length) return;
    [c.lessonIds[i], c.lessonIds[j]] = [c.lessonIds[j], c.lessonIds[i]];
    c.edited = true;
  });
  refresh();
}

export async function saveLesson(formData: FormData): Promise<void> {
  const id = String(formData.get("id"));
  updateStore((s) => {
    const l = lessonOrThrow(s, id);
    const title = String(formData.get("title") ?? "").trim();
    const glyph = String(formData.get("glyph") ?? "").trim();
    if (title) l.title = title;
    l.glyph = glyph || glyphOf(l.title);
    const courseId = String(formData.get("courseId") ?? l.courseId);
    if (courseId !== l.courseId && s.courses.some((c) => c.id === courseId)) {
      const from = s.courses.find((c) => c.id === l.courseId);
      const to = s.courses.find((c) => c.id === courseId);
      if (from) from.lessonIds = from.lessonIds.filter((x) => x !== l.id);
      if (to) to.lessonIds.push(l.id);
      l.courseId = courseId;
    }
    const level = String(formData.get("level") ?? l.level) as LessonLevel;
    l.level = level;
    // Steps arrive as parallel lists; an empty heading and body removes the step.
    const headings = formData.getAll("step_heading").map(String);
    const bodies = formData.getAll("step_body").map(String);
    const narrations = formData.getAll("step_narration").map(String);
    if (headings.length) {
      const steps: LessonStep[] = [];
      headings.forEach((h, i) => {
        const prev = l.steps[i];
        const body = bodies[i] ?? "";
        if (!h.trim() && !body.trim()) return;
        steps.push({ ...(prev ?? { kind: "note" as const }), heading: h.trim(), body: body.trim(), narration: narrations[i]?.trim() || prev?.narration, lines: prev?.body === body ? prev.lines : undefined });
      });
      l.steps = steps;
    }
    l.minutes = Math.max(1, Math.ceil(l.steps.reduce((n, x) => n + x.body.length + x.heading.length, 0) / 400));
    l.edited = true;
    log(s, `「${l.title}」を編集しました`);
  });
  refresh();
}

export async function addStep(lessonId: string, cardId?: string): Promise<void> {
  updateStore((s) => {
    const l = lessonOrThrow(s, lessonId);
    const card = cardId ? s.cards.find((c) => c.id === cardId) : undefined;
    l.steps.push(
      card
        ? { kind: card.type, heading: card.title, body: card.body, cardId: card.id, narration: `${s.team.manager}さんが選んだ、${CARD_TYPE_LABEL[card.type]}のナレッジです。` }
        : { kind: "note", heading: "補足", body: "", narration: "管理者からの補足です。" },
    );
    if (card && !l.cardIds.includes(card.id)) {
      l.cardIds.push(card.id);
      l.quiz = quizFor(s.cards.filter((c) => l.cardIds.includes(c.id)), s.cards.filter((c) => c.status !== "rejected"), l.id);
    }
    l.edited = true;
  });
  refresh();
}

export async function addInstruction(lessonId: string, formData: FormData): Promise<void> {
  const text = String(formData.get("text") ?? "").trim();
  if (!text) return;
  updateStore((s) => {
    const l = lessonOrThrow(s, lessonId);
    l.instructions.push({ id: `in_${hashId(text + now())}`, text, author: s.team.manager, at: now() });
    log(s, `「${l.title}」に指示を追加しました`);
  });
  refresh();
}

export async function removeInstruction(lessonId: string, instructionId: string): Promise<void> {
  updateStore((s) => {
    const l = lessonOrThrow(s, lessonId);
    l.instructions = l.instructions.filter((x) => x.id !== instructionId);
  });
  refresh();
}

export async function addAttachment(lessonId: string, formData: FormData): Promise<void> {
  const link = String(formData.get("link") ?? "").trim();
  const file = formData.get("file");
  const name = String(formData.get("name") ?? "").trim();
  await (async () => {
    let att: { name: string; kind: "link" | "text"; content: string } | undefined;
    if (isUpload(file)) att = { name: name || file.name, kind: "text", content: (await file.text()).slice(0, 20000) };
    else if (link) att = { name: name || link, kind: "link", content: link };
    if (!att) return;
    const a = att;
    updateStore((s) => {
      const l = lessonOrThrow(s, lessonId);
      l.attachments.push({ id: `at_${hashId(a.name + now())}`, ...a, at: now() });
      log(s, `「${l.title}」に資料「${a.name}」を添付しました`);
    });
  })();
  refresh();
}

export async function removeAttachment(lessonId: string, attachmentId: string): Promise<void> {
  updateStore((s) => {
    const l = lessonOrThrow(s, lessonId);
    l.attachments = l.attachments.filter((x) => x.id !== attachmentId);
  });
  refresh();
}

/** 作成: write a lesson from scratch, or ask Clay to draft one from knowledge. */
export async function createLesson(formData: FormData): Promise<void> {
  const mode = String(formData.get("mode") ?? "blank");
  const title = String(formData.get("title") ?? "").trim();
  const instruction = String(formData.get("instruction") ?? "").trim();
  const cardIds = formData.getAll("cardIds").map(String);
  let courseId = String(formData.get("courseId") ?? "");
  const newCourse = String(formData.get("newCourse") ?? "").trim();
  const store = readStore();
  const cards = store.cards.filter((c) => cardIds.includes(c.id));
  let draft = draftFromCards(cards, title);
  let note = "";
  if (mode === "clay" && cards.length && aiAvailable()) {
    try {
      draft = await aiDraftLesson(cards, instruction);
    } catch (e) {
      note = `AI の下書きに失敗したため、ナレッジをそのまま並べました：${describeAiError(e)}`;
    }
  }
  const t = now();
  const id = `ls_${hashId(`manual:${title || draft.title}:${t}`)}`;
  updateStore((s) => {
    if (newCourse) {
      courseId = `cr_${hashId(`manual:${newCourse}:${t}`)}`;
      s.courses.push({ id: courseId, title: newCourse, description: "", order: s.courses.length, lessonIds: [], status: "draft", topic: newCourse, edited: true });
    }
    const course = s.courses.find((c) => c.id === courseId) ?? s.courses[0];
    const steps: LessonStep[] =
      mode === "blank"
        ? [{ kind: "note", heading: title || "新しい教材", body: String(formData.get("body") ?? "").trim(), narration: "管理者からの補足です。" }]
        : draft.steps;
    const l: Lesson = {
      id,
      courseId: course.id,
      level: "whole",
      status: "draft",
      origin: mode === "blank" ? "manual" : "clay",
      edited: true,
      instructions: instruction ? [{ id: `in_${hashId(instruction + t)}`, text: instruction, author: s.team.manager, at: t }] : [],
      attachments: [],
      title: title || draft.title,
      glyph: draft.glyph || glyphOf(title || draft.title),
      lead: cards[0]?.type ?? "background",
      cardIds,
      steps,
      quiz: mode === "blank" ? [] : draft.quiz,
      minutes: Math.max(1, Math.ceil(steps.reduce((n, x) => n + x.body.length + x.heading.length, 0) / 400)),
      order: course.lessonIds.length,
    };
    s.lessons.push(l);
    course.lessonIds.push(l.id);
    log(s, mode === "blank" ? `${s.team.manager} が教材「${l.title}」を書きました` : `Clay が教材「${l.title}」の下書きを作りました${note ? `（${note}）` : ""}`);
  });
  refresh();
  redirect(`/studio/lesson/${id}`);
}

export async function deleteLesson(id: string): Promise<void> {
  updateStore((s) => {
    const l = s.lessons.find((x) => x.id === id);
    if (!l) return;
    s.lessons = s.lessons.filter((x) => x.id !== id);
    for (const c of s.courses) c.lessonIds = c.lessonIds.filter((x) => x !== id);
    log(s, `教材「${l.title}」を削除しました`);
  });
  refresh();
  redirect("/studio");
}

// ---------------------------------------------------------------- learner

export async function recordProgress(lessonId: string, correct: number, total: number): Promise<void> {
  updateStore((s) => {
    s.progress = s.progress.filter((p) => p.lessonId !== lessonId);
    s.progress.push({ lessonId, completedAt: now(), correct, total });
  });
  refresh();
}

/** Clay answers from published knowledge only (what the newcomer may see). */
export async function askClay(question: string, lessonId?: string): Promise<Answer & { titles: Record<string, string> }> {
  const s = readStore();
  const published = new Set(s.lessons.filter((l) => l.status === "published").flatMap((l) => l.cardIds));
  const visible = s.cards.filter((c) => published.has(c.id) && c.status !== "rejected" && c.status !== "outdated");
  const lesson = lessonId ? s.lessons.find((l) => l.id === lessonId) : undefined;
  // The lesson's own knowledge first, then whatever else matches.
  const near = search(visible, question, { limit: 12 }).map((h) => h.card);
  const context = [...visible.filter((c) => lesson?.cardIds.includes(c.id)), ...near].filter((c, i, a) => a.indexOf(c) === i).slice(0, 16);
  let ans: Answer;
  if (aiAvailable()) {
    try {
      ans = { ...(await aiAnswer(question, context.length ? context : visible.slice(0, 20))), by: "ai" };
    } catch {
      ans = ruleAnswer(question, visible);
    }
  } else ans = ruleAnswer(question, visible);
  const titles = Object.fromEntries(s.cards.filter((c) => ans.cardIds.includes(c.id)).map((c) => [c.id, c.title]));
  return { ...ans, titles };
}
