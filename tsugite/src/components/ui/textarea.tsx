import * as React from "react"
import { cn } from "@/lib/utils"

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-control border border-transparent bg-sunk px-2.5 py-1.5 text-body text-ink leading-relaxed resize-none outline-none placeholder:text-ink-4 focus-visible:border-brand focus-visible:bg-island focus-visible:outline-none disabled:opacity-40 aria-invalid:border-danger",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
