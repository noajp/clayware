// Several Agents in one chat. The person's words go to one of them — the
// first in the chat, or the one they name with @ — and that Agent may hand
// parts of the work to the others (hand_to_agents). Each then takes a turn of
// its own, one after another, as itself: its own role, model, permissions and
// approvals. When all have answered, the Agent that handed the work out
// takes one more turn to put it together.
//
// Pure: who speaks next and with what words. The chat driver keeps the
// state on the run's transcript, so a turn that stops for an approval, a
// question or a new slice goes on from where the team stood.

import type { AiDefinitionRevision } from "./aiDefinition.ts";

/** Turns handed out for one message of the person's, the whole chat over. */
export const MAX_TEAM_HANDS = 8;
/** Opens a turn no person wrote, in the model's transcript. */
export const TEAM_MARK = "<team-turn>";

export interface TeamTask { to: string; instruction: string }
export interface ChatTeam {
  /** Who the person's message went to: hands work out, and closes. */
  opener: string;
  /** Whose turn it is. */
  speaker: string;
  queue: TeamTask[];
  handed: number;
  /** The next turn is waiting to begin: set when one ends, cleared when
   *  the next has its words. */
  next?: { to: string; instruction: string; closing: boolean };
}

type Member = Pick<AiDefinitionRevision, "definitionId" | "name" | "role">;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Pure. The members the person named with @, in the order named. A longer
 *  name is matched before a shorter one it contains. */
export function namedMembers(said: string, members: readonly Member[]): Member[] {
  const text = said.toLowerCase().replaceAll("＠", "@");
  const taken: [number, number][] = [];
  const hits: { at: number; m: Member }[] = [];
  for (const m of [...members].sort((a, b) => b.name.length - a.name.length)) {
    const word = `@${oneLine(m.name).toLowerCase()}`;
    if (word === "@") continue;
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      const end = at + word.length;
      if (taken.some(([s, e]) => at < e && end > s)) continue;
      // A Latin name ends where the word does; Japanese runs on.
      if (/[a-z0-9_]$/.test(word) && /[a-z0-9_]/.test(text[end] ?? "")) continue;
      taken.push([at, end]);
      if (!hits.some((h) => h.m.definitionId === m.definitionId)) hits.push({ at, m });
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.m);
}

/** Pure. The team as a person's message begins: who answers, and who else
 *  they named. */
export function openTeam(said: string, members: readonly Member[]): ChatTeam {
  const [first, ...others] = namedMembers(said, members);
  const opener = (first ?? members[0]).definitionId;
  return {
    opener, speaker: opener, handed: others.length,
    queue: others.map((m) => ({ to: m.definitionId, instruction: "利用者の直前の発言のうち、あなたに宛てた部分に答えてください。" })),
  };
}

/** Pure. The team once the current turn has ended: with the next turn set,
 *  or null when everyone is done. */
export function teamAfterTurn(team: ChatTeam): ChatTeam | null {
  const [task, ...queue] = team.queue;
  if (task) return { ...team, speaker: task.to, queue, next: { ...task, closing: false } };
  if (team.speaker === team.opener || team.handed === 0) return null;
  return { ...team, speaker: team.opener, next: { to: team.opener, instruction: "", closing: true } };
}

/** Pure. The words a handed turn opens with, for the model. */
export function teamTurnWords(next: NonNullable<ChatTeam["next"]>, members: readonly Member[], opener: string): string {
  const name = (id: string) => oneLine(members.find((m) => m.definitionId === id)?.name ?? "Agent");
  const body = next.closing
    ? "頼んだ相手の返答がすべて揃いました。上の返答を読み、利用者の依頼への答えとしてまとめてください。相手の返答をそのまま繰り返さず、食い違いや足りない所があればそれも書いてください。"
    : `「${name(opener)}」から、あなた（${name(next.to)}）への依頼です。この部分だけを行い、結果を返してください。\n\n${next.instruction}`;
  return `${TEAM_MARK}\nこれは利用者の発言ではなく、この会話のAgentどうしの受け渡しです。\n${body}\n</team-turn>`;
}

export const HAND_TO_AGENTS_TOOL = {
  name: "hand_to_agents",
  description:
    "この会話にいるほかのAgentに、仕事の一部を頼む。相手は「この会話のAgent」にある名前で指定する。役割の違う相手に分けると良い仕事、別の目で確かめてほしい仕事に使い、自分だけで答えられる短い質問では使わない。" +
    "あなたの返答が終わると、頼んだ順に1人ずつ自分の番を行い、全員が終わるとまとめの番があなたに戻る。そのため、呼んだあとは誰に何を頼んだかを一言書いて返答を終え、結果を待ったり想像で書いたりしない。" +
    "instruction には、相手がそれだけを読んで始められるように、目的・対象・出す形を書く。添付ファイルや道具の結果は相手に見えないことがあるため、必要な中身も書く。" +
    `利用者の発言1回につき、全部で ${MAX_TEAM_HANDS} 件まで。`,
  input_schema: {
    type: "object",
    properties: {
      tasks: {
        type: "array",
        description: "頼む仕事。並べた順に行われる",
        items: {
          type: "object",
          properties: {
            agent: { type: "string", description: "相手の名前" },
            instruction: { type: "string", description: "頼む内容" },
          },
          required: ["agent", "instruction"],
          additionalProperties: false,
        },
      },
    },
    required: ["tasks"],
    additionalProperties: false,
  },
};

/** Pure. A hand_to_agents call put on the queue, or why it cannot be. */
export function handOut(team: ChatTeam, members: readonly Member[], input: Record<string, unknown>): { team: ChatTeam; to: string[] } | { error: string } {
  if (team.speaker !== team.opener) return { error: "頼まれた側からさらに頼むことはできません。自分の番の結果を返してください。" };
  const raw = Array.isArray(input.tasks) ? input.tasks as Record<string, unknown>[] : [];
  if (!raw.length) return { error: "tasks に頼む仕事を1件以上渡してください。" };
  if (team.handed + raw.length > MAX_TEAM_HANDS) return { error: `1回の発言で頼めるのは全部で ${MAX_TEAM_HANDS} 件までです（すでに ${team.handed} 件）。` };
  const tasks: TeamTask[] = [];
  const to: string[] = [];
  for (const r of raw) {
    const wanted = oneLine(String(r?.agent ?? "")).replace(/^@/, "").toLowerCase();
    const m = members.find((x) => oneLine(x.name).toLowerCase() === wanted);
    const others = members.filter((x) => x.definitionId !== team.speaker).map((x) => oneLine(x.name)).join("、");
    if (!m) return { error: `「${wanted || "（名前なし）"}」はこの会話にいません。頼める相手: ${others}` };
    if (m.definitionId === team.speaker) return { error: `自分には頼めません。頼める相手: ${others}` };
    const instruction = String(r?.instruction ?? "").trim().slice(0, 6_000);
    if (!instruction) return { error: `${oneLine(m.name)} への instruction が空です。` };
    tasks.push({ to: m.definitionId, instruction });
    to.push(oneLine(m.name));
  }
  return { team: { ...team, queue: [...team.queue, ...tasks], handed: team.handed + tasks.length }, to };
}

/** Pure. Who is in this chat, for the turn's context. */
export function teamSection(members: readonly Member[], speaker: string, opener: string): string {
  return [
    "# この会話のAgent",
    "この会話には次のAgentがいます。それぞれの返答は、そのAgentのものです。ほかのAgentの返答を自分のものとして扱わないでください。",
    ...members.map((m) => `- ${oneLine(m.name)}${m.definitionId === speaker ? "（あなた）" : ""}${m.role ? `: ${oneLine(m.role)}` : ""}`),
    speaker === opener
      ? "利用者の依頼を受けたのはあなたです。分けたほうがよい仕事は hand_to_agents で頼めます。"
      : "いまは頼まれた部分を行う番です。ほかのAgentには頼めません。",
  ].join("\n");
}
