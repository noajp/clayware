import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, Link2 } from "lucide-react";
import { AskClay } from "@/components/app/ask-clay";
import { CardState, LessonLink, Thumb } from "@/components/app/marks";
import { Player } from "@/components/app/player";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL, LESSON_LEVEL_LABEL, SOURCE_KIND_LABEL } from "@/lib/types";

export default async function Watch({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { id } = await params;
  const { preview } = await searchParams;
  const s = readStore();
  const lesson = s.lessons.find((l) => l.id === id);
  if (!lesson || (lesson.status !== "published" && !preview)) notFound();
  const course = s.courses.find((c) => c.id === lesson.courseId);
  const visible = (lid: string) => {
    const l = s.lessons.find((x) => x.id === lid);
    return l && (l.status === "published" || preview) ? l : undefined;
  };
  const courseIndex = Math.max(0, s.courses.filter((c) => c.status === "published" || preview).findIndex((c) => c.id === course?.id));
  const siblings = (course?.lessonIds ?? []).map(visible).filter((l): l is NonNullable<typeof l> => !!l);
  const at = siblings.findIndex((l) => l.id === lesson.id);
  const after = siblings.slice(at + 1);
  // Up next: the rest of this course, then the first lessons of the next course.
  const nextCourse = s.courses.filter((c) => c.status === "published").find((c) => c.order > (course?.order ?? 0));
  const upNext = [...after, ...((nextCourse?.lessonIds ?? []).map(visible).filter((l): l is NonNullable<typeof l> => !!l).slice(0, 3))];
  const done = new Set(s.progress.map((p) => p.lessonId));
  const cards = s.cards.filter((c) => lesson.cardIds.includes(c.id));
  const itemById = new Map(s.items.map((i) => [i.id, i]));
  const sourceById = new Map(s.sources.map((x) => [x.id, x]));
  const evidence = cards.flatMap((c) => c.evidence.map((e) => ({ card: c, item: itemById.get(e.itemId), quote: e.quote }))).filter((e) => e.item);

  return (
    <div className="grid gap-6 px-4 pb-12 pt-5 sm:px-6 sm:pt-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        {preview && lesson.status !== "published" && (
          <p className="mb-3 text-small text-ink-3">
            下書きのプレビューです。新人にはまだ見えません。
            <Link href={`/studio/lesson/${lesson.id}`} className="ml-2 text-brand underline-offset-4 hover:underline">
              Studio で編集
            </Link>
          </p>
        )}
        <Player lesson={lesson} nextId={upNext[0]?.id} />

        <h1 className="mt-5 text-[18px] font-semibold leading-snug">{lesson.title}</h1>
        <div className="mt-1 text-small text-ink-3">
          {[course?.title, course?.title !== LESSON_LEVEL_LABEL[lesson.level] ? LESSON_LEVEL_LABEL[lesson.level] : undefined, `${lesson.minutes}分`, `出典 ${evidence.length}件`].filter(Boolean).join(" · ")}
        </div>

        {lesson.instructions.length > 0 && (
          <section className="mt-5 border-l-2 border-brand pl-3" aria-label="管理者からの指示">
            {lesson.instructions.map((ins) => (
              <p key={ins.id} className="text-body leading-relaxed">
                <span className="mr-2 text-small text-ink-3">{ins.author}さんから</span>
                {ins.text}
              </p>
            ))}
          </section>
        )}

        {lesson.attachments.length > 0 && (
          <section className="mt-6">
            <h2 className="label mb-2">資料</h2>
            <ul className="flex flex-col gap-2">
              {lesson.attachments.map((a) => (
                <li key={a.id} className="text-body">
                  {a.kind === "link" ? (
                    <a href={a.content} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-brand underline-offset-4 hover:underline">
                      <Link2 className="size-4" />
                      {a.name}
                    </a>
                  ) : (
                    <details>
                      <summary className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
                        <FileText className="size-4 text-ink-3" />
                        {a.name}
                      </summary>
                      <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-control bg-sunk p-3 font-sans text-small leading-relaxed text-ink-2">{a.content}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="mt-8">
          <h2 className="label mb-3">Clay に聞く</h2>
          <AskClay lessonId={lesson.id} placeholder="この教材で分からなかったことを聞いてください" />
        </section>

        <section className="mt-10">
          <h2 className="label mb-3">全文</h2>
          <div className="flex flex-col gap-5">
            {lesson.steps.map((st, k) => (
              <div key={k}>
                <div className="text-small text-ink-3">{st.kind in CARD_TYPE_LABEL ? CARD_TYPE_LABEL[st.kind as keyof typeof CARD_TYPE_LABEL] : ""}</div>
                <h3 className="text-head font-semibold leading-snug">{st.heading}</h3>
                <p className="mt-1 whitespace-pre-wrap text-body leading-relaxed text-ink-2">{st.body}</p>
              </div>
            ))}
          </div>
        </section>

        {evidence.length > 0 && (
          <section className="mt-10">
            <h2 className="label mb-3">出典（チームに残っていた元のやり取り）</h2>
            <ul className="divide-y divide-line">
              {evidence.map((e, k) => {
                const it = e.item!;
                return (
                  <li key={k} className="grid gap-1 py-2.5 sm:grid-cols-[180px_1fr] sm:gap-4">
                    <div className="text-small text-ink-3">
                      <div className="text-ink-2">{it.place}</div>
                      <div>
                        {SOURCE_KIND_LABEL[it.kind]} · {it.author} · <span className="tnum">{it.date.slice(0, 10)}</span>
                      </div>
                    </div>
                    <div className="text-body leading-relaxed text-ink-2">
                      <p>{e.quote}</p>
                      <div className="mt-0.5 text-small">
                        <CardState card={e.card} /> <span className="text-ink-4">· {sourceById.get(it.sourceId)?.name}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      <aside className="min-w-0" aria-label="次の教材">
        <h2 className="label mb-3">次の教材</h2>
        <div className="flex flex-col gap-3">
          {upNext.length === 0 && <p className="text-body text-ink-3">このコースはここまでです。</p>}
          {upNext.map((l) => (
            <LessonLink key={l.id} href={`/watch/${l.id}`} className="grid grid-cols-[148px_1fr] gap-3">
              <Thumb lesson={l} courseIndex={courseIndex} size="sm" done={done.has(l.id)} />
              <div className="min-w-0">
                <div className="line-clamp-2 text-body font-medium leading-snug group-hover:text-brand">{l.title}</div>
                <div className="mt-0.5 text-small text-ink-3">
                  {s.courses.find((c) => c.id === l.courseId)?.title} · {l.minutes}分
                </div>
              </div>
            </LessonLink>
          ))}
        </div>
      </aside>
    </div>
  );
}
