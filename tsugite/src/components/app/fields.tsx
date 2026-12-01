"use client";

import { useState } from "react";
import { Paperclip } from "lucide-react";
import { cn } from "@/lib/utils";

/** A native select dressed like the other fields, with its own chevron. */
export const selectClass =
  "h-8 w-full appearance-none rounded-control border border-transparent bg-sunk bg-[length:14px] bg-[right_8px_center] bg-no-repeat pl-2.5 pr-8 text-body text-ink focus-visible:border-brand focus-visible:bg-island focus-visible:outline-none bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23696e79' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]";

/** A file picker that speaks Japanese and shows what was picked. */
export function FileField({ name, multiple, accept, label = "ファイルを選ぶ" }: { name: string; multiple?: boolean; accept?: string; label?: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-control bg-sunk px-2.5 py-1.5 text-body text-ink-2 focus-within:outline focus-within:outline-2 focus-within:outline-brand hover:bg-strong">
      <Paperclip className="size-4 shrink-0 text-ink-3" />
      <span className={cn("min-w-0 flex-1 truncate", picked.length ? "text-ink" : "text-ink-3")}>
        {picked.length ? (picked.length === 1 ? picked[0] : `${picked.length}個のファイル（${picked.slice(0, 2).join("、")}…）`) : label}
      </span>
      <input
        type="file"
        name={name}
        multiple={multiple}
        accept={accept}
        className="sr-only"
        onChange={(e) => setPicked([...(e.target.files ?? [])].map((f) => f.name))}
      />
    </label>
  );
}
