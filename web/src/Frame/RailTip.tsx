'use client';

import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';

/** A rail button's name, shown beside it at once on hover or focus: the
 *  rail draws icons only. */
export function RailTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={10} arrow={false}
        className="rounded-lg bg-[var(--surface-overlay)] px-3 py-1.5 text-[13px] text-foreground shadow-[var(--shadow-overlay)]">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
