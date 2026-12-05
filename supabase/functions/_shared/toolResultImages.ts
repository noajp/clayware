// Pictures a tool returns (readFile on an image: boardTools' ToolResult
// .images) or a person attaches, carried into Clayware's Messages API turns.
//
// Append-only transcript discipline (tools-15): replacing images with text
// placeholders on save mutates history between slices, invalidating prompt
// cache and breaking preserved thinking blocks. Instead, base64 image bytes
// are stored in Clayware Storage keyed by content hash (sha256) and kept in
// agent_runs.transcript as compact `{ type: "clay_image_ref", media_type,
// storage_path, sha256 }` blocks. Before every model call, refs are hydrated
// back to the exact same base64 bytes (verified by sha256) so wire messages
// remain byte-identical across slices.

import type { Block, Msg } from "./agentLoop.ts";

export interface ToolImage { mimeType: string; data: string }

export type ToolResultBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } | { type: "file"; file_id: string } }
  | { type: "document"; source: { type: "file"; file_id: string }; title?: string };

/** Compact transcript reference to an image stored in Clayware Storage. */
export interface StoredImageRef {
  type: "clay_image_ref";
  media_type: string;
  storage_path: string;
  sha256: string;
}

/** Attachment-backed image placeholder (run-file-blocks): rehydrated directly
 *  from the immutable attachment row under the caller's RLS, avoiding Files API
 *  retention while preserving byte-identical base64 across slices. */
export interface AttachmentImageRef {
  type: "clay_attachment_image_ref";
  attachment_id: string;
  media_type: string;
}

/** Injectable storage seam for externalizing and hydrating transcript images. */
export interface TranscriptImageStore {
  put(path: string, bytes: Uint8Array, contentType: string): Promise<boolean>;
  get(path: string): Promise<Uint8Array | null>;
}

/** Structural subset of SupabaseClient needed for transcript image storage. */
export interface StorageAdminLike {
  storage: {
    from(bucket: string): {
      upload(path: string, body: Uint8Array, opts?: { contentType?: string; upsert?: boolean }): Promise<{ error: unknown }>;
      download(path: string): Promise<{ data: Blob | null; error: unknown }>;
    };
  };
}

export const TRANSCRIPT_IMAGE_BUCKET = "element-files";

/** The image types the Messages API accepts. */
const ACCEPTED = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

export const IMAGES_NOT_PASSED = (n: number) =>
  `（画像 ${n} 枚は、このモデルには渡せませんでした。画像の中身は見ていません。中身について答えるときは、見ていないことを伝えてください。）`;

export const ATTACHED_IMAGE_PLACEHOLDER = (mediaType: string) =>
  `[添付された画像 ${mediaType} — この発言のときに見たもの。経過の保存では外しました]`;

export const IMAGE_PLACEHOLDER = (mediaType: string) =>
  `[画像 ${mediaType} — 経過の保存では外しました。もう一度見るには readFile を呼んでください]`;

/** Pure. Encodes bytes to standard base64 in chunks. */
export function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Pure. Decodes standard base64 to bytes. */
export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Pure. Lowercase hex SHA-256 digest of raw bytes. */
export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Storage adapter backed by a Supabase service-role client. */
export function supabaseImageStore(
  admin: StorageAdminLike,
  bucket: string = TRANSCRIPT_IMAGE_BUCKET,
): TranscriptImageStore {
  return {
    async put(path, bytes, contentType) {
      const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
      return !error;
    },
    async get(path) {
      const { data, error } = await admin.storage.from(bucket).download(path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
  };
}

/**
 * Pure. A tool_result's content: the text alone when there are no
 * pictures; text then one image block per picture when the model takes
 * them; otherwise the text with a line saying how many were not passed.
 * A picture of a type the API does not accept is counted as not passed.
 */
export function toolResultContent(text: string, images: ToolImage[] | undefined, acceptsImages: boolean): string | ToolResultBlock[] {
  const all = (images ?? []).filter((i) => i && typeof i.data === "string" && i.data.length > 0);
  if (all.length === 0) return text;
  const usable = acceptsImages ? all.filter((i) => ACCEPTED.has(i.mimeType)) : [];
  const dropped = all.length - usable.length;
  const body = dropped > 0 ? `${text}\n${IMAGES_NOT_PASSED(dropped)}` : text;
  if (usable.length === 0) return body;
  return [
    { type: "text", text: body },
    ...usable.map((i): ToolResultBlock => ({ type: "image", source: { type: "base64", media_type: i.mimeType, data: i.data } })),
  ];
}

/** Pure. The text of a tool_result's content, whichever form it has. */
export function toolResultText(content: string | ToolResultBlock[] | Block[]): string {
  if (typeof content === "string") return content;
  return (content as { type: string; text?: unknown }[])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string).join("\n");
}

function isBase64ImageBlock(b: unknown): b is { type: "image"; source: { type: "base64"; media_type: string; data: string } } {
  if (!b || typeof b !== "object") return false;
  const o = b as { type?: unknown; source?: { type?: unknown; media_type?: unknown; data?: unknown } };
  return o.type === "image"
    && o.source?.type === "base64"
    && typeof o.source.media_type === "string"
    && typeof o.source.data === "string"
    && o.source.data.length > 0;
}

function isStoredImageRef(b: unknown): b is StoredImageRef {
  if (!b || typeof b !== "object") return false;
  const o = b as Record<string, unknown>;
  return o.type === "clay_image_ref"
    && typeof o.media_type === "string"
    && typeof o.storage_path === "string"
    && typeof o.sha256 === "string";
}

function safeScopeSegment(scope: string): string {
  const clean = scope.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return clean || "global";
}

async function externalizeImageBlock(
  block: { type: "image"; source: { type: "base64"; media_type: string; data: string } },
  store: TranscriptImageStore,
  scope: string,
  uploaded: Set<string>,
  attached: boolean,
): Promise<Block> {
  const mediaType = block.source.media_type || "image/png";
  try {
    const bytes = decodeBase64(block.source.data);
    const sha256 = await sha256HexBytes(bytes);
    const ext = EXT_BY_MIME[mediaType.toLowerCase()] ?? "bin";
    const storagePath = `transcript-images/${safeScopeSegment(scope)}/${sha256}.${ext}`;
    if (!uploaded.has(storagePath)) {
      const ok = await store.put(storagePath, bytes, mediaType).catch(() => false);
      if (!ok) {
        return { type: "text", text: attached ? ATTACHED_IMAGE_PLACEHOLDER(mediaType) : IMAGE_PLACEHOLDER(mediaType) };
      }
      uploaded.add(storagePath);
    }
    return {
      type: "clay_image_ref",
      media_type: mediaType,
      storage_path: storagePath,
      sha256,
    } as unknown as Block;
  } catch {
    return { type: "text", text: attached ? ATTACHED_IMAGE_PLACEHOLDER(mediaType) : IMAGE_PLACEHOLDER(mediaType) };
  }
}

async function hydrateImageRef(
  ref: StoredImageRef,
  store: TranscriptImageStore,
  cache: Map<string, string | null>,
  attached: boolean,
): Promise<Block> {
  let b64 = cache.get(ref.storage_path);
  if (b64 === undefined) {
    try {
      const bytes = await store.get(ref.storage_path);
      if (bytes && (await sha256HexBytes(bytes)) === ref.sha256) {
        b64 = encodeBase64(bytes);
      } else {
        b64 = null;
      }
    } catch {
      b64 = null;
    }
    cache.set(ref.storage_path, b64);
  }
  if (!b64) {
    return { type: "text", text: attached ? ATTACHED_IMAGE_PLACEHOLDER(ref.media_type) : IMAGE_PLACEHOLDER(ref.media_type) };
  }
  return {
    type: "image",
    source: { type: "base64", media_type: ref.media_type, data: b64 },
  };
}

/** Pure. True when any message carries a stored image ref needing hydration. */
export function hasStoredImageRefs(messages: readonly Msg[]): boolean {
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (isStoredImageRef(b)) return true;
      const rawContent = (b as { content?: unknown }).content;
      if (b.type === "tool_result" && Array.isArray(rawContent)) {
        for (const inner of rawContent) {
          if (isStoredImageRef(inner)) return true;
        }
      }
    }
  }
  return false;
}

async function externalizeToolResult<T extends object>(
  r: T,
  store: TranscriptImageStore,
  scope: string,
  uploaded: Set<string>,
): Promise<T> {
  const raw = (r as { content?: unknown }).content;
  if (!Array.isArray(raw)) return r;
  if (!raw.some(isBase64ImageBlock)) return r;
  const content = await Promise.all(raw.map((x) =>
    isBase64ImageBlock(x) ? externalizeImageBlock(x, store, scope, uploaded, false) : Promise.resolve(x)
  ));
  return { ...r, content };
}

async function hydrateToolResult<T extends object>(
  r: T,
  store: TranscriptImageStore,
  cache: Map<string, string | null>,
): Promise<T> {
  const raw = (r as { content?: unknown }).content;
  if (!Array.isArray(raw)) return r;
  if (!raw.some(isStoredImageRef)) return r;
  const content = await Promise.all(raw.map((x) =>
    isStoredImageRef(x) ? hydrateImageRef(x, store, cache, false) : Promise.resolve(x)
  ));
  return { ...r, content };
}

/**
 * Externalizes base64 images (both user-attached and inside tool_results) to
 * Clayware Storage keyed by sha256 so transcripts stay small AND append-only
 * when hydrated back to exact bytes on subsequent slices (tools-15).
 * Never mutates the input messages.
 */
export async function externalizeTranscriptImages(
  messages: Msg[],
  store: TranscriptImageStore,
  scope: string,
): Promise<Msg[]> {
  const uploaded = new Set<string>();
  return await Promise.all(messages.map(async (m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = await Promise.all(m.content.map(async (b) => {
      if (isBase64ImageBlock(b)) {
        changed = true;
        return await externalizeImageBlock(b, store, scope, uploaded, true);
      }
      if (b.type === "tool_result") {
        const next = await externalizeToolResult(b, store, scope, uploaded);
        if (next !== b) changed = true;
        return next;
      }
      return b;
    }));
    return changed ? { ...m, content } : m;
  }));
}

/**
 * Externalizes images carried inside a pending approval's partial/results.
 */
export async function externalizePendingImages<P extends { partial?: object[]; results?: object[] }>(
  p: P,
  store: TranscriptImageStore,
  scope: string,
): Promise<P> {
  const uploaded = new Set<string>();
  const partial = Array.isArray(p.partial)
    ? await Promise.all(p.partial.map((x) => externalizeToolResult(x, store, scope, uploaded)))
    : p.partial;
  const results = Array.isArray(p.results)
    ? await Promise.all(p.results.map((x) => externalizeToolResult(x, store, scope, uploaded)))
    : p.results;
  return { ...p, ...(partial !== undefined ? { partial } : {}), ...(results !== undefined ? { results } : {}) };
}

/**
 * Hydrates stored image references back into exact base64 image blocks before
 * calling the model. Verifies sha256 integrity on every read. No-op when no
 * stored refs exist. Never mutates input messages.
 */
export async function hydrateTranscriptImages(
  messages: Msg[],
  store: TranscriptImageStore,
): Promise<Msg[]> {
  if (!hasStoredImageRefs(messages)) return messages;
  const cache = new Map<string, string | null>();
  return await Promise.all(messages.map(async (m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = await Promise.all(m.content.map(async (b) => {
      if (isStoredImageRef(b)) {
        changed = true;
        return await hydrateImageRef(b, store, cache, true);
      }
      if (b.type === "tool_result") {
        const next = await hydrateToolResult(b, store, cache);
        if (next !== b) changed = true;
        return next;
      }
      return b;
    }));
    return changed ? { ...m, content } : m;
  }));
}

/** Hydrates stored image refs inside a saved pending approval. */
export async function hydratePendingImages<P extends { partial?: object[]; results?: object[] }>(
  p: P,
  store: TranscriptImageStore,
): Promise<P> {
  const cache = new Map<string, string | null>();
  const partial = Array.isArray(p.partial)
    ? await Promise.all(p.partial.map((x) => hydrateToolResult(x, store, cache)))
    : p.partial;
  const results = Array.isArray(p.results)
    ? await Promise.all(p.results.map((x) => hydrateToolResult(x, store, cache)))
    : p.results;
  return { ...p, ...(partial !== undefined ? { partial } : {}), ...(results !== undefined ? { results } : {}) };
}

/** Pure. One tool_result with each base64 image block replaced by its placeholder;
 *  file_id-backed image/document blocks (run-file-blocks) are kept untouched. */
function withoutImages<T extends object>(r: T): T {
  const raw = (r as { content?: unknown }).content;
  if (!Array.isArray(raw)) return r;
  const inner = raw as { type: string; source?: { type?: unknown; media_type?: unknown } }[];
  if (!inner.some((x) => x.type === "image" && x.source?.type !== "file")) return r;
  return {
    ...r,
    content: inner.map((x) => x.type === "image" && x.source?.type !== "file"
      ? { type: "text", text: IMAGE_PLACEHOLDER(typeof x.source?.media_type === "string" ? x.source.media_type : "image") }
      : x),
  };
}

/**
 * Pure. Legacy fallback: replaces each base64 image block with a text
 * placeholder when no storage adapter is available. File-reference image blocks
 * (`source.type === "file"`) stay untouched.
 */
export function stripToolResultImages(messages: Msg[]): Msg[] {
  return messages.map((m) => {
    if (m.role !== "user" || !Array.isArray(m.content)) return m;
    let changed = false;
    const content = m.content.map((b) => {
      if (b.type === "image" && (b as { source?: { type?: unknown } }).source?.type !== "file") {
        changed = true;
        const media = (b as { source?: { media_type?: unknown } }).source?.media_type;
        return { type: "text", text: ATTACHED_IMAGE_PLACEHOLDER(typeof media === "string" ? media : "image") };
      }
      if (b.type !== "tool_result") return b;
      const next = withoutImages(b);
      if (next !== b) changed = true;
      return next;
    });
    return changed ? { ...m, content } : m;
  });
}

/**
 * Pure (run-file-blocks). Rehydrates `clay_attachment_image_ref` blocks back
 * into exact base64 image blocks using `fetchBytes(attachmentId)` (caller's RLS).
 * If an attachment was deleted or access was lost, falls back cleanly to
 * `IMAGE_PLACEHOLDER` and records its id in `missing`.
 */
export async function rehydrateAttachmentImages(
  messages: Msg[],
  fetchBytes: (attachmentId: string) => Promise<Uint8Array | null>,
): Promise<{ messages: Msg[]; missing: string[] }> {
  const missing: string[] = [];
  const cache = new Map<string, string | null>();
  const resolveRef = async (ref: AttachmentImageRef) => {
    if (!cache.has(ref.attachment_id)) {
      const bytes = await fetchBytes(ref.attachment_id).catch(() => null);
      cache.set(ref.attachment_id, bytes ? encodeBase64(bytes) : null);
    }
    const b64 = cache.get(ref.attachment_id);
    if (!b64) {
      if (!missing.includes(ref.attachment_id)) missing.push(ref.attachment_id);
      return { type: "text", text: IMAGE_PLACEHOLDER(ref.media_type) };
    }
    return { type: "image", source: { type: "base64", media_type: ref.media_type, data: b64 } };
  };

  const out: Msg[] = [];
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.content)) {
      out.push(m);
      continue;
    }
    let msgChanged = false;
    const content = await Promise.all(m.content.map(async (b) => {
      if (b && typeof b === "object" && b.type === "clay_attachment_image_ref") {
        msgChanged = true;
        return await resolveRef(b as unknown as AttachmentImageRef);
      }
      if (b && typeof b === "object" && b.type === "tool_result" && Array.isArray((b as { content?: unknown }).content)) {
        const inner = (b as unknown as { content: unknown[] }).content;
        if (!inner.some((x) => x && typeof x === "object" && (x as { type?: unknown }).type === "clay_attachment_image_ref")) {
          return b;
        }
        msgChanged = true;
        const nextInner = await Promise.all(inner.map(async (x) => {
          if (x && typeof x === "object" && (x as { type?: unknown }).type === "clay_attachment_image_ref") {
            return await resolveRef(x as AttachmentImageRef);
          }
          return x;
        }));
        return { ...b, content: nextInner };
      }
      return b;
    }));
    out.push(msgChanged ? { ...m, content } : m);
  }
  return { messages: out, missing };
}

/**
 * Pure. Legacy fallback for pending approval images when no storage adapter is
 * available.
 */
export function stripPendingImages<P extends { partial?: object[]; results?: object[] }>(p: P): P {
  return {
    ...p,
    ...(Array.isArray(p.partial) ? { partial: p.partial.map(withoutImages) } : {}),
    ...(Array.isArray(p.results) ? { results: p.results.map(withoutImages) } : {}),
  };
}

/** Pure. The synchronous message transformation fallback (exported for EVO-03). */
export function persistedMessages(messages: Msg[]): Msg[] {
  return stripToolResultImages(messages);
}
