import { AskClay } from "@/components/app/ask-clay";
import { PageHead } from "@/components/app/page-head";
import { readStore } from "@/lib/store";

export default function Ask() {
  const s = readStore();
  const published = new Set(s.lessons.filter((l) => l.status === "published").flatMap((l) => l.cardIds));
  const asked = s.cards.filter((c) => c.question && published.has(c.id)).slice(0, 4);
  return (
    <div className="pb-12">
      <PageHead title="Clay に聞く" sub="忙しそうで聞けないこと、今さら聞けないことを聞いてください。Clay はチームのやり取りに残っていることだけを答え、根拠も示します。" />
      <div className="mt-6 max-w-[720px] px-4 sm:px-6">
        <AskClay suggestions={asked.map((c) => c.title.replace(/[?？]$/u, "？"))} />
      </div>
    </div>
  );
}
