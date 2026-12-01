import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control text-body font-medium whitespace-nowrap transition-colors duration-150 disabled:pointer-events-none disabled:text-ink-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-brand text-white hover:bg-brand-hover disabled:bg-sunk",
        destructive: "text-danger hover:bg-danger-wash",
        outline: "bg-sunk text-ink hover:bg-strong disabled:bg-sunk",
        secondary: "bg-sunk text-ink hover:bg-strong",
        ghost: "text-ink-2 hover:bg-sunk hover:text-ink",
        link: "text-brand underline-offset-4 hover:underline px-0",
      },
      size: {
        default: "h-8 px-3",
        xs: "h-6 px-2 text-small [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-7 px-2.5 text-small",
        lg: "h-9 px-4",
        icon: "size-8",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-7",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
