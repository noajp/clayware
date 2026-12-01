// Small marks shared by the screens: Clay, a card's state, a lesson thumbnail.

import Link from "next/link";
import { cn } from "@/lib/utils";
import { CARD_STATUS_LABEL, CARD_TYPE_LABEL, LESSON_LEVEL_LABEL, type Card, type Lesson } from "@/lib/types";

/** Clay in pixels, as Clayware draws its AI. */
export function ClayMark({ size = 16, className }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={size <= 18 ? "/clay/pixel-16.svg" : "/clay/pixel-24.svg"}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={cn("shrink-0 [image-rendering:pixelated]", className)}
    />
  );
}

/** A card's state as a shape plus words, never colour alone. */
export function CardState({ card }: { card: Card }) {
  if (card.alerts.includes("conflict") && card.status === "unverified")
    return (
      <span className="inline-flex items-center gap-1 text-danger">
        <span aria-hidden className="inline-block size-2 rotate-45 bg-danger" />
        食い違い
      </span>
    );
  if (card.status === "unverified" && card.alerts.includes("old"))
    return (
      <span className="inline-flex items-center gap-1 text-danger">
        <span aria-hidden className="inline-block size-2 rounded-[1px] border border-danger" />
        古い可能性
      </span>
    );
  const shape =
    card.status === "verified" ? (
      <span aria-hidden className="inline-block size-2 rounded-full bg-brand" />
    ) : card.status === "unverified" ? (
      <span aria-hidden className="inline-block size-2 rounded-full border border-ink-3" />
    ) : (
      <span aria-hidden className="inline-block h-px w-2 bg-ink-3" />
    );
  return (
    <span className={cn("inline-flex items-center gap-1", card.status === "verified" ? "text-ink-2" : "text-ink-3")}>
      {shape}
      {CARD_STATUS_LABEL[card.status]}
    </span>
  );
}

const TONES = ["var(--tone-1)", "var(--tone-2)", "var(--tone-3)", "var(--tone-4)"];

function toneOf(lesson: Lesson, courseIndex: number) {
  if (lesson.lead === "pitfall" || lesson.lead === "case") return { bg: "var(--tone-ink)", fg: "var(--island)", sub: "color-mix(in srgb, var(--island) 70%, transparent)" };
  return { bg: TONES[courseIndex % TONES.length], fg: "var(--ink)", sub: "var(--ink-3)" };
}

/** A lesson thumbnail: a flat tone with the lesson's words set large. */
export function Thumb({
  lesson,
  courseIndex,
  done,
  size = "md",
}: {
  lesson: Lesson;
  courseIndex: number;
  done?: boolean;
  size?: "sm" | "md";
}) {
  const t = toneOf(lesson, courseIndex);
  const label = lesson.level === "overview" ? LESSON_LEVEL_LABEL.overview : CARD_TYPE_LABEL[lesson.lead];
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-thumb" style={{ background: t.bg, color: t.fg }}>
      <div className={cn("absolute inset-0 flex items-center", size === "sm" ? "px-3" : "px-5")}>
        <span
          className={cn("font-semibold leading-[1.25] tracking-[-0.01em] line-clamp-2", size === "sm" ? "text-[13px]" : "text-[22px] sm:text-[24px]")}
          style={{ wordBreak: "auto-phrase" } as React.CSSProperties}
        >
          {lesson.glyph}
        </span>
      </div>
      {size === "md" && (
        <>
          <span className="absolute left-5 top-4 text-[11px] tracking-[0.08em]" style={{ color: t.sub }}>
            {label}
          </span>
          <span className="tnum absolute bottom-3 right-3 rounded-[4px] bg-[rgba(18,20,24,0.72)] px-1.5 py-px text-[11px] text-white">{lesson.minutes}分</span>
        </>
      )}
      {done && <span aria-label="見た教材" className="absolute inset-x-0 bottom-0 h-[3px] bg-brand" />}
    </div>
  );
}

export function LessonLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("group block rounded-thumb outline-offset-4", className)}>
      {children}
    </Link>
  );
}
