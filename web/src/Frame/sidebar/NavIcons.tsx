'use client';

import {
  GalleryHorizontal,
  Grid2x2,
  Settings,
  Bell,
  ChartNoAxesColumn,
  GuidingStar,
  FolderLine,
  CompassRose,
  Users,
  AiGraph,
  Zap,
  ActivityCheck,
  Tiers,
  NoteDots,
} from '@/ui/icons';
import { ObjectIcon, ElementIcon, FilesIcon } from '@/Function/shared/conceptIcons';

// ── Nav / tab / item icons ───────────────────────────────────────────────
// Clayware's own glyphs (ui/icons): solid shapes on a 16-unit grid, the same
// family as every other icon in the app.
//
// The Execution units (Object / Element) don't redeclare their glyph
// here — they re-export the canonical concept icons from conceptIcons.tsx so
// the concept↔icon pairing lives in exactly one place.
export const NavTableIcon = ({ size = 20 }: { size?: number }) => <Grid2x2 size={size} strokeWidth={2} />;
export const NavSlidesIcon = ({ size = 20 }: { size?: number }) => <GalleryHorizontal size={size} strokeWidth={2} />;
export const NavObjectsIcon = ObjectIcon;
export const NavSettingsIcon = ({ size = 20 }: { size?: number }) => <Settings size={size} strokeWidth={2} />;
export const NavMyTasksIcon = ElementIcon;
export const NavInboxIcon = ({ size = 20 }: { size?: number }) => <Bell size={size} strokeWidth={2} />;
// Notebook: three dots with their lines in a rounded box, like Activity.
export const NavNoteIcon = ({ size = 20 }: { size?: number }) => <NoteDots size={size} />;
// A Sustainment's mark: layers in line, narrowing downward.
export const NavSustainmentIcon = ({ size = 16, className }: { size?: number; className?: string }) => (
  <Tiers size={size} strokeWidth={2} className={className} />
);
// Activity — the work, from the Visions down to the Elements: a ticked box.
export const NavActivityIcon = ({ size = 20 }: { size?: number }) => <ActivityCheck size={size} />;
// A Portfolio's mark: a folder, drawn as its outline — it holds Portfolios
// and Objects.
// The folder is drawn smaller than the Vision star, the Object box and the
// Element mark at the same size (13.8px against 15.6px), so wherever it
// stands — sidebar, lists, Properties, Clay's folders — it is drawn an
// eighth larger. A scale, not a size: an icon slot is fixed and would shrink
// a larger glyph, and the layout does not move.
export const FOLDER_SCALE = 'scale-[1.125]';
export const NavStrategyIcon = ({ size = 20, className }: { size?: number; className?: string }) => (
  <FolderLine size={size} className={`${FOLDER_SCALE} ${className ?? ''}`} />
);
export const NavWorkloadIcon = ({ size = 20 }: { size?: number }) => <ChartNoAxesColumn size={size} strokeWidth={2} />;
export const NavTeamsIcon = ({ size = 20 }: { size?: number }) => <Users size={size} />;
// Automation — what runs on its own.
export const NavAutomationIcon = ({ size = 20 }: { size?: number }) => <Zap size={size} strokeWidth={2} />;
// The Workspace mode's mark (command palette, mode metadata).
export const NavStrategyModeIcon = ({ size = 20 }: { size?: number }) => <CompassRose size={size} />;
// A Vision in the sidebar: always the guiding star over the horizon, whatever
// icon the Vision's own page shows, so the sidebar reads the same everywhere.
export const NavVisionIcon = ({ size = 16 }: { size?: number }) => <GuidingStar size={size} />;

export const NavFilesIcon = FilesIcon;
// AI — the conversation, as a pop-up or a screen of its own.
export const NavAiIcon = ({ size = 20 }: { size?: number }) => <AiGraph size={size} />;
// Audit — what an AI did, checked.
