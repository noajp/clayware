// The Portfolio or Object a chat is about (ai_sessions.portfolio_id /
// object_id), as the person picked it beside the composer. The Agent is told
// which one it is and reads the rest with its own tools, so what it knows is
// never an old copy.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface ChatWork { kind: "portfolio" | "object"; id: string; name: string }

/** Read under the person's RLS; null when there is none, or none they see. */
export async function loadChatWork(userDb: SupabaseClient, sessionId: string): Promise<ChatWork | null> {
  try {
    const { data } = await userDb.from("ai_sessions").select("portfolio_id, object_id").eq("id", sessionId).maybeSingle();
    const row = data as { portfolio_id?: string | null; object_id?: string | null } | null;
    const kind = row?.portfolio_id ? "portfolio" : row?.object_id ? "object" : null;
    if (!kind) return null;
    const { data: found } = await userDb.from(kind === "portfolio" ? "portfolios" : "objects")
      .select("id, name").eq("id", (row!.portfolio_id ?? row!.object_id)!).maybeSingle();
    return found ? { kind, id: found.id as string, name: found.name as string } : null;
  } catch {
    return null;
  }
}

const HEAD = "# この会話の対象";

/** Pure. What the turn is told. `before` is what was announced last: a chat
 *  whose pick was taken away says so, or the old one would stand. */
export function chatWorkSection(work: ChatWork | null, before = ""): string {
  if (!work) return before.includes(HEAD) ? `${HEAD}\n特定の Portfolio や Object には結び付いていません。以前に示された対象は引き継がないでください。` : "";
  const what = work.kind === "portfolio" ? "Portfolio" : "Object";
  const name = work.name.replace(/\s+/g, " ").trim();
  return [
    HEAD,
    `利用者はこの会話を次の${what}に結び付けています: 「${name}」（id: ${work.id}）`,
    `- 「これ」「この件」「進み具合は」のように対象を言わない依頼は、この${what}のこととして扱う`,
    work.kind === "portfolio"
      ? "- 目的・成功条件・前提は getInitiative、実行の状態は getInitiativeExecution で読んでから答える"
      : "- 中身は getObject、Element は listElements に objectId を渡して読んでから答える",
    `- 新しく作るものは、利用者が別の場所を言わないかぎり、この${what}に置く`,
    "- 利用者がほかの対象を名指したときは、そちらを扱う",
  ].join("\n");
}
