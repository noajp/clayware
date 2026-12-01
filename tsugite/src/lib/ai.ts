// Clay, through Claude. Three jobs, each a single structured call:
//   - read raw material and pull out knowledge (extract);
//   - turn chosen knowledge into a lesson Clay can teach (draftLesson);
//   - answer a newcomer's question from the team's knowledge only (answer).
// Every job has a rule-based twin elsewhere, so Tsugite works without a key.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import { hashId, tokenize } from "./text";
import { CARD_TYPE_LABEL, type Card, type CardType, type Item, type LessonStep, type QuizQuestion } from "./types";

export const MODEL = process.env.TSUGITE_MODEL ?? "claude-opus-5-5";

/** AI runs when a key is configured (or TSUGITE_AI=1 with another credential). */
export function aiAvailable(): boolean {
  return !!process.env.ANTHROPIC_API_KEY || process.env.TSUGITE_AI === "1";
}

let client: Anthropic | undefined;
const getClient = () => (client ??= new Anthropic());

const CARD_TYPES = Object.keys(CARD_TYPE_LABEL) as [CardType, ...CardType[]];

const CLAY = `あなたは Clay。チームの業務アシスタントで、新しく配属された人に仕事を教える先生役です。
チームは忙しく、ベテランには教える時間がありません。あなたはチームのチャット・台帳・文書に残った過去のやり取りだけを根拠に話します。
根拠にないことは言いません。推測で補いません。業種は問いません。`;

async function parse<T extends z.ZodType>(schema: T, system: string, user: string, effort: "low" | "medium" | "high" = "medium"): Promise<z.infer<T>> {
  const res = await getClient().beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("Clay がこの内容の処理を断りました。");
  if (res.stop_reason === "max_tokens") throw new Error("出力が長すぎて途中で切れました。素材を分けて取り込んでください。");
  if (!res.parsed_output) throw new Error("Clay の出力を読み取れませんでした。");
  return res.parsed_output;
}

/** Explain an SDK error in the words a manager can act on. */
export function describeAiError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "API キーが正しくありません。";
  if (e instanceof Anthropic.RateLimitError) return "AI の利用が混み合っています。少し待ってからもう一度試してください。";
  if (e instanceof Anthropic.APIConnectionError) return "AI に接続できませんでした。";
  if (e instanceof Anthropic.APIError) return `AI がエラーを返しました（${e.status}）。`;
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------- extract

const ExtractSchema = z.object({
  cards: z.array(
    z.object({
      type: z.enum(CARD_TYPES),
      title: z.string().describe("新人が実際に聞きそうな問いか、短い見出し。56字以内"),
      question: z.string().nullable().describe("元が質問なら、その質問の文。なければ null"),
      body: z.string().describe("答え・やり方・理由。根拠の言葉をなるべくそのまま使う"),
      topic: z.string().describe("業務のまとまりの名前（例：月末締め、取引先ごとの決まり）。既存の名前があればそれを使う"),
      evidenceIds: z.array(z.string()).describe("根拠にした素材の id"),
    }),
  ),
});

function itemLine(i: Item): string {
  const when = i.date.slice(0, 10);
  const who = i.authorRole ? `${i.author}（${i.authorRole}）` : i.author;
  const head = i.title ? `【${i.title}】` : "";
  return `[${i.id}] ${i.place} / ${who} / ${when}\n${head}${i.text}`;
}

export async function aiExtract(items: Item[], topics: string[]): Promise<Card[]> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const groups: Item[][] = [];
  let cur: Item[] = [];
  let size = 0;
  for (const it of [...items].sort((a, b) => (a.threadId ?? a.id).localeCompare(b.threadId ?? b.id) || a.date.localeCompare(b.date))) {
    const len = it.text.length + 80;
    if (size + len > 24000 && cur.length) {
      groups.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(it);
    size += len;
  }
  if (cur.length) groups.push(cur);

  const out: Card[] = [];
  const known = new Set(topics);
  for (const g of groups) {
    const res = await parse(
      ExtractSchema,
      CLAY,
      `次はチームに残っている素材です。新人に教えるべき知識を取り出してください。
- 一つのカードには一つのことだけ。質問と答え、決まりとその理由、やり方の順番、過去の事故とその防ぎ方、言葉の意味、誰に聞けばいいか
- 挨拶・お礼・雑談・中身のない返事（誤字の指摘、OK など）は取り出さない
- 種類は ${CARD_TYPES.map((t) => `${t}=${CARD_TYPE_LABEL[t]}`).join("、")}
- トピックの既存の名前：${[...known].join("、") || "（まだない）"}

${g.map(itemLine).join("\n\n")}`,
    );
    for (const c of res.cards) {
      const ev = c.evidenceIds.map((id) => byId.get(id)).filter((i): i is Item => !!i);
      if (!ev.length) continue;
      const dates = ev.map((i) => i.date).sort();
      known.add(c.topic);
      out.push({
        id: `kn_${hashId(ev.map((i) => i.id).join("|") + c.title)}`,
        type: c.type,
        title: c.title,
        question: c.question ?? undefined,
        body: c.body,
        topic: c.topic,
        keywords: tokenize(`${c.title}\n${c.body}`),
        evidence: ev.map((i) => ({ itemId: i.id, quote: (i.title ? `${i.title}：` : "") + i.text.replace(/\s+/g, " ").slice(0, 140) })),
        firstSeen: dates[0],
        lastSeen: dates[dates.length - 1],
        status: "unverified",
        alerts: [],
        extractedBy: "ai",
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- draft a lesson

const DraftSchema = z.object({
  title: z.string(),
  glyph: z.string().describe("サムネイルに大きく出す 2〜12 字"),
  steps: z.array(
    z.object({
      kind: z.enum([...CARD_TYPES, "note"] as [string, ...string[]]),
      heading: z.string(),
      body: z.string(),
      narration: z.string().describe("Clay が新人に語りかける一言。やさしく、短く"),
      cardId: z.string().nullable(),
    }),
  ),
  quiz: z.array(
    z.object({
      question: z.string(),
      options: z.array(z.string()).describe("3つ"),
      answer: z.number().describe("正解の options の位置（0 から）"),
      explain: z.string(),
      cardId: z.string(),
    }),
  ),
});

export interface Draft {
  title: string;
  glyph: string;
  steps: LessonStep[];
  quiz: QuizQuestion[];
}

export async function aiDraftLesson(cards: Card[], instruction: string): Promise<Draft> {
  const res = await parse(
    DraftSchema,
    CLAY,
    `次のナレッジから、新人向けの教材を一本作ってください。
- 全体 → 流れ・手順 → 判断 → 落とし穴 の順に並べる
- 本文はナレッジの言葉を使い、足さない
- 確認問題は 1〜3 問。誤りの選択肢も、ほかのナレッジにある本当の文から作る
${instruction ? `- 管理者からの指示：${instruction}` : ""}

${cards.map((c) => `[${c.id}] ${CARD_TYPE_LABEL[c.type]}｜${c.title}\n${c.body}`).join("\n\n")}`,
    "high",
  );
  const ids = new Set(cards.map((c) => c.id));
  return {
    title: res.title,
    glyph: res.glyph,
    steps: res.steps.map((s) => ({
      kind: s.kind as LessonStep["kind"],
      heading: s.heading,
      body: s.body,
      narration: s.narration,
      cardId: s.cardId && ids.has(s.cardId) ? s.cardId : undefined,
    })),
    quiz: res.quiz
      .filter((q) => q.options.length >= 2 && q.answer >= 0 && q.answer < q.options.length)
      .map((q) => ({ ...q, id: `q_${hashId(q.question)}`, cardId: ids.has(q.cardId) ? q.cardId : cards[0].id })),
  };
}

// ---------------------------------------------------------------- answer

const AnswerSchema = z.object({
  answer: z.string().describe("新人への答え。根拠にない場合は、分からないこと、誰に聞けばいいかを書く"),
  cardIds: z.array(z.string()).describe("根拠にしたナレッジの id"),
  found: z.boolean().describe("ナレッジに答えがあったか"),
});

export async function aiAnswer(question: string, cards: Card[]): Promise<{ answer: string; cardIds: string[]; found: boolean }> {
  const res = await parse(
    AnswerSchema,
    CLAY,
    `新人からの質問に、次のナレッジだけを根拠に答えてください。2〜4 文で。
ナレッジにないときは、無理に答えず「記録にはない」と伝え、誰に聞けばよいかがナレッジにあればそれを伝えてください。

質問：${question}

${cards.map((c) => `[${c.id}] ${CARD_TYPE_LABEL[c.type]}｜${c.title}\n${c.body}`).join("\n\n")}`,
    "low",
  );
  const ids = new Set(cards.map((c) => c.id));
  return { ...res, cardIds: res.cardIds.filter((id) => ids.has(id)) };
}
