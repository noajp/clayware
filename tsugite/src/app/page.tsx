import Link from "next/link";
import { ClayMark, LessonLink, Thumb } from "@/components/app/marks";
import { CreateButton, PageHead, Tabs } from "@/components/app/page-head";
import { readStore } from "@/lib/store";
import { LESSON_LEVEL_LABEL } from "@/lib/types";

export default async function Home({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { course } = await searchParams;
  const s = readStore();
  const courses = s.courses.filter((c) => c.status === "published");
  const lessons = s.lessons.filter((l) => l.status === "published");
  const done = new Set(s.progress.map((p) => p.lessonId));
  const courseIndex = new Map(courses.map((c, i) => [c.id, i]));
  const shown = courses
    .filter((c) => !course || c.id === course)
    .flatMap((c) => c.lessonIds.map((id) => lessons.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l));
  const overview = lessons.filter((l) => l.courseId === "cr_overview");
  const overviewDone = overview.filter((l) => done.has(l.id)).length;
  const next = shown.find((l) => !done.has(l.id));
  const evidenceCount = (ids: string[]) => s.cards.filter((c) => ids.includes(c.id)).reduce((n, c) => n + c.evidence.length, 0);
  const verified = (ids: string[]) => {
    const cs = s.cards.filter((c) => ids.includes(c.id));
    return cs.length > 0 && cs.every((c) => c.status === "verified");
  };

  return (
    <div className="pb-12">
      <PageHead
        title="教材"
        sub={s.team.goal ? `目標：${s.team.goal}` : "チームのやり取りから Clay がまとめた教材です。"}
        actions={<CreateButton />}
      />

      {lessons.length === 0 ? (
        <div className="mx-4 mt-8 max-w-[56ch] text-body text-ink-2 sm:mx-6">
          <div className="flex items-start gap-3">
            <ClayMark size={24} />
            <p>
              まだ配布された教材がありません。管理者が Studio で教材を配布すると、ここに並びます。
              <br />
              <Link href="/studio" className="text-brand underline-offset-4 hover:underline">
                Studio を開く
              </Link>
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4">
            <Tabs
              active={course ?? "all"}
              items={[{ key: "all", label: "すべて", href: "/" }, ...courses.map((c) => ({ key: c.id, label: c.title, href: `/?course=${c.id}` }))]}
            />
          </div>

          {!course && (
            <div className="mx-4 mt-5 flex items-start gap-3 sm:mx-6">
              <ClayMark size={24} className="mt-0.5" />
              <div className="text-body leading-relaxed text-ink-2">
                <p>
                  {s.team.newcomer}さん、ようこそ。Clay です。チームのみんなは今とても忙しいので、過去のやり取りから私が代わりに教えます。
                  {overviewDone < overview.length
                    ? `まずは「全体像」の${overview.length}本から。全部で${overview.reduce((n, l) => n + l.minutes, 0)}分ほどです。`
                    : "全体像は見終わりました。次は業務ごとのコースへ進みましょう。"}
                </p>
                {next && (
                  <Link href={`/watch/${next.id}`} className="mt-1 inline-block font-medium text-brand underline-offset-4 hover:underline">
                    続きから見る：{next.title}
                  </Link>
                )}
              </div>
            </div>
          )}

          {(course ? courses.filter((c) => c.id === course) : courses).map((c) => {
            const ls = c.lessonIds.map((id) => lessons.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l);
            if (!ls.length) return null;
            return (
              <section key={c.id} className="mt-8 px-4 sm:px-6" aria-labelledby={`h-${c.id}`}>
                <div className="mb-3 flex items-baseline gap-3">
                  <h2 id={`h-${c.id}`} className="text-head font-semibold">
                    {c.title}
                  </h2>
                  <span className="tnum text-small text-ink-3">
                    {ls.length}本 · {ls.reduce((n, l) => n + l.minutes, 0)}分
                  </span>
                </div>
                {c.description && <p className="-mt-2 mb-3 max-w-[70ch] text-small text-ink-3">{c.description}</p>}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-x-4 gap-y-6">
                  {ls.map((l) => (
                    <LessonLink key={l.id} href={`/watch/${l.id}`}>
                      <Thumb lesson={l} courseIndex={courseIndex.get(c.id) ?? 0} done={done.has(l.id)} />
                      <div className="mt-2 pr-2">
                        <div className="line-clamp-2 text-body font-medium leading-snug text-ink group-hover:text-brand">{l.title}</div>
                        <div className="mt-1 text-small text-ink-3">
                          {LESSON_LEVEL_LABEL[l.level]} · 出典 {evidenceCount(l.cardIds)}件 · {verified(l.cardIds) ? "ベテラン確認済み" : "一部未確認"}
                        </div>
                      </div>
                    </LessonLink>
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
