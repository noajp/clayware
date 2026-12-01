"use client";

import { useState, useTransition } from "react";
import { askClay } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ClayMark } from "./marks";

interface Turn {
  q: string;
  a: string;
  found: boolean;
  by: "rule" | "ai";
  sources: { id: string; title: string }[];
}

/** Ask Clay about the team's work. Answers come only from distributed knowledge. */
export function AskClay({ lessonId, placeholder, suggestions = [] }: { lessonId?: string; placeholder?: string; suggestions?: string[] }) {
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, start] = useTransition();

  const send = (text: string) => {
    const question = text.trim();
    if (!question) return;
    start(async () => {
      const r = await askClay(question, lessonId);
      setTurns((t) => [...t, { q: question, a: r.answer, found: r.found, by: r.by, sources: r.cardIds.map((id) => ({ id, title: r.titles[id] ?? "" })) }]);
      setQ("");
    });
  };

  return (
    <div className="flex flex-col gap-4">
      {turns.map((t, i) => (
        <div key={i} className="flex flex-col gap-2">
          <p className="self-end rounded-control bg-sunk px-3 py-1.5 text-body text-ink">{t.q}</p>
          <div className="flex items-start gap-2.5">
            <ClayMark size={24} />
            <div className="min-w-0 text-body leading-relaxed text-ink-2">
              <p className="whitespace-pre-wrap">{t.a}</p>
              {t.sources.length > 0 && (
                <ul className="mt-1.5 flex flex-col gap-0.5 text-small text-ink-3">
                  {t.sources.map((s) => (
                    <li key={s.id}>根拠：{s.title}</li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-small text-ink-4">{t.by === "ai" ? "Clay（AI）がナレッジから答えました" : "Clay がナレッジから近いものを引きました"}</p>
            </div>
          </div>
        </div>
      ))}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <Textarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder ?? "聞きにくいことも、Clay にならいつでも聞けます"}
          rows={2}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(q);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || !q.trim()}>
            {pending ? "Clay が探しています…" : "聞く"}
          </Button>
          {turns.length === 0 &&
            suggestions.map((s) => (
              <button key={s} type="button" onClick={() => send(s)} className="h-7 rounded-control px-2 text-small text-ink-3 hover:bg-sunk hover:text-ink">
                {s}
              </button>
            ))}
        </div>
      </form>
    </div>
  );
}
