"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { recordProgress } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CARD_TYPE_LABEL, type Lesson, type LessonStep } from "@/lib/types";
import { ClayMark } from "./marks";

const KIND_LABEL: Record<LessonStep["kind"], string> = { ...CARD_TYPE_LABEL, map: "全体の地図", people: "人", note: "補足" };

function StepFace({ step }: { step: LessonStep }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-[17px] font-semibold leading-snug sm:text-[19px]">{step.heading}</h3>
      {step.caution && (
        <p className="flex items-start gap-2 text-small text-danger">
          <span aria-hidden className="mt-1.5 inline-block size-2 shrink-0 rotate-45 bg-danger" />
          {step.caution}
        </p>
      )}
      {step.lines ? (
        <ol className="flex flex-col gap-1.5 text-[14px] leading-relaxed">
          {step.lines.map((l, i) => (
            <li key={i} className="grid grid-cols-[1.5rem_1fr] gap-1">
              <span className="tnum text-ink-3">{i + 1}</span>
              <span>{l}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="whitespace-pre-wrap text-[14px] leading-relaxed">{step.body}</p>
      )}
      {step.links && step.links.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-small">
          {step.links.map((l) => (
            <Link key={l.lessonId + l.label} href={`/watch/${l.lessonId}`} className="text-brand underline-offset-4 hover:underline">
              {l.label}へ
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export function Player({ lesson, nextId }: { lesson: Lesson; nextId?: string }) {
  const quizCount = lesson.quiz.length;
  const total = lesson.steps.length + quizCount + 1; // steps, questions, the end
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [, start] = useTransition();
  const go = useCallback((d: number) => setI((x) => Math.min(total - 1, Math.max(0, x + d))), [total]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, textarea")) return;
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const isStep = i < lesson.steps.length;
  const qi = i - lesson.steps.length;
  const q = !isStep && qi < quizCount ? lesson.quiz[qi] : undefined;
  const isEnd = i === total - 1;
  const correct = lesson.quiz.filter((x) => picked[x.id] === x.answer).length;

  useEffect(() => {
    if (isEnd) start(() => recordProgress(lesson.id, correct, quizCount));
  }, [isEnd, lesson.id, correct, quizCount]);

  const narration = isStep
    ? lesson.steps[i].narration
    : q
      ? picked[q.id] === undefined
        ? "確かめてみましょう。間違えても大丈夫です。"
        : picked[q.id] === q.answer
          ? "その通りです。"
          : "惜しい。正しい答えと、その理由を見てください。"
      : correct === quizCount
        ? "よくできました。この教材はおしまいです。"
        : "お疲れさまでした。間違えたところは、もう一度見返すと身につきます。";

  const label = isStep ? KIND_LABEL[lesson.steps[i].kind] : q ? "確認問題" : "おわり";

  return (
    <div>
      <div className="relative flex min-h-[320px] flex-col overflow-hidden rounded-thumb bg-sunk sm:aspect-video sm:min-h-0">
        <div className="flex items-center justify-between px-5 pt-4 text-small text-ink-3 sm:px-8 sm:pt-6">
          <span className="label">{label}</span>
          <span className="tnum">
            {i + 1} / {total}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 sm:px-8">
          {isStep && <StepFace step={lesson.steps[i]} />}
          {q && (
            <div className="flex flex-col gap-3">
              <h3 className="text-[17px] font-semibold leading-snug">{q.question}</h3>
              <div className="flex flex-col gap-2" role="radiogroup" aria-label="選択肢">
                {q.options.map((o, oi) => {
                  const chosen = picked[q.id];
                  const answered = chosen !== undefined;
                  const right = oi === q.answer;
                  return (
                    <button
                      key={oi}
                      type="button"
                      role="radio"
                      aria-checked={chosen === oi}
                      disabled={answered}
                      onClick={() => setPicked((p) => ({ ...p, [q.id]: oi }))}
                      className={cn(
                        "flex items-start gap-2 rounded-control border px-3 py-2 text-left text-[14px] leading-relaxed transition-colors",
                        !answered && "border-line-strong bg-island hover:border-brand",
                        answered && right && "border-brand bg-brand-wash",
                        answered && !right && chosen === oi && "border-danger bg-danger-wash",
                        answered && !right && chosen !== oi && "border-line bg-island text-ink-3",
                      )}
                    >
                      <span className="mt-1 flex size-3.5 shrink-0 items-center justify-center">
                        {answered && right ? <Check className="size-3.5 text-brand" /> : answered && chosen === oi ? <X className="size-3.5 text-danger" /> : <span className="size-3 rounded-full border border-ink-3" />}
                      </span>
                      {o}
                    </button>
                  );
                })}
              </div>
              {picked[q.id] !== undefined && <p className="text-small leading-relaxed text-ink-2">根拠：{q.explain}</p>}
            </div>
          )}
          {isEnd && (
            <div className="flex flex-col gap-3">
              <h3 className="text-[19px] font-semibold">おつかれさまでした</h3>
              {quizCount > 0 && (
                <p className="tnum text-[14px]">
                  確認問題 {quizCount}問中 {correct}問 正解
                </p>
              )}
              <div className="flex gap-2">
                {nextId && (
                  <Link href={`/watch/${nextId}`} className="inline-flex h-8 items-center gap-1.5 rounded-control bg-brand px-3 text-body font-medium text-white hover:bg-brand-hover">
                    次の教材へ <ArrowRight className="size-4" />
                  </Link>
                )}
                <Button variant="outline" onClick={() => setI(0)}>
                  最初から見る
                </Button>
              </div>
            </div>
          )}
        </div>
        <div className="flex items-start gap-2.5 border-t border-line px-5 py-3 sm:px-8">
          <ClayMark size={24} />
          <p className="text-body leading-relaxed text-ink-2">{narration}</p>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <Button variant="ghost" onClick={() => go(-1)} disabled={i === 0}>
          <ArrowLeft />
          前へ
        </Button>
        <Button onClick={() => go(1)} disabled={isEnd || (!!q && picked[q.id] === undefined)}>
          次へ
          <ArrowRight />
        </Button>
        <span className="hidden text-small text-ink-4 sm:inline">← → キーでも送れます</span>
        <div className="flex flex-1 items-center gap-1" aria-hidden>
          {Array.from({ length: total }).map((_, k) => (
            <span key={k} className={cn("h-[3px] flex-1 rounded-full", k <= i ? "bg-brand" : "bg-strong")} />
          ))}
        </div>
      </div>
    </div>
  );
}
