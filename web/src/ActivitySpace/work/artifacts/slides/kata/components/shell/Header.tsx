"use client";

import { useCallback, useRef, useState } from "react";
import { ChevronDown, Play } from '@/ui/icons';
import { Button } from '@/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuIcon } from '@/ui/icons/MenuIcon';
import { useKata } from "@/ActivitySpace/work/artifacts/slides/kata/store/useKata";
import { useDeckView } from "@/ActivitySpace/work/artifacts/slides/kata/components/useDeckView";
import { exportPptx } from "@/ActivitySpace/work/artifacts/slides/kata/export/pptx";
import { inlineDeck } from "@/ActivitySpace/work/artifacts/slides/deckAssets";
import { toKataJson } from "@/ActivitySpace/work/artifacts/slides/kata/model/kataFile";
import { PresentMode } from "@/ActivitySpace/work/artifacts/slides/kata/components/stage/PresentMode";
import { tx } from "@/ActivitySpace/work/artifacts/slides/kata/i18n";

export function Header() {
  const view = useDeckView();
  const folders = useKata((s) => s.folders);
  const renameFile = useKata((s) => s.renameFile);
  const [editing, setEditing] = useState(false);
  const presenting = useKata((s) => s.presenting);
  const setPresenting = useKata((s) => s.setPresenting);
  const cancelRename = useRef(false);
  const stopPresenting = useCallback(() => setPresenting(false), [setPresenting]);
  const folder = view ? folders.find((f) => f.id === view.file.folderId) : null;

  return (
    <header className="flex h-11 shrink-0 items-center justify-between pl-4 pr-2">
      <div className="flex min-w-0 items-center gap-3">
        {view ? (
          <div className="flex min-w-0 items-center gap-2 text-[13px]">
            <span className="truncate text-k-ink-3">{folder?.name}</span>
            <span className="text-k-ink-3">/</span>
            {editing ? (
              <input
                autoFocus
                defaultValue={view.file.name}
                aria-label={tx("ファイル名", "File name")}
                className="w-56 rounded-md bg-k-panel px-2 py-1 text-[13px] font-medium"
                onBlur={(e) => {
                  if (!cancelRename.current) renameFile(view.file.id, e.target.value);
                  cancelRename.current = false;
                  setEditing(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") {
                    cancelRename.current = true;
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
            ) : (
              <button type="button" onDoubleClick={() => setEditing(true)} title={tx("ダブルクリックで名前を変える", "Double-click to rename")} className="truncate rounded-md px-1 py-0.5 font-medium hover:bg-k-hover">
                {view.file.name}
              </button>
            )}
          </div>
        ) : null}
      </div>
      {view ? (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => setPresenting(true)}>
            <Play size={14} />
            {tx("発表", "Present")}
          </Button>
          <ExportMenu />
        </div>
      ) : null}
      {presenting ? <PresentMode onClose={stopPresenting} /> : null}
    </header>
  );
}

function ExportMenu() {
  const [busy, setBusy] = useState(false);
  const view = useDeckView();
  if (!view) return null;

  const exportPowerPoint = async () => {
    setBusy(true);
    try {
      await exportPptx(view.deck, view.tokens, view.roles, view.file.name);
      useKata.getState().notify(tx("「{name}.pptx」を書き出しました", "Exported “{name}.pptx”", { name: view.file.name }));
    } finally {
      setBusy(false);
    }
  };
  // 資料をそのまま渡せるファイルにする（Kata で開ける）。画像は中身ごと入れる
  const exportDeckFile = async () => {
    const blob = new Blob([toKataJson(view.file.name, await inlineDeck(view.deck), view.file.mix)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${view.file.name || "deck"}.kata.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="primary" size="sm">
          {busy ? tx("書き出し中…", "Exporting…") : tx("書き出す", "Export")}
          <ChevronDown size={12} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => void exportPowerPoint()}>
          <MenuIcon name="slide" />{tx("PowerPoint（.pptx）", "PowerPoint (.pptx)")}
        </DropdownMenuItem>
        {/* After the menu has closed, so the print dialog does not hold it open. */}
        <DropdownMenuItem onSelect={() => setTimeout(() => useKata.getState().printDeck(), 0)}>
          <MenuIcon name="export" />PDF
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void exportDeckFile()}>
          <MenuIcon name="document" />{tx("資料ファイル（.kata.json）", "Deck file (.kata.json)")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
