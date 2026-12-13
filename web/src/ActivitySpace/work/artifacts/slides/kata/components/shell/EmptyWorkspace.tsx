"use client";

import { useKata } from "@/ActivitySpace/work/artifacts/slides/kata/store/useKata";
import { tx } from "@/ActivitySpace/work/artifacts/slides/kata/i18n";
import { Button } from '@/ui/button';

export function EmptyWorkspace() {
  const folders = useKata((s) => s.folders);
  const createFolder = useKata((s) => s.createFolder);
  const createFile = useKata((s) => s.createFile);
  return (
    <main className="flex flex-1 items-center justify-center bg-k-panel">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <h2 className="text-[18px] font-semibold tracking-[-0.01em]">{tx("資料を1つ作りましょう", "Create your first deck")}</h2>
        <p className="text-[13px] leading-relaxed text-k-ink-2">{tx("作ったら、右下の AI に議事録や文章を流すだけで、論点と順番の通ったスライドに組みます。", "Then paste meeting notes or any text into the AI at the bottom right, and Slides builds slides with clear points in a logical order.")}</p>
        <Button variant="primary" size="md" className="mt-2"
          onClick={() => createFile(folders[0]?.id ?? createFolder(tx("マイ資料", "My decks")))}
        >
          {tx("新しい資料を作る", "New deck")}
        </Button>
      </div>
    </main>
  );
}
