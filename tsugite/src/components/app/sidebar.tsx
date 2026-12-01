"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ClipboardCheck, FilePlus2, Inbox, LayoutGrid, Library, Menu, MessageCircleQuestion, PlayCircle, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ClayMark } from "./marks";

export interface SidebarData {
  team: string;
  company: string;
  courses: { id: string; title: string; count: number }[];
  reviewCount: number;
  watched: number;
  total: number;
  extractor: "rule" | "ai";
  lastRunAt?: string;
}

function Item({ href, icon, label, active, count }: { href: string; icon: React.ReactNode; label: string; active: boolean; count?: number }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-control px-2 text-body transition-colors",
        active ? "bg-strong font-medium text-ink" : "text-ink-2 hover:bg-[color-mix(in_srgb,var(--strong)_60%,transparent)] hover:text-ink",
      )}
    >
      <span className="flex size-4 items-center justify-center text-ink-3 [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? <span className="tnum text-small text-ink-3">{count}</span> : null}
    </Link>
  );
}

export function Sidebar({ data }: { data: SidebarData }) {
  const path = usePathname();
  const params = useSearchParams();
  const studio = path.startsWith("/studio");
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path, params]);
  const course = params.get("course");

  const nav = (
    <nav className="flex h-full flex-col gap-5 px-3 py-4" aria-label="メニュー">
      <div className="px-2">
        <div className="text-head font-semibold tracking-[0.02em] text-ink">Tsugite</div>
        <div className="truncate text-small text-ink-3">
          {data.company} {data.team}
        </div>
      </div>

      <div className="mx-2 flex gap-4 border-b border-line text-body" role="tablist" aria-label="画面の切り替え">
        <Link role="tab" aria-selected={!studio} href="/" className={cn("-mb-px border-b-2 pb-1.5", !studio ? "border-brand font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink")}>
          視聴
        </Link>
        <Link role="tab" aria-selected={studio} href="/studio" className={cn("-mb-px border-b-2 pb-1.5", studio ? "border-brand font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink")}>
          Studio
        </Link>
      </div>

      {studio ? (
        <div className="flex flex-col gap-0.5">
          <Item href="/studio" icon={<LayoutGrid />} label="コンテンツ" active={path === "/studio"} />
          <Item href="/studio/new" icon={<FilePlus2 />} label="作成" active={path === "/studio/new"} />
          <Item href="/studio/knowledge" icon={<Library />} label="ナレッジ" active={path.startsWith("/studio/knowledge")} />
          <Item href="/studio/review" icon={<Inbox />} label="確認待ち" active={path.startsWith("/studio/review")} count={data.reviewCount} />
          <Item href="/studio/sources" icon={<Upload />} label="取り込み" active={path.startsWith("/studio/sources")} />
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          <Item href="/" icon={<PlayCircle />} label="教材" active={path === "/" && !course} />
          <Item href="/ask" icon={<MessageCircleQuestion />} label="Clay に聞く" active={path === "/ask"} />
          <Item href="/check" icon={<ClipboardCheck />} label="作業前チェック" active={path === "/check"} />
        </div>
      )}

      {!studio && data.courses.length > 0 && (
        <div className="flex min-h-0 flex-col gap-1">
          <div className="label px-2">コース</div>
          <div className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
            {data.courses.map((c, i) => (
              <Link
                key={c.id}
                href={`/?course=${c.id}`}
                aria-current={course === c.id ? "page" : undefined}
                className={cn(
                  "flex h-7 items-center gap-2 rounded-control px-2 text-body",
                  course === c.id ? "bg-strong font-medium text-ink" : "text-ink-2 hover:text-ink",
                )}
              >
                <span className="tnum w-4 text-small text-ink-4">{i}</span>
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="tnum text-small text-ink-4">{c.count}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="mt-auto flex flex-col gap-1 px-2 text-small text-ink-3">
        {studio ? (
          <>
            <div className="flex items-center gap-1.5">
              <ClayMark size={16} />
              <span>Clay の抽出：{data.extractor === "ai" ? "AI" : "ルール（AI キー未設定）"}</span>
            </div>
            {data.lastRunAt && <div className="tnum">最後の取り込み {new Date(data.lastRunAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>}
          </>
        ) : (
          <>
            <div className="tnum">
              見た教材 {data.watched} / {data.total}
            </div>
            <div className="h-[3px] w-full overflow-hidden rounded-full bg-strong">
              <div className="h-full bg-brand" style={{ width: `${data.total ? (data.watched / data.total) * 100 : 0}%` }} />
            </div>
          </>
        )}
      </div>
    </nav>
  );

  return (
    <>
      <aside className="hidden w-[232px] shrink-0 md:block">{nav}</aside>
      <div className="fixed inset-x-0 top-0 z-30 flex h-12 items-center gap-2 bg-ground px-3 md:hidden">
        <button type="button" onClick={() => setOpen(true)} className="inline-flex size-8 items-center justify-center rounded-control text-ink-2 hover:bg-strong" aria-label="メニューを開く">
          <Menu className="size-4" />
        </button>
        <span className="font-semibold">Tsugite</span>
        <span className="truncate text-small text-ink-3">{data.team}</span>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 md:hidden">
          <button type="button" aria-label="メニューを閉じる" className="absolute inset-0 bg-[rgba(18,20,24,0.36)]" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[260px] bg-ground">
            <button type="button" onClick={() => setOpen(false)} className="absolute right-2 top-3 inline-flex size-8 items-center justify-center rounded-control text-ink-2 hover:bg-strong" aria-label="閉じる">
              <X className="size-4" />
            </button>
            {nav}
          </aside>
        </div>
      )}
    </>
  );
}
