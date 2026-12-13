'use client';

import { Fragment, type ReactNode } from 'react';
import { ChevronRight } from '@/ui/icons';
import { SidebarReveal } from '@/Function/shared/SidebarReveal';
import type { IslandCrumb } from '@/Function/shared/MainIsland';

// =============================================================
// PageHeader — the unified 48px header for every main island pane.
//
// Layout (Linear × Asana):
//   Left:  SidebarReveal · breadcrumb path or title (+ optional count badge) · after
//   Right: controls (display / filter) │ primaryAction · overflow ("…")
//
// Destructive actions (delete, trash) never sit permanently in the header;
// they belong in the overflow menu or a selection bulk bar.
// =============================================================

export interface PageHeaderProps {
  /** Breadcrumb segments. When omitted, `title` is rendered as a single leaf crumb. */
  crumbs?: IslandCrumb[];
  /** Simple title when no multi-level breadcrumb is needed. */
  title?: ReactNode;
  /** Optional leading icon for the simple `title` form. */
  icon?: ReactNode;
  /** Numeric or short count badge rendered beside the title with tabular-nums. */
  count?: ReactNode;
  /** Inline metadata or actions directly following the last crumb (e.g. Follow, entity "…"). */
  after?: ReactNode;
  /** View / filter / display controls (left side of the right action cluster). */
  controls?: ReactNode;
  /** Single primary CTA button (right of the divider). */
  primaryAction?: ReactNode;
  /** Overflow menu trigger ("…") or secondary trailing slot. */
  more?: ReactNode;
  className?: string;
}

export function PageHeader({
  crumbs,
  title,
  icon,
  count,
  after,
  controls,
  primaryAction,
  more,
  className = '',
}: PageHeaderProps) {
  const resolvedCrumbs: IslandCrumb[] = crumbs ?? (
    title !== undefined ? [{ id: 'title', label: title, icon }] : []
  );

  return (
    <header className={`gloss-bar flex h-12 select-none flex-shrink-0 items-center gap-1.5 bg-card pl-6 pr-3 max-md:pl-3 ${className}`}>
      <SidebarReveal />
      <div className="flex min-w-0 items-center gap-1">
        {resolvedCrumbs.map((c, i) => {
          const last = i === resolvedCrumbs.length - 1;
          // On a phone the path keeps the page and the one above it; the
          // levels further up are a tap away from there.
          const phoneHidden = i < resolvedCrumbs.length - 2 ? 'max-md:hidden' : '';
          return (
            <Fragment key={c.id}>
              {i > 0 && <ChevronRight size={12} className={`flex-shrink-0 text-muted-foreground/45 ${i < resolvedCrumbs.length - 1 ? 'max-md:hidden' : ''}`} />}
              {c.onClick ? (
                <button
                  type="button"
                  onClick={c.onClick}
                  className={`flex max-w-[220px] shrink-0 items-center gap-1.5 truncate rounded-[5px] px-1.5 py-1 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground max-md:max-w-24 max-md:min-w-0 max-md:shrink [&_svg]:shrink-0 ${phoneHidden}`}
                >
                  {c.icon}
                  <span className="truncate">{c.label}</span>
                </button>
              ) : (
                <span
                  // The last crumb gives way when the row runs out of room (a
                  // phone), so it ends in an ellipsis instead of running under
                  // the actions on the right.
                  className={`flex max-w-[260px] items-center gap-1.5 truncate px-1.5 py-1 [&_svg]:shrink-0 ${
                    last ? 'min-w-0 text-[13px] font-semibold text-foreground' : `shrink-0 text-[13px] font-medium text-muted-foreground max-md:max-w-24 max-md:min-w-0 max-md:shrink ${phoneHidden}`
                  }`}
                >
                  {c.icon && <span className="inline-flex text-muted-foreground">{c.icon}</span>}
                  <span className="truncate">{c.label}</span>
                </span>
              )}
            </Fragment>
          );
        })}
        {count !== undefined && count !== null && count !== false && (
          <span className="ml-0.5 inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-md bg-[var(--surface-muted)] px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
        {after && <div className="ml-0.5 flex shrink-0 items-center gap-1">{after}</div>}
      </div>

      {(controls || primaryAction || more) && (
        // On a phone the actions keep their size up to 60% of the row and
        // scroll sideways past that; the path takes the rest and truncates.
        <div className="ml-auto flex min-w-0 items-center justify-end gap-1.5 pl-3 [scrollbar-width:none] max-md:max-w-[60%] max-md:shrink-0 max-md:justify-start max-md:overflow-x-auto max-md:pl-1">
          {controls && <div className="flex items-center gap-1">{controls}</div>}
          {primaryAction}
          {more}
        </div>
      )}
    </header>
  );
}
