import * as React from "react"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-control border border-transparent bg-sunk px-2.5 text-body text-ink outline-none placeholder:text-ink-4 file:mr-2 file:h-6 file:border-0 file:bg-sunk file:px-2 file:rounded-control file:text-small file:text-ink disabled:opacity-40",
        "focus-visible:border-brand focus-visible:bg-island focus-visible:outline-none",
        "aria-invalid:border-danger",
        className
      )}
      {...props}
    />
  )
}

export { Input }
