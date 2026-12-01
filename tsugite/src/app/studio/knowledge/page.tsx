import Link from "next/link";
import { editCard, reviewCard } from "@/app/actions";
import { CardState } from "@/components/app/marks";
import { PageHead, Tabs } from "@/components/app/page-head";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { readStore } from "@/lib/store";
import { CARD_TYPE_LABEL, SOURCE_KIND_LABEL, type Card, type CardType } from "@/lib/types";

import { selectClass as select } from "@/components/app/fields";

export default async function Knowledge({ searchParams }: { searchParams: Promise<{ card?: string; topic?: string }> }) {
  const { card: openId, topic } = await searchParams;
  const s = readStore();
  const topics = [...new Set(s.cards.map((c) => c.topic))];
  const rows = s.cards.filter((c) => !topic || c.topic === topic).sort((a, b) => a.topic.localeCompare(b.topic) || a.type.localeCompare(b.type));
  const open = s.cards.find((c) => c.id === openId);
  const itemById = new Map(s.items.map((i) => [i.id, i]));
  const conflictOf = (c: Card) => s.cards.find((x) => x.id === c.conflictWith);
  const q = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    if (topic) p.set("topic", topic);
    for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
    const str = p.toString();
    return `/studio/knowledge${str ? `?${str}` : ""}`;
  };

  return (
    <div className="pb-16">
      <PageHead title="ナレッジ" sub={`チームのやり取りから取り出した知識 ${s.cards.length}件。Clay はここにあることだけを教えます。`} />
      <div className="mt-4">
        <Tabs active={topic ?? "all"} items={[{ key: "all", label: "すべて", href: "/studio/knowledge" }, ...topics.map((t) => ({ key: t, label: s.courses.find((c) => c.topic === t)?.title ?? t, href: `/studio/knowledge?topic=${encodeURIComponent(t)}` }))]} />
      </div>

      <div className={open ? "grid lg:grid-cols-[minmax(0,1fr)_420px]" : ""}>
        <div className="min-w-0 overflow-x-auto px-4 sm:px-6">
          <table className="mt-3 w-full min-w-[640px] text-body">
            <thead>
              <tr className="text-left text-small text-ink-3">
                <th className="w-[88px] py-1.5 font-normal">種類</th>
                <th className="py-1.5 font-normal">題</th>
                <th className="w-[120px] py-1.5 font-normal">トピック</th>
                <th className="w-[48px] py-1.5 text-right font-normal">出典</th>
                <th className="w-[92px] py-1.5 pl-3 font-normal">最後の根拠</th>
                <th className="w-[96px] py-1.5 font-normal">状態</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={`border-t border-line ${c.id === openId ? "bg-strong" : "hover:bg-sunk"} ${c.status === "rejected" || c.status === "outdated" ? "text-ink-3" : ""}`}>
                  <td className="py-1.5 pr-2 text-small text-ink-3">{CARD_TYPE_LABEL[c.type]}</td>
                  <td className="py-1.5 pr-3">
                    <Link href={q({ card: c.id })} className="line-clamp-1 hover:text-brand" scroll={false}>
                      {c.title}
                    </Link>
                  </td>
                  <td className="truncate py-1.5 pr-2 text-small text-ink-2">{s.courses.find((x) => x.topic === c.topic)?.title ?? c.topic}</td>
                  <td className="tnum py-1.5 text-right text-small text-ink-2">{c.evidence.length || "—"}</td>
                  <td className="tnum py-1.5 pl-3 text-small text-ink-3">{c.lastSeen.slice(0, 10)}</td>
                  <td className="py-1.5 text-small">
                    <CardState card={c} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {open && (
          <aside className="border-t border-line px-4 py-5 sm:px-6 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-1rem)] lg:overflow-y-auto lg:border-l lg:border-t-0" aria-label="ナレッジの詳細">
            <div className="flex items-start justify-between gap-2">
              <div className="text-small text-ink-3">
                {CARD_TYPE_LABEL[open.type]} · {open.topic} · {open.extractedBy === "manual" ? "管理者が追加" : open.extractedBy === "ai" ? "Clay（AI）が抽出" : "Clay（ルール）が抽出"}
              </div>
              <Link href={q({})} className="text-small text-ink-3 hover:text-ink" scroll={false}>
                閉じる
              </Link>
            </div>
            <h2 className="mt-1 text-head font-semibold leading-snug">{open.title}</h2>
            <div className="mt-1 text-small">
              <CardState card={open} />
              {open.reviewerNote && <span className="ml-2 text-ink-3">{open.reviewerNote}</span>}
            </div>
            <p className="mt-3 whitespace-pre-wrap text-body leading-relaxed text-ink-2">{open.body}</p>

            {conflictOf(open) && (
              <div className="mt-4 border-l-2 border-danger pl-3 text-body">
                <div className="text-small text-danger">もっと新しい記録と食い違っているかもしれません</div>
                <p className="mt-1 leading-relaxed text-ink-2">{conflictOf(open)!.title}</p>
                <Link href={q({ card: conflictOf(open)!.id })} className="text-small text-brand underline-offset-4 hover:underline" scroll={false}>
                  新しいほうを見る
                </Link>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              <form action={reviewCard.bind(null, open.id, "verify", undefined)}>
                <Button size="sm" type="submit">
                  合っている
                </Button>
              </form>
              <form action={reviewCard.bind(null, open.id, "outdated", undefined)}>
                <Button size="sm" variant="outline" type="submit">
                  もう古い
                </Button>
              </form>
              <form action={reviewCard.bind(null, open.id, "reject", undefined)}>
                <Button size="sm" variant="ghost" type="submit">
                  教えない
                </Button>
              </form>
              {open.status !== "unverified" && (
                <form action={reviewCard.bind(null, open.id, "unverify", undefined)}>
                  <Button size="sm" variant="ghost" type="submit">
                    未確認に戻す
                  </Button>
                </form>
              )}
            </div>

            <details className="mt-5">
              <summary className="cursor-pointer text-body text-ink-2">直す</summary>
              <form action={editCard} className="mt-2 flex flex-col gap-2">
                <input type="hidden" name="id" value={open.id} />
                <select name="type" defaultValue={open.type} className={select} aria-label="種類">
                  {(Object.keys(CARD_TYPE_LABEL) as CardType[]).map((k) => (
                    <option key={k} value={k}>
                      {CARD_TYPE_LABEL[k]}
                    </option>
                  ))}
                </select>
                <Input name="topic" defaultValue={open.topic} aria-label="トピック" />
                <Input name="title" defaultValue={open.title} aria-label="題" />
                <Textarea name="body" defaultValue={open.body} rows={6} aria-label="中身" />
                <div>
                  <Button size="sm" type="submit">
                    直して確認済みにする
                  </Button>
                </div>
              </form>
            </details>

            {open.evidence.length > 0 && (
              <section className="mt-6">
                <h3 className="label mb-2">出典</h3>
                <ul className="flex flex-col gap-3">
                  {open.evidence.map((e) => {
                    const it = itemById.get(e.itemId);
                    return (
                      <li key={e.itemId} className="text-body">
                        <div className="text-small text-ink-3">
                          {it ? `${SOURCE_KIND_LABEL[it.kind]} · ${it.place} · ${it.author} · ${it.date.slice(0, 10)}` : ""}
                        </div>
                        <p className="leading-relaxed text-ink-2">{it?.text ?? e.quote}</p>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
