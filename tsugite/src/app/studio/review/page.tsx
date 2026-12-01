import Link from "next/link";
import { reviewCard, settleConflictGroup } from "@/app/actions";
import { ClayMark } from "@/components/app/marks";
import { PageHead } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { reliance } from "@/lib/insights";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL, type Card } from "@/lib/types";

const BATCH = 5;

/**
 * The veteran's queue. Five at a time, each answerable in seconds:
 * contradictions first, then knowledge only one person ever said, in the
 * order of the topics that rely on one person most.
 */
type Entry = { card: Card; olders?: Card[]; newer?: Card };

function queue(cards: Card[], order: string[]): Entry[] {
  const rank = (c: Card) => (c.alerts.includes("conflict") ? 0 : c.alerts.includes("old") ? 1 : c.evidence.length <= 1 ? 2 : 3);
  const topicRank = (c: Card) => {
    const i = order.indexOf(c.topic);
    return i < 0 ? 99 : i;
  };
  const open = cards.filter((c) => c.status === "unverified").sort((a, b) => rank(a) - rank(b) || topicRank(a) - topicRank(b));
  // Old records that the same newer record contradicts are one decision.
  const out: Entry[] = [];
  const grouped = new Set<string>();
  for (const c of open) {
    if (grouped.has(c.id)) continue;
    const newer = c.conflictWith ? cards.find((x) => x.id === c.conflictWith) : undefined;
    if (newer) {
      const olders = open.filter((o) => o.conflictWith === newer.id);
      olders.forEach((o) => grouped.add(o.id));
      out.push({ card: c, olders, newer });
    } else out.push({ card: c });
  }
  return out;
}

export default function Review() {
  const s = readStore();
  const order = reliance(s.cards, s.items).map((r) => r.topic);
  const all = queue(s.cards, order);
  const batch = all.slice(0, BATCH);
  const reviewed = s.cards.filter((c) => c.reviewedAt).length;

  return (
    <div className="pb-16">
      <PageHead
        title="確認待ち"
        sub={`ベテランに見てもらう束です。5件ずつ、1件数秒で済むように並べています。残り ${all.length}件 · 確認済み ${reviewed}件`}
      />
      {batch.length === 0 ? (
        <div className="mt-6 flex items-start gap-2.5 px-4 text-body text-ink-2 sm:px-6">
          <ClayMark size={24} />
          <p>確認待ちはありません。新しい素材を取り込むと、ここにまた並びます。</p>
        </div>
      ) : (
        <>
          <div className="mt-5 flex items-start gap-2.5 px-4 text-body leading-relaxed text-ink-2 sm:px-6">
            <ClayMark size={24} />
            <p>この{batch.length}件で約{Math.max(1, Math.round(batch.reduce((n, e) => n + (e.olders?.length ?? 1), 0) * 0.3))}分です。読んで、合っているかだけ押してください。直したいときは「直す」から一行で。</p>
          </div>
          <ol className="mt-4 flex flex-col">
            {batch.map(({ card: c, olders = [], newer }, k) => {
              return (
                <li key={c.id} className="border-t border-line px-4 py-5 sm:px-6">
                  <div className="flex items-baseline gap-3 text-small text-ink-3">
                    <span className="tnum">{k + 1}</span>
                    <span>{CARD_TYPE_LABEL[c.type]}</span>
                    <span>{c.topic}</span>
                    <span>出典 {c.evidence.length}件</span>
                  </div>
                  {newer ? (
                    <div className="mt-2 grid gap-4 md:grid-cols-2">
                      <div className="flex flex-col gap-3">
                        {olders.map((o) => (
                          <div key={o.id}>
                            <div className="text-small text-danger">古い記録（{o.lastSeen.slice(0, 10)}）</div>
                            <div className="mt-0.5 font-medium leading-snug">{o.title}</div>
                            <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-body leading-relaxed text-ink-2">{o.body}</p>
                          </div>
                        ))}
                      </div>
                      <div>
                        <div className="text-small text-ink-3">新しい記録（{newer.firstSeen.slice(0, 10)}）</div>
                        <div className="mt-0.5 font-medium leading-snug">{newer.title}</div>
                        <p className="mt-1 line-clamp-5 whitespace-pre-wrap text-body leading-relaxed text-ink-2">{newer.body}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 md:col-span-2">
                        <span className="self-center text-body text-ink-2">{olders.length > 1 ? `今の正解は？（古い記録${olders.length}件をまとめて決めます）` : "今の正解は？"}</span>
                        <form action={settleConflictGroup.bind(null, newer.id, "newer")}>
                          <Button size="sm" type="submit">
                            新しいほう
                          </Button>
                        </form>
                        <form action={settleConflictGroup.bind(null, newer.id, "older")}>
                          <Button size="sm" variant="outline" type="submit">
                            古いほうのまま
                          </Button>
                        </form>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <div className="font-medium leading-snug">{c.title}</div>
                      <p className="mt-1 line-clamp-6 whitespace-pre-wrap text-body leading-relaxed text-ink-2">{c.body}</p>
                      {c.alerts.includes("old") && <p className="mt-1 text-small text-danger">最後の根拠が3年以上前です（{c.lastSeen.slice(0, 10)}）</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <form action={reviewCard.bind(null, c.id, "verify", undefined)}>
                          <Button size="sm" type="submit">
                            合っている
                          </Button>
                        </form>
                        <form action={reviewCard.bind(null, c.id, "outdated", undefined)}>
                          <Button size="sm" variant="outline" type="submit">
                            もう古い
                          </Button>
                        </form>
                        <form action={reviewCard.bind(null, c.id, "reject", undefined)}>
                          <Button size="sm" variant="ghost" type="submit">
                            教えない
                          </Button>
                        </form>
                        <Link href={`/studio/knowledge?card=${c.id}`} className="inline-flex h-7 items-center rounded-control px-2.5 text-small text-ink-2 hover:bg-sunk hover:text-ink">
                          直す
                        </Link>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
