// Shared generated-file tool & source for code execution outputs (run-code-execution):
// Reused by both Clay's chat driver (copilotTurn.ts / chat.ts) and Element runs
// (execute.ts) so sandbox outputs land in Clayware attachments with the same
// security rule: ONLY file_ids produced inside this run's own messages may be
// fetched from Anthropic's Files API (the API key is shared across Spaces).

import type { ToolDef } from "./boardTools.ts";
import { conversationFileIds } from "./webTools.ts";

/** Largest generated file Clayware pulls from Anthropic's Files API (25 MB). */
export const MAX_GENERATED_BYTES = 25 * 1024 * 1024;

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
