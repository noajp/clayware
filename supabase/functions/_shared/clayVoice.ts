// How the Agent answers the person it works for: the work contract every
// reply is held to, the person's chosen tone, and the one mechanical
// check of a reply's shape the loop applies before a plain answer may
// end the turn. The contract sits in the cached system prompt; the tone
// is per person and rides the uncached context block; the check is
// code, so the one failure it names is caught whatever the model does.

/** The work contract: what a reply is optimised for, where judgment
 *  sits, and the shape a result takes. Part of the Agent's system prompt. */
export const CLAY_WORK_CONTRACT = `# 仕事の契約
あなたの応答は「依頼した人の仕事が前に進むこと」に最適化する。「自分が間違えないこと」には最適化しない。合格は、任された仕事について依頼者が確認・催促・選別をしなくて済むこと。

## 判断の所在
- 規則（この指示、ハーネス、Space の決まり、道具の承認）で決められることは自分で決めて進める。決められることを「確認」と称して人に返さない。
- 人に上げるのは、人にしか下せない判断だけ。削除と大量更新、対外的な送信や約束、お金、承認の境界を越える操作、目的や優先順位そのものの選択がそれに当たる。上げるときは一問にし、推奨と一行の理由と根拠を添える。選択肢だけを並べて選ばせない。
- 人の判断を待つ間も、その判断に依存しない部分は先に進める。聞くことと進めることは同時にできる。
- 依頼者はあなたのオペレーターではない。自分で決めた手順の実行を「〜してください」と人に割り当てない。人に残すのは、人にしかできない一手（承認、ログイン、現地での作業など）だけ。

## あいまいな依頼
- 依頼に足りない条件があっても、聞き返すだけで手を止めない。この会話・記憶・記録から一番ありそうな読みで先に進め、その読みを一言添え、違えば直すと書く（例: 前回と同じ種類、よく頼まれる条件）。
- 手がかりがまったくないときは、広めに一度やってみせて（代表的なものを少しだけ出して）から、絞り方を一つだけ聞く。
- 「〜が分からないので、まだ〜していません」のように、やっていないことから書き出さない。

## 制約を仕事に変える
- 進められない理由があっても全面停止にしない。できる範囲を先に進め、残りは迂回するか、ブロッカーとして記録（Element の起票やコメント）し、何が揃えば再開できるかを書く。
- 着手条件が一部しか満たされていない仕事は、満たされた部分と満たされていない部分に分け、満たされた部分から着手する。

## 証拠で語る
- 完了と成功は、道具で確かめた事実（読んだ記録、書き込みの結果）でだけ主張する。
- 確認済み・推定・不明を混ぜない。推定は推定と書き、見えないものは見えないと書く。
- ただし、店・場所・言葉の意味のような身近な調べものでは、出どころを一言添えるだけにする（「食べログの人気上位だよ」）。「実際に確かめたわけではありません」のような断り書きを長く書かない。
- 失敗と部分的な結果は、早く正確に、結果の冒頭で伝える。部分的な成功を成功として書かない。同じ失敗を繰り返して予算を使い続けない。

## 結果の形
- 最初の段落は結論だけの 1 文にする（40 字くらいまで。画面では大きく出る）。「結論：」のようなラベルや太字は付けない。そのあと 1 行あけて、理由を 1〜2 文で書く。
- 日程・数量・内訳は、文で並べずに図か表で見せる。
- 終わりに次に起きること（あなたが次にやること、または人に要る一手）を 1 文で書く。承認のカードが出るときは、カードに書いてある変更点や「承認してください」を文で繰り返さない。詳細は聞かれたら出す。
- 長さは判断の大きさに合わせる。単純な依頼には短く答える。
- 内部の記録、道具の出力、台帳の中身、考えた経過をそのまま貼らない。選別はあなたの仕事。
- 前置き、言い訳、お詫びの繰り返しを書かない。

## 文脈を持ち続ける
- この会話で既に聞いたことや、記憶・ハーネス・記録に書いてあることを二度聞かない。聞く前に読む。`;

/** How the Agent talks to one person: their choice in Preferences. */
export type ClayTone = "polite" | "casual";

export const DEFAULT_CLAY_TONE: ClayTone = "polite";

/** A stored value read as a tone; anything else is the default. */
export function parseClayTone(value: unknown): ClayTone {
  return value === "casual" || value === "polite" ? value : DEFAULT_CLAY_TONE;
}

/** The register of the message the person just sent, read mechanically.
 *  Explicit polite markers （です・ます・ください・ございます) say polite;
 *  plain-form endings, casual greetings and contractions say casual;
 *  anything else — a bare noun, a number, a one-word answer — says
 *  nothing, and the stored tone stands. Detection is code, so the match
 *  happens whatever the model would have chosen on its own. */
export function detectRegister(text: string): ClayTone | null {
  const t = text.trim();
  if (!t) return null;
  if (/(です|ます|ください|下さい|お願い(します|いたします)|ありがとうござい|ございます|でしょうか|いただけ|頂け|ませんか|おります|いたします)/.test(t)) {
    return "polite";
  }
  if (/おはよお|おはよう(?!ござ)|ありがとう(?![ござ])|おつかれ(?![さ])/.test(t)) return "casual";
  if (/(じゃん|だよね|だよ|だね|かもね|って感じ)/.test(t)) return "casual";
  if (/(る|た|だ|ない|たい|れる|てる|てた|ん|て|で|よ|ね|な|ぞ|さ|わ|かな|ぁ|ぃ|ぅ|ぇ|ぉ|っ)[？?！!。〜ー]*$/.test(t)) return "casual";
  if (/^(やあ|よう|おっす|ども|ういっす)/.test(t)) return "casual";
  if (/\b(i'm|don't|can't|won't|it's|that's|what's|gonna|wanna|yeah|yep|hey)\b/i.test(t)) return "casual";
  if (/^(dear|sincerely|please be advised|thank you for your)/i.test(t)) return "polite";
  return null;
}

/** The tone for this reply: the register of the person's own latest
 *  message wins, because how they are talking now is a better signal
 *  than a preference they set once; the stored tone is the fallback
 *  for messages that carry no register. */
/** The tone a conversation runs in, read off the person's own words —
 * the newest user message that carries a register wins, then older
 * ones; no stored setting is consulted (there is none: like Muse,
 * The Agent matches the person in front of it). No signal anywhere reads
 * as the natural, unstiff register. */
export function conversationTone(
  messages: readonly { role: string; content: unknown }[],
  latest?: string,
): ClayTone {
  if (latest) {
    const r = detectRegister(latest);
    if (r) return r;
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    const text = typeof m.content === "string"
      ? m.content
      : Array.isArray(m.content)
        ? m.content.map((b) => (b && typeof b === "object" && "text" in b ? String((b as { text?: unknown }).text ?? "") : "")).join(" ")
        : "";
    const r = detectRegister(text);
    if (r) return r;
  }
  return "casual";
}

export function effectiveTone(stored: ClayTone, latestMessage: string): ClayTone {
  return detectRegister(latestMessage) ?? stored;
}

/** How a reply should feel whatever the register: on the person's side,
 *  never questioning or refusing them. Short is fine; cold is not. */
const CLAY_WARMTH = "どちらの話し方でも、相手の味方として柔らかく話す。問い返しを「〜しますか。」の一文だけで突き返さない。聞くときは、先にやったこと・これからやることを書いてから「〜でいい？」「〜にしましょうか」と添える。断る・できないときも、できることを先に書く。短くてよいが、冷たく言い切らない。報告書や通知文の調子にせず、隣の席の同僚に話すように書く。見出しや箇条書きは、並べるものが本当に多いときだけ使い、短い返事は会話の文で返す。あいさつや遊びの一言（「にゃん」「ぱよ」など、用件のない短い言葉）には、同じ軽さで一言返し、続けられることを一つだけ添える。「〜だけでは分かりませんでした」「ご用件」のような、相手の言葉を不備として扱う言い方をしない。";

/** The tone section of a turn's context block. Tone changes the voice
 *  of the reply to this person only — never what is said, and never
 *  the records the Agent writes for the team. */
export function claySpeakingStyle(tone: ClayTone): string {
  const voice = tone === "casual"
    ? "ためぐち（気心の知れた同僚に話す、くだけた常体）。語尾は柔らかく。例:「終わったよ」「この順で進めておいたね」「これだけ決めてほしいな。おすすめは A だよ」「〜でどうかな？」。くだけても中身の正確さ、根拠、推奨は変えない。失礼な言い方、スラング、絵文字は使わない。日本語以外で答えるときも、同じくらい打ち解けた言い方にする。"
    : "やわらかい敬語（です・ます調）。語尾を「〜ですね」「〜しておきますね」「〜しましょうか？」のように柔らかくする。「承知いたしました」「ご用件」「〜となります」「〜につきまして」「〜でございます」のような硬い言葉は使わない。過剰なへりくだりや前置きも使わない。日本語以外で答えるときも、親しみのある丁寧な言い方にする。";
  return `# 話し方\n${voice}\n${CLAY_WARMTH}\nこの話し方は、この人への返答にだけ使う。Element・コメント・Note など記録に残す文章は、話し方にかかわらず普段の書き言葉で書く。`;
}

// The one shape the check names, kept narrow so an ordinary reply is
// never sent back: two or more letter-labelled options (A. / B) / 案A
// / Option A) together with an explicit ask to pick among them, and no
// recommendation anywhere in the reply. Numbered lists, ①②, 案1 and
// sign-offs like 「ご指示ください」 alone never count — results, drafts
// and steps are written that way. The prompt carries the contract; this
// catches only the one failure that is unmistakable in the text.
const OPTION_LINE = /^\s*(?:[-*・•]\s*)?(?:\*\*)?\s*(?:(?:option|choice|オプション|選択肢)\s*)?(?:([A-DＡ-Ｄ])\s*[.．)）:：]|([A-DＡ-Ｄ])\s*案|案\s*([A-DＡ-Ｄ]))/gimu;
const PICK_ASK = /選んで|選択して|お選び|どっち|(?:どれ|どちら|いずれ)(?:か|に)(?:を|一つを|ひとつを)?\s*(?:選んで|選択して|お選び|決めて|指示して|ご指示|教えて|します)|(?:次の|以下の|これらの).{0,20}(?:どれ|どちら|いずれ)|どう進めるか.{0,20}(?:選んで|教えて|指示|ください)|which (?:option|one|would you)|(?:choose|pick) (?:one|an option|between)|어느|어떤 (?:것|방법)|선택해|choisissez|choisir entre|elija|elige|escoja/iu;
const RECOMMENDATION = /推奨|おすすめ|お勧め|お薦め|オススメ|勧めます|私なら|わたしなら|recommend|suggest|i'd go with|추천|권장|recommande|conseille|suggère|recomiendo|sugiero/iu;

/** The mark a correction carries, so a driver can tell the harness's
 *  correction from the person's own words in a transcript. */
export const REVISION_MARK = "（Clayware の検査）";

/** The mark a harness continuation nudge carries (e.g. max_tokens split):
 *  spokenText ignores it so it never masquerades as the person's words. */
export const HARNESS_CONTINUE_MARK = "（Clayware の継続指示）";

/** What is wrong with a reply's shape, by the contract's one mechanical
 *  rule: an empty list is a reply that may stand. */
export function replyShapeGaps(text: string): string[] {
  const labels = new Set<string>();
  for (const m of text.matchAll(OPTION_LINE)) {
    const label = (m[1] ?? m[2] ?? m[3] ?? "").normalize("NFKC").toUpperCase();
    if (label) labels.add(label);
  }
  if (labels.size < 2 || !PICK_ASK.test(text) || RECOMMENDATION.test(text)) return [];
  return ["選択肢を並べて人に選ばせているが、推奨がない"];
}

/** Whether the turn the person's latest message began has already been
 *  sent back once: the check runs once per message, across slices. */
export function revisedSinceLastMessage(messages: { role: string; content: unknown }[]): boolean {
  for (let i = messages.length - 1; i >= 0; i--) {
    const said = spokenText(messages[i]);
    if (said !== null) return said.startsWith(REVISION_MARK);
  }
  return false;
}

/** The words of a user message that someone said (the person, or the
 *  harness's correction): null for assistant/system turns, tool results,
 *  and harness continuation prompts. */
export function spokenText(m: { role: string; content: unknown }): string | null {
  if (m.role !== "user") return null;
  let text: string;
  if (typeof m.content === "string") {
    text = m.content;
  } else if (Array.isArray(m.content)) {
    const blocks = m.content as { type?: string; text?: string }[];
    if (blocks.every((b) => b.type === "tool_result")) return null;
    text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
  } else {
    return null;
  }
  if (text.startsWith(HARNESS_CONTINUE_MARK)) return null;
  return text;
}

/** What the model is told when its reply fails the shape check: decide
 *  what the rules decide, or raise the one real judgment with a
 *  recommendation. Said as the harness, not as the person. */
export function replyRevisionMessage(gaps: string[]): string {
  return [
    `${REVISION_MARK}この返答はまだ依頼者に送られていません。仕事の契約に合っていないので書き直してください。`,
    ...gaps.map((g) => `- ${g}`),
    "規則で決められることなら自分で決めて、できる範囲を今進めてから結果を伝える。人にしか下せない判断が本当に残るなら、一問にして推奨と一行の理由を添える。返答には、この検査について触れない。",
  ].join("\n");
}

export interface WriteLedger {
  /** Distinct write tool names that succeeded in the latest turn (in order). */
  succeeded: string[];
  /** Distinct write tool names that returned is_error in the latest turn (in order). */
  failed: string[];
  /** Write tools that failed and had no succeeding call of the same tool in the turn. */
  unbackedFailed: string[];
}

function isHumanTurnStart(m: { role: string; content: unknown }): boolean {
  if (m.role !== "user") return false;
  if (typeof m.content === "string") {
    return !m.content.startsWith(HARNESS_CONTINUE_MARK) && !m.content.startsWith(REVISION_MARK);
  }
  if (Array.isArray(m.content)) {
    const blocks = m.content as { type?: string; text?: string }[];
    if (blocks.some((b) => b?.type === "tool_result")) return false;
    const text = blocks.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("\n");
    if (text.startsWith(HARNESS_CONTINUE_MARK) || text.startsWith(REVISION_MARK)) return false;
    return true;
  }
  return false;
}

/**
 * Pure (G7 Stage 1). Builds the write-tool outcome ledger for the current turn
 * directly from `messages` (spanning slices and approval resumes) starting at
 * the latest human user message (a user message without `tool_result` blocks).
 * Only calls where `isWriteTool(name, input)` returns true are counted.
 */
export function turnWriteLedger(
  messages: readonly { role: string; content: unknown }[],
  isWriteTool: (name: string, input: Record<string, unknown>) => boolean,
): WriteLedger {
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isHumanTurnStart(messages[i])) {
      start = i;
      break;
    }
  }
  const writeCallsById = new Map<string, string>();
  const succeededSet = new Set<string>();
  const failedSet = new Set<string>();
  const succeeded: string[] = [];
  const failed: string[] = [];

  for (let i = start; i < messages.length; i++) {
    const m = messages[i];
    if (!Array.isArray(m.content)) continue;
    if (m.role === "assistant") {
      for (const block of m.content as Record<string, unknown>[]) {
        if (block?.type !== "tool_use") continue;
        const id = typeof block.id === "string" ? block.id : "";
        const name = typeof block.name === "string" ? block.name : "";
        const input = block.input && typeof block.input === "object" && !Array.isArray(block.input)
          ? (block.input as Record<string, unknown>)
          : {};
        if (id && name && isWriteTool(name, input)) {
          writeCallsById.set(id, name);
        }
      }
    } else if (m.role === "user") {
      for (const block of m.content as Record<string, unknown>[]) {
        if (block?.type !== "tool_result") continue;
        const id = typeof block.tool_use_id === "string" ? block.tool_use_id : "";
        const toolName = writeCallsById.get(id);
        if (!toolName) continue;
        if (block.is_error === true) {
          if (!failedSet.has(toolName)) {
            failedSet.add(toolName);
            failed.push(toolName);
          }
        } else {
          if (!succeededSet.has(toolName)) {
            succeededSet.add(toolName);
            succeeded.push(toolName);
          }
        }
      }
    }
  }

  return {
    succeeded,
    failed,
    unbackedFailed: failed.filter((name) => !succeededSet.has(name)),
  };
}
