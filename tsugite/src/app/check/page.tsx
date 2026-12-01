import Link from "next/link";
import { CardState, ClayMark } from "@/components/app/marks";
import { PageHead } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { search } from "@/lib/ask";
import { keySentence } from "@/lib/curriculum";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL } from "@/lib/types";

export default async function Check({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const s = readStore();
  const published = s.lessons.filter((l) => l.status === "published");
  const visible = s.cards.filter((c) => published.some((l) => l.cardIds.includes(c.id)));
  const hits = q ? search(visible, q, { boostRisk: true, limit: 8 }) : [];
  const lessonOf = (cardId: string) => published.find((l) => l.cardIds.includes(cardId) && l.courseId !== "cr_overview") ?? published.find((l) => l.cardIds.includes(cardId));

  return (
    <div className="pb-12">
      <PageHead title="作業前チェック" sub="これからやる作業を書くと、過去の落とし穴と手順を先に見せます。知らないことは聞けないので、Clay が先回りします。" />
      <form className="mt-5 flex max-w-[640px] gap-2 px-4 sm:px-6" action="/check">
        <Input name="q" defaultValue={q} placeholder="例：ヤマセ商事の受注を入力する、月末締め、赤伝を起票する" aria-label="これからやる作業" />
        <Button type="submit">確かめる</Button>
      </form>

      {q && (
        <div className="mt-6 max-w-[760px] px-4 sm:px-6">
          {hits.length === 0 ? (
            <div className="flex items-start gap-2.5 text-body text-ink-2">
              <ClayMark size={24} />
              <p>この作業についての記録は見つかりませんでした。初めての作業なら、始める前に周りの人に一言かけてください。</p>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2.5 text-body text-ink-2">
                <ClayMark size={24} />
                <p>「{q}」の前に見ておくとよいものです。上ほど関係が深いものです。</p>
              </div>
              <ol className="mt-4 divide-y divide-line">
                {hits.map(({ card }) => {
                  const l = lessonOf(card.id);
                  return (
                    <li key={card.id} className="grid gap-1 py-3 sm:grid-cols-[96px_1fr] sm:gap-4">
                      <div className={card.type === "pitfall" || card.type === "case" ? "text-small font-medium text-ink" : "text-small text-ink-3"}>{CARD_TYPE_LABEL[card.type]}</div>
                      <div>
                        <div className="text-body font-medium leading-snug">{card.title}</div>
                        <p className="mt-0.5 text-body leading-relaxed text-ink-2">{keySentence(card, 160)}</p>
                        <div className="mt-1 flex gap-3 text-small text-ink-3">
                          <CardState card={card} />
                          {l && (
                            <Link href={`/watch/${l.id}`} className="text-brand underline-offset-4 hover:underline">
                              教材で見る
                            </Link>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>
      )}
    </div>
  );
}
