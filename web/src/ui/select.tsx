// The one select box of a form or a toolbar: the platform's own list behind
// the same frame, height and text as a text field. `className` sizes it (w-full, max-w-…).
import * as React from "react"

import { cn } from "@/lib/utils"
import { FIELD } from "@/shared/designTokens"
import { ChevronDown } from "@/ui/icons"

function Select({ className, size = "md", children, ...props }: Omit<React.ComponentProps<"select">, "size"> & { size?: "sm" | "md" }) {
  return (
    <span data-slot="select" className={cn("relative inline-flex min-w-0 items-center", className)}>
      <select
        className={cn(FIELD.base, "w-full min-w-0 cursor-pointer appearance-none truncate pl-2 pr-7 text-foreground outline-none", size === "sm" ? "h-7 text-[12px]" : "h-8 text-[13px] max-md:text-[16px]")}
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" size={12} className="pointer-events-none absolute right-2 text-muted-foreground" />
    </span>
  )
}

export { Select }
