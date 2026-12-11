// The colour milestone diamonds draw in (Settings › Preferences › Milestone
// color): red unless the person picks another. Only the theme's tokens; orange
// is left out because it already means the work only a person does (Judge,
// Decide, Approve, Answer). A milestone past its
// date with its work unfinished stays red whatever is picked.

export type MilestoneColorKey = 'red' | 'key' | 'purple' | 'teal' | 'green' | 'gold';

export const MILESTONE_COLORS: readonly { key: MilestoneColorKey; label: string; color: string }[] = [
  { key: 'red', label: 'Red', color: 'var(--status-danger)' },
  { key: 'key', label: 'Blue', color: 'var(--accent-default)' },
  { key: 'purple', label: 'Purple', color: 'var(--chart-3)' },
  { key: 'teal', label: 'Teal', color: 'var(--chart-2)' },
  { key: 'green', label: 'Green', color: 'var(--chart-5)' },
  { key: 'gold', label: 'Gold', color: 'var(--chart-4)' },
];

export const DEFAULT_MILESTONE_COLOR: MilestoneColorKey = 'red';

/** Pure. The CSS colour of a stored key; an unknown key reads as the default. */
export function milestoneColor(key: string | null | undefined): string {
  return (MILESTONE_COLORS.find((c) => c.key === key) ?? MILESTONE_COLORS[0]).color;
}
