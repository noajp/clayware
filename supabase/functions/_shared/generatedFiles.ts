// Shared generated-file tool & source for code execution outputs (run-code-execution):
// Reused by both the Agent's chat driver (copilotTurn.ts / chat.ts) and Element runs
// (execute.ts) so sandbox outputs land in Clayware attachments with the same
// security rule: ONLY file_ids produced inside this run's own messages may be
// fetched from Anthropic's Files API (the API key is shared across Spaces).

import type { ToolDef } from "./boardTools.ts";
import { conversationFileIds } from "./webTools.ts";

/** Largest generated file Clayware pulls from Anthropic's Files API (25 MB). */
export const MAX_GENERATED_BYTES = 25 * 1024 * 1024;

/** Largest Clayware file / table CSV uploaded into the code execution sandbox (30 MB, tools-09). */
export const MAX_SANDBOX_LOAD_BYTES = 30 * 1024 * 1024;

/** Tool definition: load an existing Clayware attachment into the code execution sandbox (tools-09).
 *  Security invariant: NEVER accepts a raw Anthropic file_id — only a Clayware attachment UUID
 *  verified under the caller's JWT/RLS. */
export const LOAD_FILE_INTO_SANDBOX_TOOL: ToolDef = {
  name: "loadFileIntoSandbox",
  description:
    "Clayware に添付されているファイル（Excel / CSV / JSON / テキスト / PDF / 画像、30MB まで）を code_execution のサンドボックスに載せる。大きなファイルを文脈に流さずに Python で直接集計・加工できる。listFiles / searchFiles の id（UUID）を渡す。",
  input_schema: {
    type: "object",
    properties: {
      id: { type: "string", description: "Clayware の添付ファイル UUID（listFiles / searchFiles の id）" },
    },
    required: ["id"],
    additionalProperties: false,
  },
};

/** Tool definition: export a Clayware Table as CSV into the code execution sandbox (tools-09). */
export const LOAD_TABLE_INTO_SANDBOX_TOOL: ToolDef = {
  name: "loadTableIntoSandbox",
  description:
    "Clayware の Table（tableData で一覧した tableId）の全行を CSV として code_execution のサンドボックスに載せる。大きな表を文脈に流さずに pandas 等で集計・分析できる。",
  input_schema: {
    type: "object",
    properties: {
      tableId: { type: "string", description: "Table の UUID（tableData list の id）" },
    },
    required: ["tableId"],
    additionalProperties: false,
  },
};

/** Pure (tools-09). Builds RFC 4180 CSV text from table columns and rows. */
export function tableRowsToCsv(
  columns: readonly { id: string; name: string }[],
  rows: readonly { cells: Record<string, unknown> }[],
): string {
  const escape = (v: unknown): string => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map((c) => escape(c.name)).join(",");
  const lines = rows.map((r) => columns.map((c) => escape(r.cells[c.id])).join(","));
  return [header, ...lines].join("\n");
}

/** Pure (tools-09). Builds container_upload blocks for validated Anthropic file_ids. */
export function sandboxUploadBlocksFor(fileIds: readonly string[]): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const id of fileIds) {
    if (!/^file_[A-Za-z0-9]+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ type: "container_upload", file_id: id });
  }
  return out;
}

/**
 * Uploads bytes to Anthropic Files API (deduped by key in `sandboxFiles`) for
 * sandbox use. Reuses an already-uploaded file_id for the same key so repeated
 * requests never upload twice.
 */
export async function ensureSandboxFileUpload(args: {
  // deno-lint-ignore no-explicit-any
  client: any;
  sandboxFiles: Record<string, string>;
  key: string;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<{ fileId: string; reused: boolean } | { error: string }> {
  const existing = args.sandboxFiles[args.key];
  if (existing && /^file_[A-Za-z0-9]+$/.test(existing)) {
    return { fileId: existing, reused: true };
  }
  if (args.bytes.byteLength > MAX_SANDBOX_LOAD_BYTES) {
    return { error: `ファイル「${args.filename}」が大きすぎます（上限 30 MB）。` };
  }
  try {
    const copy = new Uint8Array(args.bytes.byteLength);
    copy.set(args.bytes);
    const file = new File([copy.buffer], args.filename, { type: args.mimeType || "application/octet-stream" });
    const uploaded = await args.client.beta.files.upload({ file });
    const fileId = typeof uploaded?.id === "string" ? uploaded.id : "";
    if (!/^file_[A-Za-z0-9]+$/.test(fileId)) {
      return { error: "サンドボックスへのアップロード結果に file_id が含まれていませんでした。" };
    }
    args.sandboxFiles[args.key] = fileId;
    return { fileId, reused: false };
  } catch (e) {
    return { error: `サンドボックスへのアップロードに失敗しました: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export interface GeneratedFileSource {
  read(fileName: string): Promise<{ bytes: Uint8Array; name: string; mime: string } | { error: string }>;
}

/** Tool definition for Element runs (owner is fixed to the run's own Element). */
export const RUN_SAVE_GENERATED_FILE_TOOL: ToolDef = {
  name: "saveGeneratedFile",
  description:
    "code_execution（Python / Bash）で $OUTPUT_DIR に書き出したファイル（グラフ画像・PDF・Excel・CSV・PPTX など）を、この Element の添付ファイルとして保存する。保存するまで人には見えない。$OUTPUT_DIR に書いたファイル名を file に渡す。",
  input_schema: {
    type: "object",
    properties: {
      file: { type: "string", description: "$OUTPUT_DIR に書き出したファイル名（例: chart.png, report.xlsx）" },
      name: { type: "string", description: "保存するファイル名（省略時は file の名前）" },
    },
    required: ["file"],
    additionalProperties: false,
  },
};

/**
 * Creates a GeneratedFileSource backed by Anthropic's Files API, restricted
 * strictly to file_ids that appeared in this run's own `conversationFileIds`.
 */
export function makeGeneratedFileSource(args: {
  // deno-lint-ignore no-explicit-any
  client: any;
  getMessages: () => unknown;
  mimeForName?: (name: string) => string;
}): GeneratedFileSource {
  return {
    async read(fileName: string) {
      const want = fileName.trim().split("/").pop() ?? "";
      if (!want) return { error: "file name is required" };
      const ids = conversationFileIds(args.getMessages()).reverse();
      if (ids.length === 0) {
        return { error: "この実行の code_execution が作成したファイルが見つかりません。$OUTPUT_DIR に書き出してから呼んでください。" };
      }
      for (const id of ids) {
        try {
          const meta = await args.client.beta.files.retrieveMetadata(id);
          const metaName = typeof meta?.filename === "string" ? meta.filename.split("/").pop() : "";
          if (metaName !== want && id !== want) continue;
          const size = typeof meta?.size_bytes === "number" ? meta.size_bytes : 0;
          if (size > MAX_GENERATED_BYTES) {
            return { error: `ファイル「${want}」が大きすぎます（上限 25 MB）。` };
          }
          const resp = await args.client.beta.files.download(id);
          const bytes = new Uint8Array(await resp.arrayBuffer());
          if (bytes.byteLength > MAX_GENERATED_BYTES) {
            return { error: `ファイル「${want}」が大きすぎます（上限 25 MB）。` };
          }
          const finalName = metaName || want;
          const mime = (typeof meta?.mime_type === "string" && meta.mime_type)
            ? meta.mime_type
            : (args.mimeForName?.(finalName) ?? "application/octet-stream");
          return { bytes, name: finalName, mime };
        } catch {
          // Try next matching file id in this run's history
        }
      }
      return { error: `この実行で作られたファイルの中に「${want}」が見つかりません。$OUTPUT_DIR に保存した名前を確認してください。` };
    },
  };
}
