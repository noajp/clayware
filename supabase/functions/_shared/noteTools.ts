import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { errorMessage, resolveElementId, type ToolDef, type ToolResult } from "./boardTools.ts";
import { markdownToHtml } from "./noteMarkdown.ts";

// Writing Notes: the organisation's prose record (a scenario, a review, a
// build log) kept where the team reads it, not only in a repository. Reading
// them is contextTools.ts (listNotes / readNote). A Note is its creator's
// (RLS: notes_insert / notes_update), so these write only the caller's own
// Notes; a page linked to an Object, or set as an Element's Note, is read by
// everyone who sees that Object or Element.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const NOTE_KINDS = ["notebook", "section", "page"] as const;
type NoteKind = (typeof NOTE_KINDS)[number];
const TYPE_OF: Record<NoteKind, string> = { notebook: "folder", section: "section", page: "file" };

export const NOTE_WRITE_TOOLS: ToolDef[] = [
  {
    name: "createNote",
    description:
      "Note を作る。kind: notebook（いちばん外）、section（Notebook の中）、page（中身を書く頁。Section の中）。" +
      "page は parentId に Section を渡すか、objectId だけを渡して本人の Notebook に置き、その Object に結び付ける（Object を見られる人が読める）。" +
      "elementId を渡すと、その Element の Note にする。markdown は page の本文。",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...NOTE_KINDS], description: "作る Note の種類（notebook / section / page）" },
        name: { type: "string", description: "Note の名前" },
        parentId: { type: "string", description: "Notebook（section を作るとき）か Section（page を作るとき）の UUID" },
        objectId: { type: "string", description: "page を結び付ける Object の UUID" },
        elementId: { type: "string", description: "この page を Note にする Element（UUID か ELE-NNN）" },
        markdown: { type: "string", description: "page の本文（Markdown）" },
      },
      required: ["kind", "name"],
      additionalProperties: false,
    },
  },
  {
    name: "writeNote",
    description: "Note の page の本文を書く。mode: replace（置き換える。既定）か append（後ろに足す）。本人が作った Note だけ。replace のときは readNote で得た contentUpdatedAt を expectedUpdatedAt に渡すと、途中の更新を上書きせずに済む。",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "page の UUID" },
        markdown: { type: "string", description: "書き込む本文（Markdown）" },
        mode: { type: "string", enum: ["replace", "append"], description: "replace（置き換え、既定）か append（末尾追記）" },
        expectedUpdatedAt: { type: "string", description: "readNote の contentUpdatedAt（replace 時に一致しなければ拒否して読み直しを促す）" },
      },
      required: ["id", "markdown"],
      additionalProperties: false,
    },
  },
];

export const NOTE_WRITE_TOOL_NAMES = new Set(NOTE_WRITE_TOOLS.map((t) => t.name));

/** Pure. The HTML a write leaves: the new text alone, or after what was there. */
export function nextNoteHtml(current: string, markdown: string, mode: "replace" | "append"): string {
  const added = markdownToHtml(markdown);
  return mode === "append" && current.trim() ? `${current}${added}` : added;
}

/** The caller's first Section in their first Notebook, made when missing
 *  (the app's ensureNoteHome does the same for a Note started there). */
async function ownSection(db: SupabaseClient, userId: string): Promise<string> {
  const first = async (type: string, parentId: string | null) => {
    let q = db.from("notes").select("id").eq("created_by", userId).eq("type", type).order("order_index", { ascending: true }).limit(1);
    q = parentId ? q.eq("parent_id", parentId) : q.is("parent_id", null);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    return (data as { id: string } | null)?.id ?? null;
  };
  const make = async (type: string, name: string, parentId: string | null) => {
    const { data, error } = await db.from("notes").insert({ type, name, parent_id: parentId }).select("id").single();
    if (error) throw error;
    return (data as { id: string }).id;
  };
  const book = (await first("folder", null)) ?? (await make("folder", "New Notebook", null));
  return (await first("section", book)) ?? (await make("section", "New Section", book));
}

export async function runNoteTool(
  db: SupabaseClient, name: string, input: Record<string, unknown>, userId: string | null,
): Promise<ToolResult> {
  try {
    if (!userId) return { ok: false, error: "Sign in to write Notes" };
    const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string).trim() : "");

    if (name === "createNote") {
      const kind = str("kind") as NoteKind;
      if (!NOTE_KINDS.includes(kind)) return { ok: false, error: "kind must be notebook, section or page" };
      const noteName = str("name");
      if (!noteName) return { ok: false, error: "name is required" };
      const parentId = str("parentId");
      const objectId = str("objectId");
      if (parentId && !UUID.test(parentId)) return { ok: false, error: "Note not found" };
      if (objectId && !UUID.test(objectId)) return { ok: false, error: "Object not found" };

      let parent: string | null = null;
      if (kind === "notebook") {
        if (parentId) return { ok: false, error: "A notebook has no parent" };
      } else {
        const want = kind === "section" ? "folder" : "section";
        if (parentId) {
          const { data, error } = await db.from("notes").select("id, type").eq("id", parentId).maybeSingle();
          if (error) throw error;
          if (!data) return { ok: false, error: "Note not found" };
          if ((data as { type: string }).type !== want) {
            return { ok: false, error: kind === "section" ? "A section goes in a notebook" : "A page goes in a section" };
          }
          parent = parentId;
        } else if (kind === "page" && objectId) {
          parent = await ownSection(db, userId);
        } else {
          return { ok: false, error: kind === "section" ? "parentId (a notebook) is required" : "parentId (a section) or objectId is required" };
        }
      }
      if (objectId && kind !== "page") return { ok: false, error: "Only a page is linked to an Object" };
      if (objectId) {
        const { data, error } = await db.from("objects").select("id").eq("id", objectId).maybeSingle();
        if (error) throw error;
        if (!data) return { ok: false, error: "Object not found" };
      }
      let elementId: string | null = null;
      if (str("elementId")) {
        if (kind !== "page") return { ok: false, error: "Only a page is an Element's Note" };
        elementId = await resolveElementId(db, str("elementId"));
        if (!elementId) return { ok: false, error: "Element not found" };
        // A Note already on the Element stays: replacing it is the app's
        // (where the person sees what they take off), never a create's.
        const { data: el, error: eErr } = await db.from("elements").select("note_id").eq("id", elementId).maybeSingle();
        if (eErr) throw eErr;
        if ((el as { note_id?: string | null } | null)?.note_id) {
          return { ok: false, error: "This Element already has a Note; write that one (writeNote) instead" };
        }
      }

      const { data: row, error } = await db.from("notes")
        .insert({ type: TYPE_OF[kind], name: noteName, parent_id: parent, ...(objectId ? { linked_object_id: objectId } : {}) })
        .select("id, type, name, parent_id, linked_object_id").single();
      if (error) throw error;
      const id = (row as { id: string }).id;
      // Anything that fails after the row exists takes it back.
      const undo = async (message: string) => {
        await db.from("notes").delete().eq("id", id);
        return { ok: false as const, error: message };
      };
      if (kind === "page") {
        const { error: cErr } = await db.from("note_contents").insert({ note_id: id, html: markdownToHtml(str("markdown") ? String(input.markdown) : "") });
        if (cErr) return await undo(errorMessage(cErr));
      }
      if (elementId) {
        const { data: linked, error: lErr } = await db.from("elements").update({ note_id: id }).eq("id", elementId).is("note_id", null).select("id");
        if (lErr) return await undo(errorMessage(lErr));
        if (!linked?.length) return await undo("This Element cannot be given this Note (it has one, or you cannot change it)");
      }
      return { ok: true, data: { ...row, kind, elementId } };
    }

    if (name === "writeNote") {
      const id = str("id");
      if (!UUID.test(id)) return { ok: false, error: "Note not found" };
      const mode = str("mode") === "append" ? "append" : "replace";
      const { data: note, error } = await db.from("notes").select("id, type, created_by").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!note) return { ok: false, error: "Note not found" };
      if ((note as { type: string }).type !== "file") return { ok: false, error: "Only a page has a body" };
      if ((note as { created_by: string }).created_by !== userId) return { ok: false, error: "Only the person who made this Note can write it" };
      const { data: content, error: rErr } = await db.from("note_contents").select("html, updated_at").eq("note_id", id).maybeSingle();
      if (rErr) throw rErr;
      const expectedUpdatedAt = str("expectedUpdatedAt");
      const currentUpdatedAt = (content as { updated_at?: string | null } | null)?.updated_at ?? null;
      if (mode === "replace" && expectedUpdatedAt && currentUpdatedAt && currentUpdatedAt !== expectedUpdatedAt) {
        return {
          ok: false,
          error: `Note が読み取り後に更新されています（現在の contentUpdatedAt: ${currentUpdatedAt}）。readNote で読み直してから writeNote を呼んでください。`,
        };
      }
      const html = nextNoteHtml((content as { html?: string } | null)?.html ?? "", String(input.markdown ?? ""), mode);
      const { error: wErr } = content
        ? await db.from("note_contents").update({ html, updated_at: new Date().toISOString() }).eq("note_id", id)
        : await db.from("note_contents").insert({ note_id: id, html });
      if (wErr) throw wErr;
      await db.from("notes").update({ updated_at: new Date().toISOString() }).eq("id", id);
      return { ok: true, data: { id, mode } };
    }

    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
