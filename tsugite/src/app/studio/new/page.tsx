import { addKnowledge, createLesson } from "@/app/actions";
import { CardState, ClayMark } from "@/components/app/marks";
import { PageHead, Tabs } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { aiAvailable } from "@/lib/ai";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL, type CardType } from "@/lib/types";

import { selectClass as select } from "@/components/app/fields";

function CourseFields({ courses }: { courses: { id: string; title: string }[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1">
        <span className="label">入れるコース</span>
        <select name="courseId" className={select} defaultValue={courses[0]?.id}>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">新しいコースを作るなら、その名前</span>
        <Input name="newCourse" placeholder="例：取引先ごとの決まり" />
      </label>
    </div>
  );
}

export default async function Create({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab = "clay" } = await searchParams;
  const s = readStore();
  const cards = s.cards.filter((c) => c.status !== "rejected" && c.status !== "outdated");
  const topics = [...new Set(cards.map((c) => c.topic))];
  const courses = s.courses.map((c) => ({ id: c.id, title: c.title }));

  return (
    <div className="pb-16">
      <PageHead title="作成" sub="教材を作るか、ナレッジを足します。作ったものは下書きになり、配布するまで新人には見えません。" />
      <div className="mt-4">
        <Tabs
          active={tab}
          items={[
            { key: "clay", label: "Clay に下書きを頼む", href: "/studio/new?tab=clay" },
            { key: "blank", label: "白紙から書く", href: "/studio/new?tab=blank" },
            { key: "knowledge", label: "ナレッジを足す", href: "/studio/new?tab=knowledge" },
          ]}
        />
      </div>

      {tab === "clay" && (
        <form action={createLesson} className="mt-6 flex max-w-[760px] flex-col gap-5 px-4 sm:px-6">
          <input type="hidden" name="mode" value="clay" />
          <div className="flex items-start gap-2.5 text-body leading-relaxed text-ink-2">
            <ClayMark size={24} />
            <p>
              教材にしたいナレッジを選んでください。全体 → 流れ → 判断 → 落とし穴の順に並べて、私のひとことと確認問題を付けます。
              {aiAvailable() ? "" : "（AI キーが未設定なので、選んだナレッジを教える順に並べる下書きになります）"}
            </p>
          </div>
          <label className="flex flex-col gap-1">
            <span className="label">題（省略すると Clay が付けます）</span>
            <Input name="title" placeholder="例：月末締めを一人で回す" />
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="label mb-1">使うナレッジ</legend>
            <div className="max-h-[420px] overflow-y-auto rounded-control border border-line-strong">
              {topics.map((t) => (
                <div key={t}>
                  <div className="sticky top-0 bg-sunk px-3 py-1 text-small font-medium text-ink-2">{s.courses.find((c) => c.topic === t)?.title ?? t}</div>
                  {cards
                    .filter((c) => c.topic === t)
                    .map((c) => (
                      <label key={c.id} className="grid cursor-pointer grid-cols-[20px_72px_1fr_auto] items-start gap-2 border-t border-line px-3 py-1.5 text-body first:border-t-0 hover:bg-sunk">
                        <input type="checkbox" name="cardIds" value={c.id} className="mt-1 accent-[var(--accent)]" />
                        <span className="text-small text-ink-3">{CARD_TYPE_LABEL[c.type]}</span>
                        <span className="min-w-0 leading-snug">{c.title}</span>
                        <span className="text-small">
                          <CardState card={c} />
                        </span>
                      </label>
                    ))}
                </div>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="label">Clay への注文と、新人への指示（省略可）</span>
            <Textarea name="instruction" rows={2} placeholder="例：3月の締めを一人でやる前に見てほしい。実際の締めは伊藤さんと一緒に。" />
          </label>
          <CourseFields courses={courses} />
          <div>
            <Button type="submit">
              <ClayMark size={16} />
              Clay に下書きを頼む
            </Button>
          </div>
        </form>
      )}

      {tab === "blank" && (
        <form action={createLesson} className="mt-6 flex max-w-[760px] flex-col gap-4 px-4 sm:px-6">
          <input type="hidden" name="mode" value="blank" />
          <label className="flex flex-col gap-1">
            <span className="label">題</span>
            <Input name="title" required placeholder="例：配属初日にやること" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">本文</span>
            <Textarea name="body" rows={8} placeholder="ステップは後から足せます。" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">新人への指示（省略可）</span>
            <Textarea name="instruction" rows={2} />
          </label>
          <CourseFields courses={courses} />
          <div>
            <Button type="submit">下書きを作る</Button>
          </div>
        </form>
      )}

      {tab === "knowledge" && (
        <form action={addKnowledge} className="mt-6 flex max-w-[760px] flex-col gap-4 px-4 sm:px-6">
          <p className="text-body text-ink-2">記録に残っていない知識を、管理者が直接足します。足したものは確認済みとして扱い、Clay が教材に組み込みます。</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="label">種類</span>
              <select name="type" className={select} defaultValue="procedure">
                {(Object.keys(CARD_TYPE_LABEL) as CardType[]).map((k) => (
                  <option key={k} value={k}>
                    {CARD_TYPE_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label">トピック</span>
              <Input name="topic" list="topics" placeholder="既存のトピックか、新しい名前" />
              <datalist id="topics">
                {topics.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
          </div>
          <label className="flex flex-col gap-1">
            <span className="label">題（新人が聞きそうな問いの形がおすすめ）</span>
            <Input name="title" required placeholder="例：FAXで届いた発注の読み方は？" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="label">中身</span>
            <Textarea name="body" required rows={6} />
          </label>
          <div>
            <Button type="submit">ナレッジを足す</Button>
          </div>
        </form>
      )}
    </div>
  );
}
