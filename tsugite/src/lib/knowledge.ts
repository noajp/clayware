// What happens to cards after extraction: duplicates merge, cards that talk
// about the same things gather into topics, and cards that newer messages
// contradict, or that nothing has backed for years, are flagged for a person.

import { jaccard, sentences, similarity, tokenize } from "./text";
import type { Card, Item } from "./types";

export function mergeDuplicates(cards: Card[]): Card[] {
  const out: Card[] = [];
  for (const c of cards) {
    const dup = out.find(
      (o) =>
        similarity(o.title, c.title) >= 0.72 ||
        (o.type === c.type && jaccard(o.keywords, c.keywords) >= 0.55),
    );
    if (!dup) {
      out.push({ ...c, evidence: [...c.evidence], keywords: [...c.keywords] });
      continue;
    }
    for (const e of c.evidence) if (!dup.evidence.some((x) => x.itemId === e.itemId)) dup.evidence.push(e);
    if (c.body.length > dup.body.length) dup.body = c.body;
    dup.keywords = [...new Set([...dup.keywords, ...c.keywords])];
    if (c.firstSeen < dup.firstSeen) dup.firstSeen = c.firstSeen;
    if (c.lastSeen > dup.lastSeen) dup.lastSeen = c.lastSeen;
  }
  return out;
}

/** Tokens that name people or trackers say nothing about the work. */
function noiseTokens(items: Item[]): Set<string> {
  const s = new Set<string>();
  for (const i of items) {
    for (const t of tokenize(i.author)) s.add(t);
    const key = i.place.match(/^([A-Za-z]+)-\d+$/)?.[1];
    if (key) s.add(key);
    for (const t of tokenize(i.place)) if (i.kind === "slack") s.add(t);
  }
  return s;
}

type Vec = Map<string, number>;

function vectors(cards: Card[], noise: Set<string>): { vecs: Vec[]; df: Map<string, number> } {
  const df = new Map<string, number>();
  for (const c of cards) for (const k of new Set(c.keywords)) if (!noise.has(k)) df.set(k, (df.get(k) ?? 0) + 1);
  const n = cards.length;
  const vecs = cards.map((c) => {
    const v: Vec = new Map();
    const titleWords = new Set(tokenize(c.title));
    for (const k of new Set(c.keywords)) {
      const d = df.get(k);
      if (!d || d < 2) continue;
      const idf = Math.log(n / d);
      v.set(k, idf * (titleWords.has(k) ? 2 : 1));
    }
    return v;
  });
  return { vecs, df };
}

function cosine(a: Vec, b: Vec): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, x] of a) {
    na += x * x;
    const y = b.get(k);
    if (y) dot += x * y;
  }
  for (const y of b.values()) nb += y * y;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Gather cards into topics: average-linkage clustering on TF-IDF vectors of
 * their words, then name each group by the word that weighs most in it.
 * Cards that already have a topic (set by AI or a person) keep it.
 */
export function assignTopics(cards: Card[], items: Item[], opts: { target?: number; minSim?: number } = {}): Card[] {
  const target = opts.target ?? 8;
  const minSim = opts.minSim ?? 0.1;
  const open = cards.filter((c) => !c.topic);
  if (!open.length) return cards;
  const noise = noiseTokens(items);
  const { vecs, df } = vectors(open, noise);
  const sim = open.map((_, i) => open.map((__, j) => (i === j ? 1 : cosine(vecs[i], vecs[j]))));

  let groups: number[][] = open.map((_, i) => [i]);
  const link = (a: number[], b: number[]) => {
    let s = 0;
    for (const i of a) for (const j of b) s += sim[i][j];
    return s / (a.length * b.length);
  };
  while (groups.length > target) {
    let bi = -1;
    let bj = -1;
    let best = -1;
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const s = link(groups[i], groups[j]);
        if (s > best) {
          best = s;
          bi = i;
          bj = j;
        }
      }
    if (best < minSim) break;
    groups[bi] = [...groups[bi], ...groups[bj]];
    groups = groups.filter((_, k) => k !== bj);
  }

  // Singletons are not a topic: they join their nearest group if it is close
  // enough, otherwise "その他".
  const big = groups.filter((g) => g.length >= 2);
  const small = groups.filter((g) => g.length < 2).flat();
  const texts = open.map((c) => `${c.title}\n${c.body}`);
  const label = (g: number[]) => {
    const score = new Map<string, number>();
    for (const i of g) for (const [k, w] of vecs[i]) score.set(k, (score.get(k) ?? 0) + w);
    const cover = (k: string) => g.filter((i) => vecs[i].has(k)).length;
    const ranked = [...score.entries()]
      .filter(([k]) => cover(k) >= Math.min(2, g.length))
      .sort((a, b) => cover(b[0]) - cover(a[0]) || b[1] - a[1] || b[0].length - a[0].length)
      .map(([k]) => k);
    if (!ranked.length) return "その他";
    let name = ranked[0];
    // A longer word that holds the name and appears as often reads better ("月末締" over "月末").
    for (const k of ranked.slice(0, 6)) {
      if (k !== name && k.includes(name) && (df.get(k) ?? 0) >= (df.get(name) ?? 0) * 0.75) name = k;
    }
    // Larger groups get a second word ("営業・特値") so the name says more.
    const second = g.length >= 4 ? ranked.find((k) => k !== name && !k.includes(name) && !name.includes(k)) : undefined;
    const words = [name, second].filter((x): x is string => !!x).map((w) => withOkurigana(w, g.map((i) => texts[i])));
    return words.join("・");
  };
  const names = big.map(label);
  // Two groups can end up with one name; the later one takes its runner-up word.
  names.forEach((n, i) => {
    if (names.indexOf(n) !== i) names[i] = `${n}（${i + 1}）`;
  });
  big.forEach((g, gi) => g.forEach((i) => (open[i].topic = names[gi])));
  for (const i of small) {
    let bestG = -1;
    let bestS = 0;
    big.forEach((g, gi) => {
      const s = g.reduce((acc, j) => acc + sim[i][j], 0) / g.length;
      if (s > bestS) {
        bestS = s;
        bestG = gi;
      }
    });
    open[i].topic = bestG >= 0 && bestS >= minSim / 2 ? names[bestG] : "その他";
  }
  return cards;
}

/**
 * Tokens cut kanji runs before their kana ending ("月末締" of "月末締め").
 * Put the ending back when the texts nearly always write it.
 */
export function withOkurigana(word: string, texts: string[]): string {
  if (!/[\p{Script=Han}]$/u.test(word)) return word;
  const counts = new Map<string, number>();
  let total = 0;
  for (const t of texts) {
    for (const m of t.matchAll(new RegExp(`${word}([\\p{Script=Hiragana}]?)`, "gu"))) {
      total += 1;
      const k = m[1] ?? "";
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const [best, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  return best && /[めりきしいえみちけ]/u.test(best) && n / Math.max(total, 1) >= 0.6 ? word + best : word;
}

const CHANGE_TITLE = /(の変更|変更のお知らせ|廃止のお知らせ|統合)/u;

const CHANGE = /(廃止|もう使って|もう使わ|もうありません|もう無い|変更し|変更いたし|変わりました|変わった|統合し|切り替え|古い(まま|ので)|内容が古い|は古い)/u;

/**
 * Alerts for a person to settle:
 * - conflict: a newer card says something changed, about the same specific things;
 * - old: nothing has backed the card for three years (past cases never go old).
 * `now` is the newest date in the material, so old exports stay judged fairly.
 */
export function flagFreshness(cards: Card[], now: string, items: Item[] = []): Card[] {
  const itemById = new Map(items.map((i) => [i.id, i]));
  // The documents each card came from ("月次締め手順書_2019.md").
  const docsOf = (c: Card) =>
    c.evidence.map((e) => itemById.get(e.itemId)).filter((i): i is Item => !!i && i.kind === "doc").map((i) => i.place);
  const df = new Map<string, number>();
  for (const c of cards) for (const k of new Set(c.keywords)) df.set(k, (df.get(k) ?? 0) + 1);
  const specific = (k: string) => (df.get(k) ?? 0) <= 4;
  const threeYears = new Date(new Date(now).getTime() - 3 * 365 * 86400000).toISOString();

  for (const c of cards) {
    c.alerts = [];
    c.conflictWith = undefined;
  }
  // What each card says has changed: the words of its sentences that announce a change.
  const changed = new Map<string, string[]>();
  // The subject of each change sentence ("南港センターは…統合して") weighs double.
  const subjects = new Map<string, Set<string>>();
  for (const c of cards) {
    const said = sentences(c.body).filter((s) => CHANGE.test(s));
    subjects.set(c.id, new Set(said.map((s) => tokenize(s, false)[0]).filter(Boolean)));
    const words = said.flatMap((s) => tokenize(s, false));
    // A title that announces a change ("…の変更", "…変更のお知らせ") is about everything it names.
    if (CHANGE_TITLE.test(c.title)) words.push(...tokenize(c.title, false), ...tokenize(c.body, false));
    if (words.length) changed.set(c.id, [...new Set(words)]);
  }
  for (const older of cards) {
    if (older.status !== "unverified") continue;
    if (older.type === "case") {
      // What happened stays what happened; only "old" never applies either.
      continue;
    }
    const own = new Set(older.keywords);
    let match: Card | undefined;
    for (const newer of cards) {
      if (newer === older || newer.firstSeen <= older.lastSeen) continue;
      if (newer.status === "rejected" || newer.status === "outdated") continue;
      const words = changed.get(newer.id);
      if (!words) continue;
      // Two announcements of the same change agree; they do not contradict.
      if (changed.has(older.id) && CHANGE_TITLE.test(older.title)) continue;
      const shared = words.filter((k) => specific(k) && own.has(k));
      const weight = shared.length + shared.filter((k) => subjects.get(newer.id)?.has(k)).length;
      if (weight < 2) continue;
      if (!match || newer.firstSeen > match.firstSeen) match = newer;
    }
    // A newer message that calls a whole document old flags every card from it.
    for (const doc of docsOf(older)) {
      const docWords = tokenize(doc.replace(/\.[a-z]+$/i, ""), false);
      for (const newer of cards) {
        if (newer === older || newer.firstSeen <= older.lastSeen) continue;
        const said = sentences(newer.body).filter((s) => /古い|廃止|使わない/u.test(s)).flatMap((s) => tokenize(s, false));
        if (docWords.filter((w) => said.includes(w)).length >= 2 && (!match || newer.firstSeen > match.firstSeen)) match = newer;
      }
    }
    if (match) {
      older.alerts.push("conflict");
      older.conflictWith = match.id;
    }
    if (older.lastSeen < threeYears) older.alerts.push("old");
  }
  return cards;
}
