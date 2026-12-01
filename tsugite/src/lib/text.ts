// Small text tools for Japanese work chat. No dictionary: tokens are runs of
// one script (kanji, katakana, latin), which is enough to tell what a
// message is about and to group messages by the words a team repeats.

/** Stable short id from any string (FNV-1a, base36). */
export function hashId(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const STOP = new Set([
  "確認", "対応", "必要", "場合", "今日", "明日", "時間", "作業", "自分", "方法", "問題", "以下", "以上",
  "可能", "予定", "今回", "前回", "状態", "内容", "部分", "一度", "大丈夫", "本当", "了解", "承知", "失礼",
  "質問", "相談", "共有", "連絡", "対象", "結果", "実行", "手順", "注意", "必ず", "絶対", "理由", "意味",
  "担当", "皆様", "皆さん", "今年", "来年", "毎月", "補足", "原因", "再発防止", "防止", "詳細", "件名",
  "完了", "処理", "使用", "利用", "設定", "変更", "追加", "削除", "一致", "判断", "基本", "通常", "参照",
  "全部", "全面", "最後", "最初", "目安", "以降", "以前", "当日", "翌日", "前日", "正直", "教材", "資料",
  "nit", "the", "and", "for", "LGTM", "OK", "NG",
  // Words every office says; they never name a topic.
  "データ", "ファイル", "システム", "テーブル", "ロジック", "テンプレート", "ボタン", "フォルダ", "エラー",
  "Slack", "Backlog", "GitHub", "PR", "Excel", "チケット", "スレッド", "マスタ", "ダイアログ", "メール", "コード", "過去", "管理", "件数", "番号", "業務",
]);

const RE_TOKEN = /[A-Za-z][A-Za-z0-9_.]*[A-Za-z0-9]|[\p{Script=Katakana}ー]{2,}|[\p{Script=Han}々]{2,}/gu;

/** Content tokens of a text, in order of first appearance, unique. */
export function tokenize(text: string, fragments = true): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (t: string) => {
    if (t.length < 2 || STOP.has(t) || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const m of text.normalize("NFKC").matchAll(RE_TOKEN)) {
    const t = m[0];
    push(t);
    if (!fragments) continue;
    // Long kanji compounds ("月次締") also count by their two-character ends,
    // so "月次" in one message meets "月次締" in another.
    if (/^[\p{Script=Han}々]{3}$/u.test(t)) push(t.slice(0, 2));
    if (/^[\p{Script=Han}々]{4,}$/u.test(t)) {
      push(t.slice(0, 2));
      push(t.slice(-2));
    }
  }
  return out;
}

/** Character-bigram Dice similarity, 0..1. */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const clean = s.normalize("NFKC").replace(/[\s、。？?！!「」（）()・:：]/g, "");
    const m = new Map<string, number>();
    for (let i = 0; i < clean.length - 1; i++) {
      const g = clean.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return { m, n: Math.max(clean.length - 1, 0) };
  };
  const A = grams(a);
  const B = grams(b);
  if (A.n === 0 || B.n === 0) return 0;
  let common = 0;
  for (const [g, c] of A.m) common += Math.min(c, B.m.get(g) ?? 0);
  return (2 * common) / (A.n + B.n);
}

export function jaccard(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  const inter = a.filter((x) => B.has(x)).length;
  return inter / (a.length + b.length - inter);
}

/** Split into sentences, keeping the closing mark. */
export function sentences(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[。！？!?])(?![」』）)])/u))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** First sentence, cut to `max` characters. */
export function firstSentence(text: string, max = 80): string {
  const s = sentences(text)[0] ?? "";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** Strip greetings, mentions and politeness that carry no knowledge. */
export function cleanMessage(text: string): string {
  return text
    .replace(/<@[A-Z0-9]+>/g, "")
    .replace(/^(すみません|すいません|お疲れ様です|おつかれさまです|失礼します)[、。,!！\s]*/u, "")
    .replace(/^\s*(補足です)[。、]\s*/u, "")
    .replace(/^(承知しました|了解です|了解しました|ありがとうございます|なるほど)[！!。、…\s]*/u, "")
    .trim();
}

const RE_ASK = /[?？]|(ですか|ますか|でしょうか|教えて(ください)?|どうすれば|どうしたら)[。…\s]*$/u;

export function isQuestion(text: string): boolean {
  const t = cleanMessage(text);
  if (t.length > 400) return false;
  return sentences(t).some((s) => RE_ASK.test(s));
}

/**
 * A newcomer's question as a title, the way they asked it: the sentence
 * that holds the question, with the polite ending softened.
 */
export function questionToTitle(question: string): string {
  const all = sentences(cleanMessage(question));
  const at = Math.max(0, all.findIndex((s) => RE_ASK.test(s)));
  let asked = all[at] ?? "";
  if (asked.length < 30 && at > 0 && asked.length + all[at - 1].length <= 60) asked = `${all[at - 1].replace(/[。]$/u, "")}。${asked}`;
  const t = asked
    .replace(/[…\s]+$/u, "")
    .replace(/(ば|たら)(いい|良い|よい)(ですか|でしょうか)[?？]?$/u, "$1いい？")
    .replace(/(いいの|よいの)(でしょうか|ですか)[?？]?$/u, "$1？")
    .replace(/(したこと|対応したこと)(は)?ありますか[?？]?$/u, "$1はある？")
    .replace(/(なん|の|ん)?(ですか|でしょうか)[?？]?$/u, "？")
    .replace(/([^？?])$/u, "$1")
    .replace(/[?？]$/u, "？");
  return t.length > 56 ? t.slice(0, 55) + "…" : t;
}

/** Statement titles: the first sentence without a leading tag. */
export function statementToTitle(text: string): string {
  const t = firstSentence(cleanMessage(text).replace(/^【[^】]{1,6}】\s*/u, ""), 56).replace(/[。]$/u, "");
  return t;
}

/**
 * The big words on a thumbnail: a quoted phrase when the title has one,
 * otherwise the subject before its first particle.
 */
export function glyphOf(title: string, max = 14): string {
  const quoted = title.match(/「([^」]{3,})」/u)?.[1];
  if (quoted && quoted.length <= max) return quoted;
  const plain = title
    .replace(/^［[^］]*］/u, "")
    .replace(/^[A-Za-z]+-\d+(-\d+)*\s*/u, "")
    .replace(/[「」]/g, "");
  const m = plain.match(/^(.{2,}?)(って|は|を|が|で|、|ので|とき|（|\()/u);
  const head = (m ? m[1] : plain).trim();
  return head.length > max ? head.slice(0, max) : head;
}
