import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { actionOf, dateFieldsError, ELEMENT_ACTIONS, normalizeStatusPatch, spanError, type BoardActor, type ToolDef, type ToolResult } from "./boardTools.ts";
import { basisErrorText, bindBasis, type BasisRefusal } from "./elementBasis.ts";

// Several Elements under one Object in one write. Filing a list one
// createElement at a time spent a tool call, an insert and an audit insert per
// row, and the model had to write every call out; this is one call, one
// insert and one audit insert. The rows go in as a single INSERT, so the
// display-id trigger numbers them one after another (a row-level trigger sees
// the rows of the same statement processed before it).

const MAX_ROWS = 50;
const FIELDS = ["description", "status", "priority", "type", "start_date", "due_date"] as const;

export const BATCH_TOOLS: ToolDef[] = [{
  name: "createElements",
  description:
    "Create several Elements under one Object in one call. Use this instead of repeated createElement whenever you file two or more Elements. " +
    `Up to ${MAX_ROWS} per call; each item takes the same fields as createElement except objectId and assignees.`,
  input_schema: {
    type: "object",
    properties: {
      objectId: { type: "string", description: "親 Object UUID（必須）" },
      elements: {
        type: "array",
        description: "作成する Element の配列（最大 50 件、各項目は title 必須）",
        maxItems: MAX_ROWS,
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            status: { type: "string", enum: ["backlog", "todo", "in_progress", "review", "done", "blocked", "cancelled"] },
            priority: { type: "string", enum: ["urgent", "high", "medium", "low"] },
            type: { type: "string" },
            start_date: { type: "string", description: "ISO 8601 YYYY-MM-DD。Timeline の帯の始まり" },
            due_date: { type: "string", description: "ISO 8601 YYYY-MM-DD" },
            labels: { type: "array", items: { type: "string" } },
            action: { type: "string", enum: [...ELEMENT_ACTIONS], description: "求める行動（createElement と同じ）" },
            basisIntentIds: { type: "array", items: { type: "string" }, description: "根拠にする Portfolio の成功条件・前提・意思決定の intent id（createElement と同じ）" },
            key: { type: "string", description: "この束の中で依存を結ぶための短い識別名（任意・束の中で一意）" },
            dependsOn: { type: "array", items: { type: "string" }, description: "この Element が待つ、同じ束の別項目の key の配列（循環や束の外の key は不可）" },
          },
          required: ["title"],
          additionalProperties: false,
        },
      },
    },
    required: ["objectId", "elements"],
    additionalProperties: false,
  },
  examples: [
    {
      objectId: "00000000-0000-0000-0000-000000000001",
      elements: [
        { key: "research", title: "市場調査", status: "todo", priority: "high" },
        { key: "report", title: "報告書を作成", status: "todo", dependsOn: ["research"] },
      ],
    },
  ],
}];

/**
 * Pure. Validates `key` and `dependsOn` references within a single `createElements`
 * batch (UND-08): rejects duplicate keys, unknown keys outside the batch,
 * self-dependencies, and cycles (Kahn topological sort). Returns resolved
 * `{ blockerIndex, waitingIndex }` pairs on success.
 */
export function validateBatchDependencies(
  items: readonly { key?: unknown; dependsOn?: unknown }[],
): { ok: true; edges: { blockerIndex: number; waitingIndex: number }[] } | { ok: false; error: string } {
  const keyToIndex = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const rawKey = items[i]?.key;
    if (rawKey === undefined || rawKey === null || rawKey === "") continue;
    if (typeof rawKey !== "string" || !rawKey.trim()) {
      return { ok: false, error: `elements[${i}].key は空でない文字列で渡してください` };
    }
    const k = rawKey.trim();
    if (keyToIndex.has(k)) {
      return { ok: false, error: `key「${k}」が重複しています` };
    }
    keyToIndex.set(k, i);
  }

  const edges: { blockerIndex: number; waitingIndex: number }[] = [];
  const seenEdge = new Set<string>();
  const adj = new Map<number, number[]>();
  const indegree = new Array<number>(items.length).fill(0);

  for (let i = 0; i < items.length; i++) {
    const rawDeps = items[i]?.dependsOn;
    if (rawDeps === undefined || rawDeps === null) continue;
    if (!Array.isArray(rawDeps)) {
      return { ok: false, error: `elements[${i}].dependsOn は文字列の配列で渡してください` };
    }
    for (const rawDep of rawDeps) {
      const depKey = typeof rawDep === "string" ? rawDep.trim() : "";
      if (!depKey || !keyToIndex.has(depKey)) {
        return { ok: false, error: `elements[${i}].dependsOn に束の中にない key「${depKey || String(rawDep)}」が含まれています` };
      }
      const blockerIndex = keyToIndex.get(depKey)!;
      if (blockerIndex === i) {
        return { ok: false, error: `elements[${i}] は自分自身（${depKey}）に依存できません` };
      }
      const edgeKey = `${blockerIndex}->${i}`;
      if (seenEdge.has(edgeKey)) continue;
      seenEdge.add(edgeKey);
      edges.push({ blockerIndex, waitingIndex: i });
      adj.set(blockerIndex, [...(adj.get(blockerIndex) ?? []), i]);
      indegree[i] += 1;
    }
  }

  if (edges.length > 0) {
    const queue: number[] = [];
    for (let i = 0; i < items.length; i++) if (indegree[i] === 0) queue.push(i);
    let visited = 0;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      visited += 1;
      for (const next of adj.get(cur) ?? []) {
        indegree[next] -= 1;
        if (indegree[next] === 0) queue.push(next);
      }
    }
    if (visited < items.length) {
      return { ok: false, error: "dependsOn に循環依存があります。輪にならない順に直してください" };
    }
  }

  return { ok: true, edges };
}

export async function runBatchTool(db: SupabaseClient, input: Record<string, unknown>, actor: BoardActor): Promise<ToolResult> {
  const objectId = String(input.objectId ?? "");
  if (!objectId) return { ok: false, error: "objectId is required" };
  const items = Array.isArray(input.elements) ? input.elements as Record<string, unknown>[] : [];
  if (items.length === 0) return { ok: false, error: "elements is empty" };
  if (items.length > MAX_ROWS) return { ok: false, error: `at most ${MAX_ROWS} Elements per call` };

  const depCheck = validateBatchDependencies(items);
  if (!depCheck.ok) return { ok: false, error: depCheck.error };

  const rows: Record<string, unknown>[] = [];
  const idsByIndex: string[] = [];
  // Ids chosen here, so each row's reasons and dependsOn edges find their
  // Element without relying on the order the insert returns rows in.
  const reasons = new Map<string, unknown>();
  for (const [i, item] of items.entries()) {
    const title = String(item?.title ?? "").trim();
    if (!title) return { ok: false, error: `elements[${i}].title is required` };
    const id = crypto.randomUUID();
    idsByIndex.push(id);
    if (Array.isArray(item.basisIntentIds) && item.basisIntentIds.length > 0) reasons.set(id, item.basisIntentIds);
    const row: Record<string, unknown> = { id, object_id: objectId, title };
    for (const k of FIELDS) if (item[k] !== undefined) row[k] = item[k];
    const dateError = dateFieldsError(row, ["start_date", "due_date"]) ?? spanError(row.start_date, row.due_date);
    if (dateError) return { ok: false, error: `elements[${i}].${dateError}` };
    if (Array.isArray(item.labels)) row.labels = item.labels;
    if (item.action !== undefined) {
      const a = actionOf(item.action);
      if (!a.ok) return { ok: false, error: `elements[${i}].${a.error}` };
      row.action = a.value;
    }
    rows.push(normalizeStatusPatch(row));
  }

  const { data, error } = await db
    .from("elements")
    .insert(rows)
    .select("id, display_id, title, status, priority");
  if (error) return { ok: false, error: error.message };
  const created = data ?? [];

  const { error: auditError } = await db.from("element_activity").insert(created.map((e) => ({
    element_id: e.id, kind: "note", detail: `Created “${e.title}” — via ${actor.agent}`, author: actor.agent,
  })));
  if (auditError) console.error("element_activity audit failed:", auditError.message);

  // UND-08: wire batch-internal depends_on edges between the created Elements.
  let dependenciesCreated = 0;
  if (depCheck.edges.length > 0) {
    const edgeRows = depCheck.edges.map(({ blockerIndex, waitingIndex }) => ({
      from_element: idsByIndex[blockerIndex],
      to_element: idsByIndex[waitingIndex],
      edge_type: "depends_on",
      attributes: { kind: "fs" },
    }));
    const { data: insertedEdges, error: edgeError } = await db
      .from("element_edges")
      .insert(edgeRows)
      .select("id");
    if (edgeError) return { ok: false, error: `依存関係の作成に失敗しました: ${edgeError.message}` };
    dependenciesCreated = insertedEdges?.length ?? edgeRows.length;
  }

  // Each row's reasons on their own; a refused one is reported, the rows stand.
  const refused: BasisRefusal[] = [];
  for (const [id, raw] of reasons) {
    const result = await bindBasis(db, { id, objectId }, raw);
    refused.push(...result.refused);
  }
  const basisError = basisErrorText(refused);

  return {
    ok: true,
    data: {
      created,
      ...(dependenciesCreated ? { dependenciesCreated } : {}),
      ...(basisError ? { basisError } : {}),
    },
    meta: { rows: created.length },
  };
}
