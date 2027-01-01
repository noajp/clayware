import type { CopilotAttachment } from './useClaywareCopilot';

// Files the AI can read: PDF goes to the model as itself (base64);
// pictures (PNG, JPEG, GIF, WebP) as themselves, so it sees them; Markdown,
// text, CSV / TSV and JSON as their text; Word, Excel and PowerPoint as the
// text the preview's own readers take out of them (fileText). The limits
// match the engine's (_shared/attachments.ts), so a file it would refuse is
// refused here first.

export const ATTACH_ACCEPT = [
  '.pdf', '.md', '.markdown', '.txt', '.csv', '.tsv', '.json', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.docx', '.xlsx', '.pptx',
  'application/pdf', 'text/markdown', 'text/plain', 'text/csv', 'application/json', 'image/png', 'image/jpeg', 'image/gif', 'image/webp',
].join(',');
export const MAX_FILES = 5;
export const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** The model takes about 5 MB of picture after base64: 3.75 MB as the file is (the engine's MAX_IMAGE_BASE64). */
export const MAX_IMAGE_BYTES = 3_750_000;
const MAX_OFFICE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARS = 400_000;

export type AttachKind = 'pdf' | 'text' | 'image' | 'office';

const IMAGE_MIME: Record<string, CopilotAttachment['mediaType']> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** What a file is, from its type or (browsers often leave .md untyped) its name. */
export function attachKind(name: string, type: string): AttachKind | null {
  const lower = name.toLowerCase();
  const ext = lower.split('.').pop() ?? '';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if ((Object.values(IMAGE_MIME) as string[]).includes(type) || ext in IMAGE_MIME) return 'image';
  if (['docx', 'xlsx', 'pptx'].includes(ext)) return 'office';
  if (['text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values', 'application/json'].includes(type)
    || ['md', 'markdown', 'txt', 'csv', 'tsv', 'json'].includes(ext)) return 'text';
  return null;
}

/** The type a text file is sent as (the engine reads each the same way). */
function textMime(name: string): CopilotAttachment['mediaType'] {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return ext === 'csv' ? 'text/csv' : ext === 'tsv' ? 'text/tab-separated-values' : ext === 'json' ? 'application/json' : ext === 'md' || ext === 'markdown' ? 'text/markdown' : 'text/plain';
}

export class AttachError extends Error {
  constructor(readonly reason: 'type' | 'size', readonly fileName: string) {
    super(reason === 'type' ? `${fileName}: unsupported` : `${fileName}: too large`);
    this.name = 'AttachError';
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/** Reads a picked or dropped file into an attachment, or throws AttachError. */
export async function readAttachment(file: File): Promise<CopilotAttachment> {
  const kind = attachKind(file.name, file.type);
  if (!kind) throw new AttachError('type', file.name);
  if (kind === 'pdf' || kind === 'image') {
    if (file.size > (kind === 'pdf' ? MAX_PDF_BYTES : MAX_IMAGE_BYTES)) throw new AttachError('size', file.name);
    const url = await readAsDataUrl(file);
    const mediaType: CopilotAttachment['mediaType'] = kind === 'pdf' ? 'application/pdf' : (IMAGE_MIME[file.name.toLowerCase().split('.').pop() ?? ''] ?? IMAGE_MIME[file.type.split('/')[1] ?? ''] ?? 'image/png');
    return { name: file.name, mediaType, data: url.slice(url.indexOf(',') + 1) };
  }
  if (kind === 'office') {
    if (file.size > MAX_OFFICE_BYTES) throw new AttachError('size', file.name);
    // Loaded on demand: the readers are large and most messages carry no Office file.
    const { fileText } = await import('@/Function/office/fileText');
    const text = await fileText(await file.arrayBuffer(), file.name, file.type || null);
    if (!text) throw new AttachError('type', file.name);
    if (text.length > MAX_TEXT_CHARS) throw new AttachError('size', file.name);
    return { name: file.name, mediaType: 'text/plain', data: text };
  }
  const text = await file.text();
  if (text.length > MAX_TEXT_CHARS) throw new AttachError('size', file.name);
  return { name: file.name, mediaType: textMime(file.name), data: text };
}

/** The step a tool call is taking, in words a person reads: reading, creating,
 *  changing or deleting. */
export function toolVerb(name: string, input?: Record<string, unknown>): 'Reading' | 'Creating' | 'Updating' | 'Deleting' {
  const action = typeof input?.action === 'string' ? input.action : '';
  const word = `${name} ${action}`;
  if (/delete|remove/i.test(word)) return 'Deleting';
  // startElementRuns makes runs: it reads as a creation, not a read.
  if (/create|add|insert|^(start|save|write)/i.test(word)) return 'Creating';
  if (/^(list|get|find|analyze)|\b(list|get|campaigns|query)\b/i.test(word)) return 'Reading';
  if (/update|set|toggle|move|link|patch|place/i.test(word)) return 'Updating';
  return 'Reading';
}
