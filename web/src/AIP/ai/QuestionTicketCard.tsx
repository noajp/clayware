'use client';

import { useEffect, useState } from 'react';
import { AiGraph, ExternalLink } from '@/ui/icons';
import { FONT } from '@/shared/designTokens';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { answerQuestionTicket, fetchQuestionTicketById, useQuestionTicket } from '@/AIP/ai/agentData';
import { questionTicketView } from '@/Function/shared/questionTicketModel';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/textarea';
import { Checkbox } from '@/ui/checkbox';

/**
 * Shared question ticket card (CUX-05 / CUX-20 / B12), rendered in three
 * surfaces: Inbox (`variant="inbox"`), Copilot chat, and Element AgentRunPanel
 * (`variant="inline"`). The answer travels the engine's `answer` entry verbatim.
 */
export function QuestionTicketCard({
  ticketId,
  variant = 'inline',
  onAnswered,
  nextWaiting,
  onWork,
}: {
  ticketId: string;
  variant?: 'inbox' | 'inline';
  /** The Element this question rests, once the ticket is read (null for chat). */
  onWork?: (elementId: string | null) => void;
  /** Called once the answer has landed on the server. */
  onAnswered?: () => void;
  /** Inbox-only: remaining unanswered questions in the queue. */
  nextWaiting?: { count: number; open: () => void } | null;
}) {
  const { t, locale } = useI18n();
  const { ticket, canAnswer, loading, error, refresh } = useQuestionTicket(ticketId);
  const [working, setWorking] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [freeText, setFreeText] = useState('');
  const [keep, setKeep] = useState(true);
  const workElementId = ticket?.element_id ?? null;
  useEffect(() => { if (ticket) onWork?.(workElementId); }, [ticket, workElementId, onWork]);

  if (error) return (
    <p role="alert" className={`flex items-center gap-2 ${FONT.sm} text-[var(--status-danger)]`}>
      {t('Could not read the question.')}
      <Button variant="ghost" size="xs" onClick={() => void refresh()}>{t('Retry')}</Button>
    </p>
  );
  if (loading && !ticket) return <p className={`${FONT.sm} text-muted-foreground`}>{t('Opening…')}</p>;
  if (!ticket) return <p className={`${FONT.sm} text-muted-foreground`}>{t('This question is no longer available.')}</p>;

  const view = questionTicketView(ticket);
  const isChatTicket = !ticket.element_id;
  const when = (iso: string) => new Date(iso).toLocaleString(locale);
  const statusLine =
    view.status === 'open' ? t('Waiting for your answer until {time}', { time: when(view.expiresAt) })
    : view.status === 'answered' ? t('Answered — the work has resumed')
    : isChatTicket ? t('Expired without an answer — ask again in chat')
    : t('Expired without an answer — the work ended as blocked');
  const statusTone = view.status === 'open' ? 'text-[var(--status-info)]'
    : view.status === 'answered' ? 'text-[var(--status-success)]'
    : 'text-[var(--status-danger)]';

  const answer = async (choice: { option?: string; text?: string }) => {
    setFailed(false);
    setWorking(true);
    setSending(choice.option ?? choice.text ?? null);
    try {
      await answerQuestionTicket({
        runId: ticket.run_id,
        ticketId: ticket.id,
        ...choice,
        ...(view.standingTopic && !keep ? { keep: false } : {}),
      });
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const now = await fetchQuestionTicketById(ticket.id).catch(() => null);
        if (!now || now.status !== 'open') break;
      }
      await refresh();
      onAnswered?.();
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
      setSending(null);
    }
  };

  const compact = variant === 'inline';

  return (
    <div className={compact ? 'space-y-3 rounded-lg border border-border/60 bg-card p-3.5' : 'space-y-6'}>
      <section className={compact ? '' : 'ai-surface p-5'}>
        <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-[var(--accent-default)]">
          <AiGraph size={14} />
          <span>{t('Agent')}</span>
        </div>
        {compact ? (
          <p className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">{view.question}</p>
        ) : (
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-foreground">{view.question}</h1>
        )}
        <p className={`mt-1.5 ${FONT.sm} ${statusTone}`}>{statusLine}</p>
        {view.decision && (
          <p className="mt-2.5 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">{view.decision}</p>
        )}
        {view.links.length > 0 && (
          <ul className="mt-2.5 space-y-1">
            {view.links.map((l, i) => (
              <li key={i} className={FONT.sm}>
                {l.url ? (
                  <a href={l.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent-default)] hover:underline">
                    {l.label}<ExternalLink size={12} />
                  </a>
                ) : (
                  <span className="text-foreground/80">{l.label}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {view.tried && (
          <div className="mt-3 border-t border-[var(--border-subtle)] pt-2.5">
            <h2 className="text-[12px] font-medium text-foreground">{t('What the agent tried first')}</h2>
            <p className={`mt-1 whitespace-pre-wrap ${FONT.sm} text-muted-foreground`}>{view.tried}</p>
          </div>
        )}
      </section>

      {view.status === 'answered' && view.answer && (
        <div>
          <h2 className="text-[12px] font-medium text-muted-foreground">{t('Your answer')}</h2>
          <p className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/95">{view.answer}</p>
        </div>
      )}

      {view.status === 'answered' && nextWaiting !== undefined && (
        <div>
          {nextWaiting
            ? <Button variant="primary" size="sm" onClick={nextWaiting.open}>{t('Next question ({count} waiting)', { count: nextWaiting.count })}</Button>
            : <p className={`${FONT.sm} text-muted-foreground`}>{t('Nothing else is waiting on you.')}</p>}
        </div>
      )}

      {view.status === 'open' && !canAnswer && (
        <p className={`${FONT.sm} text-muted-foreground`}>
          {t('Only the person who started this run can answer it.')}
        </p>
      )}

      {view.status === 'open' && canAnswer && (
        <div className="space-y-3">
          {view.options.length > 0 && (
            <div className="flex flex-wrap items-start gap-2">
              {view.options.map((o) => (
                <Button key={o.label} variant={sending === o.label || o.recommended ? 'primary' : 'secondary'} size={compact ? 'sm' : 'md'} disabled={working}
                  aria-pressed={sending === o.label}
                  onClick={() => void answer({ option: o.label })} className="gap-2">
                  <span>{o.label}</span>
                  {o.recommended && (
                    <span className="rounded-[4px] bg-primary-foreground/20 px-1.5 py-0.5 text-[10.5px] font-medium text-primary-foreground">
                      {t('Recommended')}
                    </span>
                  )}
                </Button>
              ))}
            </div>
          )}
          <div>
            <label htmlFor={`question-free-${ticket.id}`} className={`${FONT.sm} text-muted-foreground`}>
              {t(view.options.length ? 'Or answer in your own words' : 'Answer in your own words')}
            </label>
            <Textarea id={`question-free-${ticket.id}`} value={freeText} rows={compact ? 2 : 3} disabled={working}
              onChange={(e) => setFreeText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing && freeText.trim() && !working) {
                  e.preventDefault();
                  void answer({ text: freeText });
                }
              }}
              className="mt-1.5" />
            <div className="mt-2 flex items-center gap-2">
              <Button variant="primary" size="sm" disabled={working || !freeText.trim()} onClick={() => void answer({ text: freeText })}>
                {t('Send answer')}
              </Button>
              <span className="text-[11px] text-muted-foreground/70">
                <kbd className="kbd-key">⌘↵</kbd>
              </span>
            </div>
          </div>
          {view.standingTopic && (
            <label className={`flex items-start gap-2 ${FONT.sm} text-muted-foreground`}>
              <Checkbox checked={keep} disabled={working} onChange={(e) => setKeep(e.target.checked)} className="mt-0.5" />
              <span>{t('Use this answer from now on, so it is not asked again ({topic}). A rule already kept for this topic stays as it is.', { topic: view.standingTopic })}</span>
            </label>
          )}
          {working && <p role="status" className={`${FONT.sm} text-[var(--status-info)]`}>{t('Sending your answer…')}</p>}
          {failed && <p role="alert" className={`${FONT.sm} text-[var(--status-danger)]`}>{t('Could not send the answer. Try again.')}</p>}
        </div>
      )}
    </div>
  );
}
