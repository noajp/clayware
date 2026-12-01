// Turns exported files into Items. Each importer knows one real export
// format: a Slack workspace export, a log kept as CSV (inquiries, claims,
// tickets), a check log kept as CSV (a supervisor's remarks, review
// comments; GitHub review comments as JSON too), Markdown/text documents,
// and .eml mail. Nothing here assumes the team writes software.

import { hashId } from "./text";
import type { Item, Source, SourceKind } from "./types";

export interface InputFile {
  /** Path relative to the upload root, e.g. "slack/kikan-ops/2025-02-28.json". */
  path: string;
  content: string;
}

export interface ImportResult {
  sources: Source[];
  items: Item[];
  skipped: string[];
}

interface SlackUser {
  id: string;
  real_name?: string;
  name?: string;
  profile?: { real_name?: string; title?: string };
}

interface SlackMessage {
  type?: string;
  subtype?: string;
  user?: string;
  text?: string;
  ts: string;
  thread_ts?: string;
}

interface PrComment {
  pull_request_number?: number;
  pull_request_url?: string;
  pull_request_title?: string;
  user?: { login?: string };
  body?: string;
  path?: string;
  created_at?: string;
}

const baseName = (p: string) => p.split("/").pop() ?? p;
const dirName = (p: string) => {
  const parts = p.split("/");
  return parts.length > 1 ? parts[parts.length - 2] : "";
};
const stripBom = (s: string) => s.replace(/^﻿/, "");

function tryJson(content: string): unknown {
  try {
    return JSON.parse(stripBom(content));
  } catch {
    return undefined;
  }
}

function isSlackMessages(v: unknown): v is SlackMessage[] {
  return Array.isArray(v) && v.length > 0 && v.every((m) => m && typeof m === "object" && "ts" in m && ("text" in m || "type" in m));
}

function isPrComments(v: unknown): v is PrComment[] {
  return Array.isArray(v) && v.length > 0 && v.every((m) => m && typeof m === "object" && "body" in m && ("pull_request_number" in m || "pull_request_url" in m));
}

function isSlackUsers(v: unknown): v is SlackUser[] {
  return Array.isArray(v) && v.length > 0 && v.every((m) => m && typeof m === "object" && "id" in m && ("real_name" in m || "profile" in m));
}

/** RFC 4180 CSV with quoted fields, CRLF and a BOM. */
export function parseCsv(content: string): string[][] {
  const s = stripBom(content);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const pick = (header: string[], names: string[]) => header.findIndex((h) => names.some((n) => h.trim().toLowerCase() === n.toLowerCase()));

function toIso(date: string | undefined): string {
  if (!date) return new Date(0).toISOString();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? new Date(`${date.trim()}T09:00:00+09:00`) : new Date(date);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

function newSource(kind: SourceKind, name: string, now: string): Source {
  return { id: `src_${hashId(`${kind}:${name}`)}`, kind, name, importedAt: now, itemCount: 0 };
}

export function importFiles(files: InputFile[], now = new Date().toISOString()): ImportResult {
  const sources = new Map<string, Source>();
  const items: Item[] = [];
  const skipped: string[] = [];
  const users = new Map<string, { name: string; role?: string }>();

  // Users first, so every Slack message gets a name.
  for (const f of files) {
    const v = baseName(f.path) === "users.json" ? tryJson(f.content) : undefined;
    if (isSlackUsers(v)) {
      for (const u of v) users.set(u.id, { name: u.profile?.real_name || u.real_name || u.name || u.id, role: u.profile?.title || undefined });
    }
  }

  const source = (kind: SourceKind, name: string) => {
    const key = `${kind}:${name}`;
    let s = sources.get(key);
    if (!s) {
      s = newSource(kind, name, now);
      sources.set(key, s);
    }
    return s;
  };

  for (const f of files) {
    const name = baseName(f.path);
    const lower = name.toLowerCase();
    if (name === "users.json" || name === "channels.json" || name.startsWith(".")) continue;

    if (lower.endsWith(".json")) {
      const v = tryJson(f.content);
      if (isSlackMessages(v)) {
        const channel = dirName(f.path) || name.replace(/(_?\d{4}-\d{2}-\d{2})?\.json$/i, "");
        const src = source("slack", `#${channel}`);
        for (const m of v) {
          if (m.subtype && m.subtype !== "thread_broadcast") continue;
          if (!m.text?.trim()) continue;
          const u = m.user ? users.get(m.user) : undefined;
          const threadTs = m.thread_ts ?? m.ts;
          items.push({
            id: `it_${hashId(`${src.id}:${m.ts}`)}`,
            sourceId: src.id,
            kind: "slack",
            place: `#${channel}`,
            author: u?.name ?? m.user ?? "不明",
            authorRole: u?.role,
            date: new Date(Number(m.ts.split(".")[0]) * 1000).toISOString(),
            text: m.text,
            threadId: `${channel}:${threadTs}`,
            isRoot: !m.thread_ts || m.thread_ts === m.ts,
          });
        }
        continue;
      }
      if (isPrComments(v)) {
        const src = source("reviews", name);
        for (const c of v) {
          const num = c.pull_request_number ?? Number(c.pull_request_url?.split("/").pop());
          items.push({
            id: `it_${hashId(`${src.id}:${num}:${c.created_at}:${c.body}`)}`,
            sourceId: src.id,
            kind: "reviews",
            place: `PR #${num}`,
            author: c.user?.login ?? "不明",
            date: toIso(c.created_at),
            title: c.pull_request_title,
            text: c.body ?? "",
            threadId: `pr:${num}`,
          });
        }
        continue;
      }
      skipped.push(f.path);
      continue;
    }

    if (lower.endsWith(".csv")) {
      const rows = parseCsv(f.content);
      const [header, ...body] = rows;
      if (!header) {
        skipped.push(f.path);
        continue;
      }
      // A check log: who remarked what on which slip.
      const iRemark = pick(header, ["指摘内容", "指摘", "差し戻し理由", "コメント内容", "remark"]);
      if (iRemark >= 0) {
        const iRef = pick(header, ["伝票番号", "対象", "書類", "番号", "ref"]);
        const iBy = pick(header, ["指摘者", "確認者", "上長", "reviewer"]);
        const iDate = pick(header, ["日付", "指摘日", "date"]);
        const src = source("reviews", name);
        body.forEach((r, n) => {
          items.push({
            id: `it_${hashId(`${src.id}:${n}:${r[iRemark]}`)}`,
            sourceId: src.id,
            kind: "reviews",
            place: iRef >= 0 && r[iRef] ? r[iRef] : name,
            author: iBy >= 0 ? r[iBy] || "不明" : "不明",
            date: toIso(iDate >= 0 ? r[iDate] : undefined),
            text: r[iRemark] ?? "",
          });
        });
        continue;
      }
      const iKey = pick(header, ["キー", "key", "id", "課題キー", "issue key", "番号", "管理番号", "受付番号"]);
      const iTitle = pick(header, ["件名", "summary", "title", "タイトル"]);
      const iDesc = pick(header, ["詳細", "description", "本文", "内容"]);
      const iRes = pick(header, ["コメント", "comments", "comment", "resolution", "対応内容", "対応", "処置"]);
      const iWho = pick(header, ["担当者", "assignee", "担当", "対応者"]);
      const iCreated = pick(header, ["登録日", "created", "作成日", "受付日"]);
      const iDone = pick(header, ["完了日", "resolved", "解決日"]);
      const iKind = pick(header, ["種別", "type", "issue type", "区分"]);
      if (iTitle < 0) {
        skipped.push(f.path);
        continue;
      }
      const src = source("tickets", name);
      for (const r of body) {
        const key = iKey >= 0 ? r[iKey] : "";
        const desc = iDesc >= 0 ? r[iDesc] : "";
        const res = iRes >= 0 ? r[iRes] : "";
        items.push({
          id: `it_${hashId(`${src.id}:${key || r[iTitle]}`)}`,
          sourceId: src.id,
          kind: "tickets",
          place: key || name,
          author: iWho >= 0 ? r[iWho] || "不明" : "不明",
          date: toIso((iDone >= 0 && r[iDone]) || (iCreated >= 0 ? r[iCreated] : undefined)),
          title: [iKind >= 0 && r[iKind] ? `［${r[iKind]}］` : "", r[iTitle]].join(""),
          text: [desc, res].filter(Boolean).join("\n"),
          threadId: key ? `ticket:${key}` : undefined,
        });
      }
      continue;
    }

    if (lower.endsWith(".eml") || (lower.endsWith(".txt") && /^From:.*\n(.*\n)*?Subject:/m.test(f.content))) {
      const [head, ...rest] = f.content.replace(/\r\n/g, "\n").split(/\n\n/);
      const header = (k: string) => head.match(new RegExp(`^${k}:\\s*(.*)$`, "mi"))?.[1]?.trim();
      const src = source("mail", name);
      items.push({
        id: `it_${hashId(`${src.id}:${header("Message-ID") ?? name}`)}`,
        sourceId: src.id,
        kind: "mail",
        place: name,
        author: (header("From") ?? "不明").replace(/\s*<.*>$/, ""),
        date: toIso(header("Date")),
        title: header("Subject"),
        text: rest.join("\n\n").trim(),
      });
      continue;
    }

    if (lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt")) {
      const src = source("doc", name);
      const text = stripBom(f.content).replace(/\r\n/g, "\n");
      const written = text.match(/(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?/);
      const docDate = written
        ? toIso(`${written[1]}-${written[2].padStart(2, "0")}-${(written[3] ?? "1").padStart(2, "0")}`)
        : now;
      const docTitle =
        text.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
        (lower.endsWith(".txt") ? text.split("\n")[0].trim() : undefined) ??
        name.replace(/\.(md|markdown|txt)$/i, "");
      // One item per section ("## " in Markdown, "■" in plain-text memos);
      // a document without sections is one item.
      const parts = text.split(/^(?=##\s|■)/m);
      parts.forEach((part, idx) => {
        const heading = part.match(/^(?:##\s+|■\s*)(.+)$/m)?.[1]?.trim();
        const bodyText = part.replace(/^(#{1,6}\s+|■\s*).+$/gm, "").trim();
        if (!bodyText) return;
        items.push({
          id: `it_${hashId(`${src.id}:${idx}:${heading ?? ""}`)}`,
          sourceId: src.id,
          kind: "doc",
          place: name,
          author: "文書",
          date: docDate,
          title: heading ? `${docTitle} — ${heading}` : docTitle,
          text: bodyText,
          threadId: `doc:${src.id}`,
        });
      });
      continue;
    }

    skipped.push(f.path);
  }

  for (const it of items) {
    const s = [...sources.values()].find((x) => x.id === it.sourceId);
    if (s) s.itemCount += 1;
  }
  return { sources: [...sources.values()], items, skipped };
}
