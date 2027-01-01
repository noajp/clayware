'use client';

import { useState } from 'react';
import { Info } from '@/ui/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';

/** What would be a line of explanation on the page, as one small icon beside
 *  what it explains. The words show on hover, on focus and on a press (a
 *  touch screen has no hover), and a screen reader reads them as its name. An
 *  error, or what the person must do next, is never put behind this. */
export function InfoHint({ children }: { children: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button type="button" aria-label={children}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
          className="relative inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 before:absolute before:-inset-1.5 hover:text-foreground focus-visible:text-foreground">
          <Info size={13} aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs" sideOffset={4}>{children}</TooltipContent>
    </Tooltip>
  );
}
