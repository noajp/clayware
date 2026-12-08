// harness-skill-format-and-import: Pure converter from SKILL.md (frontmatter +
// Markdown body) to a Clayware Harness draft. Imported skills ALWAYS start
// with `enabled: false` for owner review, carry their source URL in `# 参考資料`,
// and explicitly note any dropped executable scripts (Clayware never imports
// arbitrary local scripts into harnesses).

export interface SkillFrontmatter {
  name: string;
  description: string;
  whenToUse: string;
  body: string;
}

export interface ImportedHarnessDraft {
  name: string;
  body: string;
  enabled: false;
  sourceUrl: string | null;
  droppedScripts: string[];
}

/** Pure. Extracts simple YAML frontmatter (`name`, `description`, `when_to_use`)
 *  from a SKILL.md document, returning the remaining Markdown body. */
export function parseSkillFrontmatter(raw: string): SkillFrontmatter {
  const text = (raw ?? '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!match) {
    const h1 = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? '';
    return { name: h1, description: '', whenToUse: '', body: text.trim() };
  }
  const fm = match[1];
  const body = match[2].trim();
  const field = (key: string): string => {
    const re = new RegExp(`^${key}\\s*:\\s*(.+)$`, 'im');
    const m = re.exec(fm);
    if (!m) return '';
    return m[1].trim().replace(/^['"]|['"]$/g, '');
  };
  const name = field('name') || /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || '';
  const description = field('description');
  const whenToUse = field('when_to_use') || field('whenToUse');
  return { name, description, whenToUse, body };
}

/** Pure. Converts a SKILL.md document into a Clayware Harness Markdown draft
 *  with `# 目的`, optional `# 使う場面`, `# 進め方`, and `# 参考資料`. */
export function skillToHarness(
  raw: string,
  opts: { sourceUrl?: string | null; droppedScripts?: readonly string[]; fallbackName?: string } = {},
): ImportedHarnessDraft {
  const parsed = parseSkillFrontmatter(raw);
  const name = (parsed.name || opts.fallbackName || 'Imported skill').trim().slice(0, 120);
  const sourceUrl = opts.sourceUrl?.trim() || null;
  const droppedScripts = (opts.droppedScripts ?? []).map((s) => s.trim()).filter(Boolean);

  const sections: string[] = [];
  const goalLine = parsed.description || `${name} の手順に従って作業を進める。`;
  sections.push(`# 目的\n${goalLine}`);

  if (parsed.whenToUse) {
    sections.push(`# 使う場面\n${parsed.whenToUse}`);
  } else if (parsed.description) {
    sections.push(`# 使う場面\n${parsed.description}`);
  }

  const procedureBody = parsed.body || `${name} の内容を確認して実行する。`;
  sections.push(`# 進め方\n${procedureBody}`);

  const refLines: string[] = [];
  if (sourceUrl) refLines.push(`- 取り込み元: ${sourceUrl}`);
  if (droppedScripts.length > 0) {
    refLines.push(`- セキュリティ上の理由により次のスクリプトファイルは取り込みませんでした: ${droppedScripts.join(', ')}`);
  }
  if (refLines.length > 0) {
    sections.push(`# 参考資料\n${refLines.join('\n')}`);
  }

  return {
    name,
    body: sections.join('\n\n'),
    enabled: false,
    sourceUrl,
    droppedScripts,
  };
}
