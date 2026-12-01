import Link from "next/link";
import { notFound } from "next/navigation";
import { Trash2 } from "lucide-react";
import { addAttachment, addInstruction, addStep, deleteLesson, removeAttachment, removeInstruction, saveLesson, setLessonStatus } from "@/app/actions";
import { ClayMark, Thumb } from "@/components/app/marks";
import { PageHead } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL, LESSON_LEVEL_LABEL, type LessonLevel } from "@/lib/types";

const KIND: Record<string, string> = { ...CARD_TYPE_LABEL, map: "全体の地図", people: "人", note: "補足" };
import { FileField, selectClass as select } from "@/components/app/fields";

export default async function EditLesson({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = readStore();
  const l = s.lessons.find((x) => x.id === id);
  if (!l) notFound();
  const course = s.courses.find((c) => c.id === l.courseId);
  const courseIndex = Math.max(0, s.courses.findIndex((c) => c.id === l.courseId));
  const usable = s.cards.filter((c) => c.status !== "rejected" && c.status !== "outdated" && !l.cardIds.includes(c.id));
  const topics = [...new Set(usable.map((c) => c.topic))];

  return (
    <div className="pb-16">
      <PageHead
        title="教材の編集"
        sub={`${course?.title ?? ""} · ${l.status === "published" ? "配布中" : "下書き"} · ${l.origin === "clay" ? "Clay が作成" : "手書き"}`}
        actions={
          <>
            <Link href={`/watch/${l.id}?preview=1`} className="inline-flex h-8 items-center rounded-control px-3 text-body text-ink-2 hover:bg-sunk hover:text-ink">
              プレビュー
            </Link>
            <form action={setLessonStatus.bind(null, l.id, l.status === "published" ? "draft" : "published")}>
              <Button type="submit" variant={l.status === "published" ? "outline" : "default"}>
                {l.status === "published" ? "下書きに戻す" : "配布する"}
              </Button>
            </form>
          </>
        }
      />

      <div className="mt-6 grid gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <form action={saveLesson} className="flex min-w-0 flex-col gap-6">
          <input type="hidden" name="id" value={l.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="label">題</span>
              <Input name="title" defaultValue={l.title} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">サムネイルの文字</span>
              <Input name="glyph" defaultValue={l.glyph} maxLength={20} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">コース</span>
              <select name="courseId" defaultValue={l.courseId} className={select}>
                {s.courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">段階</span>
              <select name="level" defaultValue={l.level} className={select}>
                {(Object.keys(LESSON_LEVEL_LABEL) as LessonLevel[]).map((k) => (
                  <option key={k} value={k}>
                    {LESSON_LEVEL_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-1">
            <h2 className="text-head font-semibold">ステップ</h2>
            <p className="text-small text-ink-3">新人は一枚ずつ送りながら見ます。題と本文を両方空にして保存すると、そのステップは消えます。</p>
          </div>
          <ol className="flex flex-col gap-6">
            {l.steps.map((st, i) => (
              <li key={i} className="grid gap-2 sm:grid-cols-[28px_1fr]">
                <span className="tnum pt-1.5 text-small text-ink-3">{i + 1}</span>
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="text-small text-ink-3">
                    {KIND[st.kind]}
                    {st.cardId ? " · ナレッジから" : ""}
                    {st.caution ? <span className="text-danger"> · 食い違いの可能性あり</span> : null}
                  </div>
                  <Input name="step_heading" defaultValue={st.heading} aria-label={`ステップ${i + 1}の題`} />
                  <Textarea name="step_body" defaultValue={st.body} rows={Math.min(10, Math.max(3, Math.ceil(st.body.length / 60)))} aria-label={`ステップ${i + 1}の本文`} />
                  <label className="flex items-center gap-2">
                    <ClayMark size={16} />
                    <Input name="step_narration" defaultValue={st.narration ?? ""} placeholder="Clay のひとこと" aria-label={`ステップ${i + 1}で Clay が言うこと`} />
                  </label>
                </div>
              </li>
            ))}
          </ol>
          <div>
            <Button type="submit">保存</Button>
          </div>
        </form>

        <aside className="flex min-w-0 flex-col gap-8">
          <Thumb lesson={l} courseIndex={courseIndex} />

          <section className="flex flex-col gap-2">
            <h2 className="text-head font-semibold">ステップを足す</h2>
            <form action={async (fd: FormData) => {
              "use server";
              const cardId = String(fd.get("cardId") ?? "");
              await addStep(l.id, cardId || undefined);
            }} className="flex flex-col gap-2">
              <select name="cardId" className={select} aria-label="足すナレッジ" defaultValue="">
                <option value="">補足（白紙）</option>
                {topics.map((t) => (
                  <optgroup key={t} label={t}>
                    {usable
                      .filter((c) => c.topic === t)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {CARD_TYPE_LABEL[c.type]}｜{c.title.slice(0, 40)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              <div>
                <Button type="submit" variant="outline" size="sm">
                  足す
                </Button>
              </div>
            </form>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-head font-semibold">新人への指示</h2>
            <p className="text-small text-ink-3">教材の下に「{s.team.manager}さんから」として出ます。いつまでに見るか、実際の作業を誰とやるかなど。</p>
            {l.instructions.map((ins) => (
              <div key={ins.id} className="flex items-start gap-2 border-l-2 border-brand pl-2 text-body">
                <p className="flex-1">{ins.text}</p>
                <form action={removeInstruction.bind(null, l.id, ins.id)}>
                  <Button variant="ghost" size="icon-xs" type="submit" aria-label="指示を消す">
                    <Trash2 />
                  </Button>
                </form>
              </div>
            ))}
            <form action={addInstruction.bind(null, l.id)} className="flex flex-col gap-2">
              <Textarea name="text" rows={2} placeholder="例：配属3日目までに見てください。実際の締めは伊藤さんと一緒にやります。" />
              <div>
                <Button type="submit" variant="outline" size="sm">
                  指示を足す
                </Button>
              </div>
            </form>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-head font-semibold">資料</h2>
            {l.attachments.map((a) => (
              <div key={a.id} className="flex items-center gap-2 text-body">
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                <span className="text-small text-ink-3">{a.kind === "link" ? "リンク" : "ファイル"}</span>
                <form action={removeAttachment.bind(null, l.id, a.id)}>
                  <Button variant="ghost" size="icon-xs" type="submit" aria-label="資料を外す">
                    <Trash2 />
                  </Button>
                </form>
              </div>
            ))}
            <form action={addAttachment.bind(null, l.id)} className="flex flex-col gap-2">
              <Input name="name" placeholder="資料の名前（省略可）" />
              <Input name="link" placeholder="リンク（https://…）" />
              <FileField name="file" accept=".txt,.md,.csv" label="テキストのファイルを選ぶ（.txt .md .csv）" />
              <div>
                <Button type="submit" variant="outline" size="sm">
                  添付する
                </Button>
              </div>
            </form>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-head font-semibold">確認問題</h2>
            {l.quiz.length === 0 && <p className="text-small text-ink-3">ナレッジのステップを足すと、Clay が問題を作ります。</p>}
            <ol className="flex flex-col gap-3">
              {l.quiz.map((q) => (
                <li key={q.id} className="text-body">
                  <p className="font-medium leading-snug">{q.question}</p>
                  <ul className="mt-1 flex flex-col gap-0.5 text-small">
                    {q.options.map((o, i) => (
                      <li key={i} className={i === q.answer ? "text-ink" : "text-ink-3"}>
                        {i === q.answer ? "◯ " : "・ "}
                        {o}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </section>

          <form action={deleteLesson.bind(null, l.id)}>
            <Button variant="destructive" size="sm" type="submit">
              <Trash2 />
              この教材を削除
            </Button>
          </form>
        </aside>
      </div>
    </div>
  );
}
