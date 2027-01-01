import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import {
  gapText, normApprovalOf, publishGaps, readDefinition, withNormVersion,
  type FunctionDefinition, type NormApprovalDef, type NormDef,
} from "./sustainment/sustainmentDefinition.ts";

// A rule's new version, proposed and approved while its function stays
// published (PRODUCT.md §9.4: norms, permissions, history). The definition
// names who approves a rule's versions (norm_approvals); a version waits in
// sustainment_norm_proposals, and each step's approval, a rejection or a
// withdrawal is a row of sustainment_norm_decisions. The checks — who may
// approve which step, an AI only where the step lets one, not the proposer
// where the step keeps them out — and putting the version into the
// definition at its last step are the database's
// (supabase/migrations/…_sustainment_norm_proposals.sql). What this file
// adds is what a call needs before then: the version read as the
// definition reads a rule, what it keeps of the version before it, and the
// definition's check of the rules as they would stand. Pure apart from
// runNormVersionTool and readNormProposals.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AS_AI = "ai" as const;
/** What a version may say; the rest is kept from the version before it. */
const VERSION_FIELDS = ["label", "expr", "value", "per", "valid_from", "valid_to"] as const;
/** What a version keeps from the version before it, whatever it says: what
 *  the rule is checked on and does with a claim. */
const KEPT_FIELDS = ["on", "derive", "refuse"] as const;

const FUNCTION_NOT_FOUND = "機能が見つかりません（not found。ないか、見る権限がありません）";
const PROPOSAL_NOT_FOUND = "規範の版の提案が見つかりません（not found。ないか、見る権限がありません）";

export const NORM_VERSION_TOOLS: ToolDef[] = [
  {
    name: "proposeSustainmentNormVersion",
    description: "公開済みの機能の規範に、新しい版を提案する（定義書の置き換えではなく、公開したまま）。規範に定義書の norm_approvals（規範の承認）があるときだけ使える。提案は承認を待ち、段階の人の Inbox に出る。最後の段階が認められると、定義書の norms に次の版として入り（始まる日の前日で、終わりのない前の版を閉じる）、出した人と各段階を認めた人・日が残る。それまでは前の版が当たる。版が言えるのは label・expr・value・per・valid_from（必須）・valid_to で、on・derive・refuse は前の版のまま。渡さない expr・value・label・per も前の版のまま。前の版と期間が重なる版や、定義書の検査に通らない版は断る。同じ規範の版が一つ承認を待っている間は、次を出せない。提案は AI の提案（source: ai）として、接続した本人の名前で残る。",
    input_schema: {
      type: "object",
      properties: {
        functionId: { type: "string", description: "公開済みの機能の UUID" },
        norm: {
          type: "object",
          description: "新しい版：{ key（規範の key）, valid_from（yyyy-MM-dd。必須）, valid_to?, value?, expr?, label?, per? }",
        },
        note: { type: "string", description: "なぜ改めるか" },
      },
      required: ["functionId", "norm"],
      additionalProperties: false,
    },
  },
  {
    name: "confirmSustainmentNormVersion",
    description: "承認を待っている規範の版の、次の段階を認める。認められるのは定義書の norm_approvals でその段階に名指しされた人で、AI は ai: true の段階で、接続した本人がその段階の人のときだけ。前の段階を認めた人は次の段階を認められず、not_by に claimant のある段階は版を出した人が認められない。最後の段階で定義書の norms に次の版として入る。断られたときは、待っている段階と認められる人を返す。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "規範の版の提案の UUID（getSustainmentFunction の normProposals[].id）" },
        note: { type: "string", description: "認める根拠" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "rejectSustainmentNormVersion",
    description: "承認を待っている規範の版を却下する（待っている段階の人）か、取り下げる（出した人）。理由（note）が要る。版は定義書に入らず、前の版が当たり続ける。提案と却下は履歴に残る。AI が却下できるのは ai: true の段階で、接続した本人がその段階の人のとき。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "規範の版の提案の UUID" },
        note: { type: "string", description: "却下・取り下げの理由" },
      },
      required: ["id", "note"],
      additionalProperties: false,
    },
  },
];
export const NORM_VERSION_TOOL_NAMES = new Set(NORM_VERSION_TOOLS.map((t) => t.name));

/** The latest version of a rule, or null. */
function latestVersion(def: FunctionDefinition, key: string): NormDef | null {
  return def.norms.filter((n) => n.key === key).sort((a, b) => b.version - a.version)[0] ?? null;
}

/**
 * Pure. A rule's new version as the ledger takes it: what the caller says
 * of label, expr, value, per and the days, over the version before it, with
 * what the rule is checked on and does with a claim kept. A string when it
 * cannot be one.
 */
export function proposedVersion(def: FunctionDefinition, given: unknown): Record<string, unknown> | string {
  if (!given || typeof given !== "object" || Array.isArray(given)) return "norm は { key, valid_from, value か expr … } のオブジェクトで渡してください";
  const raw = given as Record<string, unknown>;
  const key = typeof raw.key === "string" ? raw.key.trim() : "";
  if (!key) return "norm.key（改める規範の key）を渡してください";
  const unknown = Object.keys(raw).filter((k) => k !== "key" && !(VERSION_FIELDS as readonly string[]).includes(k));
  if (unknown.length) {
    return `norm に ${unknown.join(", ")} は書けません。版が言えるのは ${VERSION_FIELDS.join("・")} だけです（on・derive・refuse は前の版のまま）`;
  }
  if (typeof raw.valid_from !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.valid_from.trim())) return "norm.valid_from（新しい版が始まる日、yyyy-MM-dd）を渡してください";
  if (raw.valid_to !== undefined && (typeof raw.valid_to !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.valid_to.trim()))) return "norm.valid_to は yyyy-MM-dd で渡してください（終わりのない版は省略）";
  const before = latestVersion(def, key);
  if (!before) return `規範「${key}」は公開した定義書にありません`;
  if (!normApprovalOf(def, key)) {
    return `規範「${key}」には新しい版を認める人（定義書の norm_approvals）がいません。版を提案で改めるには、下書きに戻して norm_approvals を書き、公開し直してください`;
  }
  const out: Record<string, unknown> = { key };
  for (const f of ["label", "expr", "value", "per"] as const) {
    const v = raw[f] !== undefined ? raw[f] : before[f];
    if (v !== undefined) out[f] = v;
  }
  for (const f of KEPT_FIELDS) if (before[f] !== undefined) out[f] = before[f];
  out.valid_from = (raw.valid_from as string).trim();
  if (raw.valid_to !== undefined) out.valid_to = (raw.valid_to as string).trim();
  // As the definition reads a rule, so what is stored is what is checked.
  const { version: _version, proposal: _proposal, ...read } = readDefinition({ norms: [out] }).norms[0];
  return read as Record<string, unknown>;
}

/** Pure. What the definition's check says of the rules with the version
 *  among them, beyond what it says already. */
export function versionGaps(def: FunctionDefinition, norm: Record<string, unknown>): string[] {
  const before = new Set(publishGaps(def).map(gapText));
  const read = readDefinition({ norms: [norm] }).norms[0];
  return publishGaps(withNormVersion(def, read)).map(gapText).filter((g) => !before.has(g));
}

/** Pure. Who a step names, in words. */
export function stepPeople(step: NormApprovalDef["steps"][number]): string {
  return [
    step.role === "owner" ? "Space の owner" : step.role === "member" ? "Space のメンバー" : null,
    step.workers?.length ? `Worker ${step.workers.join(", ")}` : null,
  ].filter(Boolean).join("・") || "（名指しなし）";
}

/** The kernel's refusals, in the tools' words. */
export function normVersionRefusal(message: string): string {
  const known: [RegExp, string][] = [
    [/is a draft/, "機能が下書きです。規範の版を提案・承認できるのは公開済みの機能だけです。"],
    [/already waiting for approval/, "この規範の版がすでに一つ承認を待っています。認めるか、却下・取り下げ（rejectSustainmentNormVersion）してから出し直してください。"],
    [/has no approval for its new versions/, "この規範には新しい版を認める人（定義書の norm_approvals）がいません。"],
    [/no longer has an approval/, "この規範の norm_approvals が定義書から外れました。norm_approvals を書いて公開し直してから、出し直してください。"],
    [/already approved or rejected/, "この版はすでに認められたか、却下されています。"],
    [/overlaps version/, "新しい版の期間が、前の版と重なります。valid_from・valid_to を直してください。"],
    [/ends before it starts/, "新しい版の valid_to が valid_from より前です。"],
    [/not a calendar day/, "新しい版の valid_to が暦日（yyyy-MM-dd）ではありません。"],
    [/needs the rule and the day it starts|needs the rule \(key\)/, "新しい版には、規範の key と始まる日（valid_from）が要ります。"],
    [/is not in the published definition/, "その規範は公開した定義書にありません。"],
    [/approved by a person, not an AI|decided by a person, not an AI/, "この段階は、定義書の規範の承認で人が決めることになっています。AI は認められません。段階の人の Inbox に承認待ちが出ています。"],
    [/not one of the people who approve/, "定義書の規範の承認で、この段階を認められる人ではありません。"],
    [/approved an earlier step/, "この版の前の段階を認めた人（その人の Agent を含む）は、次の段階を認められません。"],
    [/You proposed this version/, "この版を出した人（その人の Agent を含む）は、この段階を認められません。出した人と認める人は分けることになっています。"],
    [/needs a reason/, "却下・取り下げには理由（note）が要ります。"],
    [/Only whoever proposed this version can withdraw/, "この規範の norm_approvals が外れたため、今は版を出した人だけが取り下げられます。"],
  ];
  for (const [pattern, text] of known) if (pattern.test(message)) return text;
  return message;
}

type ProposalRow = {
  id: string; function_id: string; norm_key: string; norm: Record<string, unknown>; source: string;
  proposed_at: string; proposed_by: string | null; agent: string | null; note: string | null;
};
type DecisionRow = {
  id: string; proposal_id: string; action: "approve" | "reject"; step: number; final: boolean; source: string;
  decided_at: string; decided_by: string | null; agent: string | null; note: string | null; seq: number;
};

export interface NormProposalView {
  id: string;
  rule: string;
  state: "waiting" | "approved" | "rejected";
  /** The version it is in the definition, once approved. */
  version?: number;
  norm: Record<string, unknown>;
  proposedBy: { id: string | null; name: string | null };
  proposedAt: string;
  source: string;
  note?: string;
  steps: { step: number; label?: string; action: "approve" | "reject"; by: { id: string | null; name: string | null }; at: string; source: string; note?: string }[];
  /** The step it waits on, and who may approve it. */
  waitingOn?: { step: number; of: number; label?: string; people: string };
}

/** Pure. Each proposal of a function with what became of it, read against
 *  its definition: the step it waits on, or its version once approved. */
export function proposalViews(
  def: FunctionDefinition, proposals: readonly ProposalRow[], decisions: readonly DecisionRow[], names: ReadonlyMap<string, string>,
): NormProposalView[] {
  const who = (id: string | null) => ({ id, name: id ? names.get(id) ?? null : null });
  return proposals.map((p) => {
    const own = decisions.filter((d) => d.proposal_id === p.id).sort((a, b) => a.seq - b.seq);
    const approval = normApprovalOf(def, p.norm_key);
    const rejected = own.some((d) => d.action === "reject");
    const approved = own.some((d) => d.action === "approve" && d.final);
    const view: NormProposalView = {
      id: p.id, rule: p.norm_key, state: rejected ? "rejected" : approved ? "approved" : "waiting", norm: p.norm,
      proposedBy: who(p.proposed_by), proposedAt: p.proposed_at, source: p.source,
      ...(p.note ? { note: p.note } : {}),
      steps: own.map((d) => ({
        step: d.step, ...(approval?.steps[d.step - 1]?.label ? { label: approval.steps[d.step - 1].label } : {}),
        action: d.action, by: who(d.decided_by), at: d.decided_at, source: d.source, ...(d.note ? { note: d.note } : {}),
      })),
    };
    if (approved) {
      const version = def.norms.find((n) => n.key === p.norm_key && n.proposal === p.id)?.version;
      if (version !== undefined) view.version = version;
    } else if (!rejected && approval) {
      const last = own.filter((d) => d.action === "approve").reduce((m, d) => Math.max(m, d.step), 0);
      const step = Math.min(last + 1, approval.steps.length);
      const s = approval.steps[step - 1];
      view.waitingOn = { step, of: approval.steps.length, ...(s.label ? { label: s.label } : {}), people: stepPeople(s) };
    }
    return view;
  });
}

/** The versions proposed for a function's rules, oldest first, with who
 *  proposed and decided them by name. */
export async function readNormProposals(db: SupabaseClient, functionId: string, def: FunctionDefinition): Promise<NormProposalView[]> {
  const { data: proposals, error } = await db.from("sustainment_norm_proposals")
    .select("id, function_id, norm_key, norm, source, proposed_at, proposed_by, agent, note")
    .eq("function_id", functionId).order("seq", { ascending: true });
  if (error) throw error;
  const rows = (proposals ?? []) as ProposalRow[];
  if (!rows.length) return [];
  const { data: decided, error: decidedError } = await db.from("sustainment_norm_decisions")
    .select("id, proposal_id, action, step, final, source, decided_at, decided_by, agent, note, seq")
    .in("proposal_id", rows.map((r) => r.id)).order("seq", { ascending: true });
  if (decidedError) throw decidedError;
  const decisions = (decided ?? []) as DecisionRow[];
  const ids = [...new Set([...rows.map((r) => r.proposed_by), ...decisions.map((d) => d.decided_by)].filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: workers } = await db.from("workers").select("user_id, name").in("user_id", ids);
    for (const w of (workers ?? []) as { user_id: string; name: string }[]) if (!names.has(w.user_id)) names.set(w.user_id, w.name);
  }
  return proposalViews(def, rows, decisions, names);
}

async function readPublishedDefinition(db: SupabaseClient, functionId: string): Promise<FunctionDefinition | string> {
  const { data, error } = await db.from("sustainment_functions").select("status, definition").eq("id", functionId).maybeSingle();
  if (error) throw error;
  if (!data) return FUNCTION_NOT_FOUND;
  const row = data as { status: string; definition: unknown };
  if (row.status !== "published") return normVersionRefusal("is a draft");
  return readDefinition(row.definition);
}

function uuidArg(v: unknown, label: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!UUID.test(s)) throw new Error(`${label} は UUID で渡してください`);
  return s;
}

function noteArg(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new Error("note は文字列で渡してください");
  const s = v.trim();
  if (s.length > 2000) throw new Error("note は 2000 文字までです");
  return s || undefined;
}

export async function runNormVersionTool(db: SupabaseClient, name: string, input: Record<string, unknown>, actor?: BoardActor): Promise<ToolResult> {
  try {
    switch (name) {
      case "proposeSustainmentNormVersion": {
        const functionId = uuidArg(input.functionId, "functionId");
        const def = await readPublishedDefinition(db, functionId);
        if (typeof def === "string") return { ok: false, error: def };
        const norm = proposedVersion(def, input.norm);
        if (typeof norm === "string") return { ok: false, error: norm };
        const gaps = versionGaps(def, norm);
        if (gaps.length) return { ok: false, error: `この版では定義書が検査に通りません：\n${gaps.join("\n")}` };
        const note = noteArg(input.note);
        const { data, error } = await db.rpc("propose_sustainment_norm_version", {
          p_function_id: functionId, p_norm: norm, p_source: AS_AI, p_agent: actor?.agent ?? null, p_note: note ?? null,
        });
        if (error) return { ok: false, error: normVersionRefusal((error as { message?: string }).message ?? errorMessage(error)) };
        const view = (await readNormProposals(db, functionId, def)).find((p) => p.id === data);
        return { ok: true, data: view ?? { id: data } };
      }
      case "confirmSustainmentNormVersion":
      case "rejectSustainmentNormVersion": {
        const id = uuidArg(input.id, "id");
        const { data: row, error: readError } = await db.from("sustainment_norm_proposals").select("id, function_id, norm").eq("id", id).maybeSingle();
        if (readError) throw readError;
        if (!row) return { ok: false, error: PROPOSAL_NOT_FOUND };
        const p = row as { id: string; function_id: string; norm: Record<string, unknown> };
        const note = noteArg(input.note);
        const reject = name === "rejectSustainmentNormVersion";
        if (reject && !note) return { ok: false, error: normVersionRefusal("needs a reason") };
        const def = await readPublishedDefinition(db, p.function_id);
        if (typeof def === "string" && !reject) return { ok: false, error: def };
        const views = typeof def === "string" ? [] : await readNormProposals(db, p.function_id, def);
        const before = views.find((v) => v.id === id);
        // The last step puts the version into the definition: it must still
        // pass the check, against the definition as it stands now.
        if (!reject && typeof def !== "string" && before?.waitingOn && before.waitingOn.step === before.waitingOn.of) {
          const gaps = versionGaps(def, p.norm);
          if (gaps.length) return { ok: false, error: `この版を入れると定義書が検査に通りません。却下して出し直してください：\n${gaps.join("\n")}` };
        }
        const { error } = await db.rpc("decide_sustainment_norm_version", {
          p_proposal_id: id, p_action: reject ? "reject" : "approve", p_source: AS_AI, p_agent: actor?.agent ?? null, p_note: note ?? null,
        });
        if (error) {
          const said = normVersionRefusal((error as { message?: string }).message ?? errorMessage(error));
          const waiting = before?.waitingOn;
          return { ok: false, error: waiting ? `${said}\n待っている段階：${waiting.step} / ${waiting.of}${waiting.label ? `（${waiting.label}）` : ""}。認められる人：${waiting.people}` : said };
        }
        const now = await readPublishedDefinition(db, p.function_id);
        const after = typeof now === "string" ? undefined : (await readNormProposals(db, p.function_id, now)).find((v) => v.id === id);
        return { ok: true, data: after ?? { id } };
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
