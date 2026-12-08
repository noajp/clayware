'use client';

import {
  Archive, ArchiveRestore, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Box, BringToFront, Calendar, Check, Circle, CircleDot, Columns3, Copy, Download,
  Eye, EyeOff, FileDown, FilePlus, FileText, FileUp, Folder, FolderInput, FolderMinus, FolderPlus, GitBranch, Hash, History, Image, Link,
  ListChecks, Mail, MailOpen, MessageSquareText, Minus, NotebookText, Paperclip, Pencil, Pin, PinOff, Play, Plus, Presentation, RefreshCw, RotateCcw,
  Rows3, Save, Search, SendToBack, Settings2, Shapes, ShieldCheck, SignalHigh, SlidersHorizontal, Square, SquarePen, Star, StarOff, TableCellsMerge, TableCellsSplit, Tag, Trash2, Type, Unlink, Unplug, Upload,
  User, UserMinus, Users, Waypoints, X, type LucideIcon,
} from 'lucide-react';
import { Bot } from './glyphs';

// The icon of every action in a menu. An action has one, the same in every
// menu that offers it: thin lines at one size and weight, so a menu reads as a
// column of names. (The app's own solid marks are for things — a row, a tab.)

const ICONS = {
  back: SendToBack, ellipse: Circle, front: BringToFront, image: Image, line: Minus, rect: Square, save: Save, text: Type,
  add: Plus, addExisting: Search, approve: ShieldCheck, archive: Archive, assignee: User, attach: Paperclip, check: Check, clear: X,
  copy: Copy, delete: Trash2, dependency: Waypoints, disconnect: Unplug, document: FileText, download: Download, due: Calendar,
  duplicate: Copy, edit: Pencil, export: FileDown, folder: Folder, hide: EyeOff, history: History, import: FileUp, members: Users, insertColumn: Columns3,
  insertRow: Rows3, down: ArrowDown, label: Tag, left: ArrowLeft, link: Link, merge: TableCellsMerge, markRead: MailOpen, markUnread: Mail, move: FolderInput, moveOut: FolderMinus, multiHome: GitBranch,
  newChat: SquarePen, newFolder: FolderPlus, newPage: FilePlus, notebook: NotebookText, object: Box, pin: Pin, prefix: Hash, priority: SignalHigh,
  properties: SlidersHorizontal, rename: Pencil, reset: RotateCcw, restore: ArchiveRestore, review: ListChecks, right: ArrowRight,
  settings: Settings2, show: Eye, slide: Presentation, split: TableCellsSplit, sortAsc: ArrowUp, sortDesc: ArrowDown, star: Star, status: CircleDot, talk: MessageSquareText,
  try: Play, type: Shapes, unassign: UserMinus, unlink: Unlink, unpin: PinOff, unstar: StarOff, up: ArrowUp, update: RefreshCw, upload: Upload,
} satisfies Record<string, LucideIcon>;

/** 'clay': what hands something to Clay, drawn as Clay is everywhere. */
export type MenuIconName = keyof typeof ICONS | 'clay';

export function MenuIcon({ name }: { name: MenuIconName }) {
  if (name === 'clay') return <Bot size={15} className="size-[15px]" />;
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" strokeWidth={1.6} className="size-[15px] text-foreground/75" />;
}
