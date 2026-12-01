import Link from "next/link";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export function PageHead({ title, sub, actions, className }: { title: string; sub?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <header className={cn("flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-4 pt-5 sm:px-6 sm:pt-6", className)}>
      <div className="min-w-0">
        <h1 className="text-title font-semibold leading-tight tracking-[-0.01em]">{title}</h1>
        {sub && <p className="mt-1 max-w-[60ch] text-body text-ink-3">{sub}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

/** YouTube's "Create": the way into Studio from anywhere. */
export function CreateButton() {
  return (
    <Link href="/studio/new" className="inline-flex h-8 items-center gap-1.5 rounded-control bg-sunk px-3 text-body font-medium text-ink hover:bg-strong">
      <Plus className="size-4" />
      作成
    </Link>
  );
}

export function Tabs({ items, active }: { items: { href: string; label: string; key: string }[]; active: string }) {
  return (
    <div className="flex gap-5 overflow-x-auto border-b border-line px-4 sm:px-6" role="tablist">
      {items.map((t) => (
        <Link
          key={t.key}
          role="tab"
          aria-selected={t.key === active}
          href={t.href}
          className={cn("-mb-px shrink-0 border-b-2 py-2 text-body", t.key === active ? "border-brand font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink")}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
