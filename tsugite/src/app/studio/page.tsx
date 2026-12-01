import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { loadSampleTeam, moveCourse, moveLesson, publishAll, rebuild, setCourseStatus, setLessonStatus, updateCourse } from "@/app/actions";
import { ClayMark, Thumb } from "@/components/app/marks";
import { CreateButton, PageHead } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reliance } from "@/lib/insights";
import { readStore } from "@/lib/store";
import { LESSON_LEVEL_LABEL } from "@/lib/types";

function Figure({ n, label, href }: { n: number | string; label: string; href?: string }) {
  const body = (
    <>
      <span className="tnum text-[18px] font-semibold leading-none text-ink">{n}</span>
      <span className="text-small text-ink-3">{label}</span>
    </>
  );
  return href ? (
    <Link href={href} className="flex flex-col gap-1 hover:[&>span:first-child]:text-brand">
      {body}
    </Link>
  ) : (
    <div className="flex flex-col gap-1">{body}</div>
  );
}

export default function Studio() {
  const s = readStore();
  if (!s.items.length) {
    return (
      <div className="pb-12">
        <PageHead title="Studio" sub="チームに散らばったやり取りを取り込むと、Clay がナレッジを取り出し、新人に教えられる形に組みます。" />
        <div className="mt-6 flex max-w-[60ch] flex-col gap-4 px-4 sm:px-6">
          <div className="flex items-start gap-2.5 text-body leading-relaxed text-ink-2">
            <ClayMark size={24} />
            <p>まだ素材がありません。チャットのエクスポート、問い合わせ台帳、差し戻しの記録、古いマニュアルなどを取り込んでください。試すだけなら、架空のチーム（北辰食品 営業部 受注課）の素材で一通り動かせます。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/studio/sources" className="inline-flex h-8 items-center rounded-control bg-brand px-3 text-body font-medium text-white hover:bg-brand-hover">
              素材を取り込む
            </Link>
            <form action={loadSampleTeam}>
              <Button variant="outline" type="submit">
                架空のチームで試す
              </Button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const published = s.lessons.filter((l) => l.status === "published");
  const verified = s.cards.filter((c) => c.status === "verified").length;
  const waiting = s.cards.filter((c) => c.status === "unverified").length;
  const conflicts = s.cards.filter((c) => c.status === "unverified" && c.alerts.includes("conflict")).length;
  const rel = reliance(s.cards, s.items);
  const totalAnswers = rel.reduce((n, r) => n + r.answers, 0);
  const byPerson = new Map<string, number>();
  for (const r of rel) byPerson.set(r.top, (byPerson.get(r.top) ?? 0) + Math.round(r.answers * r.share));
  const [topPerson, topCount] = [...byPerson.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const progressOf = (id: string) => s.progress.find((p) => p.lessonId === id);
  const courseIndex = new Map(s.courses.map((c, i) => [c.id, i]));
  const topicName = (t: string) => s.courses.find((c) => c.topic === t)?.title ?? t;

  return (
    <div className="pb-16">
      <PageHead
        title="コンテンツ"
        sub="Clay がナレッジから組んだ教材と、管理者が書いた教材です。配布したものだけが新人に見えます。"
        actions={
          <>
            <form action={rebuild}>
              <Button variant="ghost" type="submit">
                <ClayMark size={16} />
                Clay に組み直してもらう
              </Button>
            </form>
            <form action={publishAll}>
              <Button variant="outline" type="submit">
                すべて配布
              </Button>
            </form>
            <CreateButton />
          </>
        }
      />

      <div className="mt-5 flex flex-wrap gap-x-10 gap-y-4 border-b border-line px-4 pb-5 sm:px-6">
        <Figure n={s.items.length} label="取り込んだ素材" href="/studio/sources" />
        <Figure n={s.cards.length} label={`ナレッジ（確認済み ${verified}）`} href="/studio/knowledge" />
        <Figure n={waiting} label={conflicts ? `確認待ち（食い違い ${conflicts}）` : "確認待ち"} href="/studio/review" />
        <Figure n={`${published.length}/${s.lessons.length}`} label="配布した教材" />
        <Figure n={`${s.progress.length}`} label={`${s.team.newcomer}さんが見た教材`} />
      </div>

      {rel.length > 0 && (
        <section className="border-b border-line px-4 py-5 sm:px-6">
          <div className="flex items-start gap-2.5 text-body leading-relaxed text-ink-2">
            <ClayMark size={24} />
            <p>
              取り出したナレッジの答えは {totalAnswers} 件で、そのうち {topCount} 件が{topPerson}さんのものでした。
              {topPerson}さんがいなくなると答えられなくなるトピックから順に並べています。確認待ちも、この順に回すと効果が大きくなります。
            </p>
          </div>
          <table className="mt-3 w-full max-w-[720px] text-body">
            <thead>
              <tr className="text-left text-small text-ink-3">
                <th className="py-1 font-normal">トピック</th>
                <th className="py-1 font-normal">答えた人</th>
                <th className="w-[40%] py-1 font-normal">一人に寄っている度合い</th>
              </tr>
            </thead>
            <tbody>
              {rel.slice(0, 8).map((r) => (
                <tr key={r.topic} className="border-t border-line">
                  <td className="py-1.5 pr-3">{topicName(r.topic)}</td>
                  <td className="py-1.5 pr-3 text-ink-2">
                    {r.top} <span className="tnum text-small text-ink-3">{Math.round(r.answers * r.share)}/{r.answers}</span>
                  </td>
                  <td className="py-1.5">
                    <div className="flex items-center gap-2">
                      <div className="h-[6px] flex-1 overflow-hidden rounded-full bg-sunk">
                        <div className="h-full bg-ink-3" style={{ width: `${r.share * 100}%` }} />
                      </div>
                      <span className="tnum w-10 text-right text-small text-ink-3">{Math.round(r.share * 100)}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {s.courses.map((c, ci) => {
        const ls = c.lessonIds.map((id) => s.lessons.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l);
        const allPublished = ls.length > 0 && ls.every((l) => l.status === "published");
        return (
          <section key={c.id} className="border-b border-line px-4 py-5 sm:px-6" aria-label={c.title}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <details className="group min-w-0">
                <summary className="flex cursor-pointer list-none items-baseline gap-3">
                  <h2 className="text-head font-semibold">{c.title}</h2>
                  <span className="tnum text-small text-ink-3">
                    {ls.length}本 · {ls.filter((l) => l.status === "published").length}本配布
                  </span>
                  <span className="text-small text-ink-4 group-open:hidden">名前を変える</span>
                </summary>
                <form action={updateCourse} className="mt-2 flex max-w-[560px] flex-col gap-2">
                  <input type="hidden" name="id" value={c.id} />
                  <Input name="title" defaultValue={c.title} aria-label="コースの名前" />
                  <Input name="description" defaultValue={c.description} aria-label="コースの説明" />
                  <div>
                    <Button type="submit" size="sm">
                      保存
                    </Button>
                  </div>
                </form>
              </details>
              <div className="flex items-center gap-1">
                <form action={moveCourse.bind(null, c.id, -1)}>
                  <Button variant="ghost" size="icon-sm" type="submit" disabled={ci === 0} aria-label="コースを上へ">
                    <ArrowUp />
                  </Button>
                </form>
                <form action={moveCourse.bind(null, c.id, 1)}>
                  <Button variant="ghost" size="icon-sm" type="submit" disabled={ci === s.courses.length - 1} aria-label="コースを下へ">
                    <ArrowDown />
                  </Button>
                </form>
                <form action={setCourseStatus.bind(null, c.id, allPublished ? "draft" : "published")}>
                  <Button size="sm" variant={allPublished ? "ghost" : "outline"} type="submit">
                    {allPublished ? "まとめて下書きに戻す" : "コースをまとめて配布"}
                  </Button>
                </form>
              </div>
            </div>
            <ul className="mt-3 flex flex-col">
              {ls.map((l, i) => {
                const p = progressOf(l.id);
                return (
                  <li key={l.id} className="grid grid-cols-[96px_1fr] items-center gap-3 border-t border-line py-2 first:border-t-0 md:grid-cols-[96px_minmax(0,1fr)_88px_96px_auto]">
                    <Link href={`/studio/lesson/${l.id}`} aria-label={`${l.title}を編集`}>
                      <Thumb lesson={l} courseIndex={courseIndex.get(c.id) ?? 0} size="sm" />
                    </Link>
                    <div className="min-w-0">
                      <Link href={`/studio/lesson/${l.id}`} className="line-clamp-1 text-body font-medium hover:text-brand">
                        {l.title}
                      </Link>
                      <div className="text-small text-ink-3">
                        {LESSON_LEVEL_LABEL[l.level]} · {l.origin === "clay" ? "Clay が作成" : "手書き"}
                        {l.edited ? "・編集済み" : ""} · {l.steps.length}ステップ · 問題{l.quiz.length}
                        {l.instructions.length ? ` · 指示${l.instructions.length}` : ""}
                        {l.attachments.length ? ` · 資料${l.attachments.length}` : ""}
                      </div>
                    </div>
                    <div className="col-start-2 text-small md:col-start-auto">
                      {l.status === "published" ? (
                        <span className="inline-flex items-center gap-1 text-ink-2">
                          <span aria-hidden className="size-2 rounded-full bg-brand" />
                          配布中
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-ink-3">
                          <span aria-hidden className="size-2 rounded-full border border-ink-3" />
                          下書き
                        </span>
                      )}
                    </div>
                    <div className="tnum col-start-2 text-small text-ink-3 md:col-start-auto">{p ? `見た · ${p.correct}/${p.total}正解` : "まだ"}</div>
                    <div className="col-start-2 flex items-center gap-1 md:col-start-auto">
                      <form action={moveLesson.bind(null, c.id, l.id, -1)}>
                        <Button variant="ghost" size="icon-sm" type="submit" disabled={i === 0} aria-label="上へ">
                          <ArrowUp />
                        </Button>
                      </form>
                      <form action={moveLesson.bind(null, c.id, l.id, 1)}>
                        <Button variant="ghost" size="icon-sm" type="submit" disabled={i === ls.length - 1} aria-label="下へ">
                          <ArrowDown />
                        </Button>
                      </form>
                      <form action={setLessonStatus.bind(null, l.id, l.status === "published" ? "draft" : "published")}>
                        <Button variant={l.status === "published" ? "ghost" : "outline"} size="sm" type="submit">
                          {l.status === "published" ? "下書きに戻す" : "配布"}
                        </Button>
                      </form>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
