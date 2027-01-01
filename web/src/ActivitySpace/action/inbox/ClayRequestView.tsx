'use client';

import { Bot, CheckCircle2, Clock, Loader2, MessageSquare, XCircle } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { lineTitle, plainReply, type ClayLine, type ClayRequest, type ClayText } from '@/AIP/ai/clayRequestModel';
import { useOpenCopilotSession } from '@/AIP/ai/CopilotProvider';
import { CopilotApprovalInboxCard } from './CopilotApprovalInboxCard';
import { QuestionTicketInboxCard } from './QuestionTicketInboxCard';

/** Things named on a line, each translated, at most this many before "+n". */
const MADE_SHOWN = 3;

/** A request to the Agent in the Inbox reader: what was asked, what the Agent did,
 *  and — in the yellow box — what still waits on the person, answerable
 *  right there. Its answer closes the page; the whole conversation is one
 *  click away in the Agent screen. */
export function ClayRequestView({ request, onChanged, onViewChange }: {
  request: ClayRequest;
  /** An approval or answer landed: the Inbox re-reads the requests. */
  onChanged: () => void;
  onViewChange?: (view: string) => void;
}) {
  const { t, locale } = useI18n();
  const openSession = useOpenCopilotSession();
  const say = (text: ClayText) => t(text.message, text.values && Object.fromEntries(
    Object.entries(text.values).map(([k, v]) => [k, typeof v === 'string' ? v.split(', ').map((part) => t(part)).join(t(', ')) : v]),
  ));
  const openInAgent = request.sessionId && openSession
    ? () => { openSession(request.sessionId as string); onViewChange?.('ai'); }
    : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="gloss-bar flex h-12 flex-shrink-0 items-center gap-2 overflow-hidden bg-card px-4">
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">{t('Request to the Agent')}</span>
          {' · '}
          <time dateTime={request.at}>{new Date(request.at).toLocaleString(locale)}</time>
        </span>
        {openInAgent && (
          <Button variant="secondary" size="sm" onClick={openInAgent}>
            <MessageSquare size={14} />{t('Open in Agent')}
          </Button>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        <article className="mx-auto w-full max-w-3xl px-8 py-10 max-md:px-4 max-md:py-6">
          <section className="rounded-[10px] border border-[var(--border-default)] bg-[var(--surface-muted)]/40">
            <div className="px-6 py-5">
              <p className="text-[12px] text-muted-foreground">{t('You')}</p>
              <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-7 text-foreground">{request.asked}</p>
            </div>
            <div className="border-t border-[var(--border-subtle)] px-6 py-5">
              <p className="flex items-center text-foreground"><Bot size={18} aria-label="Agent" /></p>
              <ol className="mt-4 space-y-4">
                {request.lines.map((line, i) => <Line key={i} line={line} say={say} />)}
                {request.state === 'working' && (
                  <li className="flex gap-3">
                    <Loader2 size={18} className="mt-0.5 shrink-0 animate-spin text-[var(--accent-default)]" aria-hidden="true" />
                    <span className="text-[13px] font-medium text-foreground">{t('Working on it…')}</span>
                  </li>
                )}
                {request.lines.length === 0 && request.state !== 'working' && (
                  <li className="text-[13px] text-muted-foreground">{t('Answered without using any tools.')}</li>
                )}
              </ol>
              {request.waiting.length > 0 && (
                // The box hangs out by its padding and border, so its clock
                // sits in the same column as the icons above it.
                <div className="-mx-[13px] mt-5 rounded-[10px] border border-[var(--element-status-review)] px-3 py-3">
                  <p className="flex items-center gap-3 text-[13px] font-medium text-[var(--element-status-review-text)]">
                    <Clock size={18} className="shrink-0" aria-hidden="true" />{t('Waiting on you')}
                  </p>
                  <div className="mt-3 space-y-4 pl-[30px]">
                    {request.waiting.map((ask) => ask.kind === 'approval'
                      ? <CopilotApprovalInboxCard key={ask.id} actionId={ask.id} />
                      : <QuestionTicketInboxCard key={ask.id} ticketId={ask.id} onAnswered={onChanged} />)}
                  </div>
                </div>
              )}
              {request.reply && (
                <div className="mt-5">
                  <p className="text-[12px] text-muted-foreground">{t('The Agent’s answer')}</p>
                  <p className="mt-1.5 line-clamp-[12] whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/90">{plainReply(request.reply)}</p>
                </div>
              )}
            </div>
          </section>
        </article>
      </div>
    </div>
  );
}

function Line({ line, say }: { line: ClayLine; say: (text: ClayText) => string }) {
  const { t } = useI18n();
  const failed = line.kind === 'failed';
  const Icon = failed ? XCircle : CheckCircle2;
  const detail = line.kind === 'looked'
    ? t('{n} lookups', { n: line.count })
    : line.kind === 'wrote' && line.created.length
      ? line.created.slice(0, MADE_SHOWN).map((c) => c.displayId ? `${c.displayId} ${c.title}` : c.title).join('、')
        + (line.created.length > MADE_SHOWN ? ` +${line.created.length - MADE_SHOWN}` : '')
      : line.kind === 'wrote' && line.count > 1 ? t('{n} times', { n: line.count }) : null;
  return (
    <li className="flex gap-3">
      <Icon size={18} aria-hidden="true"
        className={failed ? 'mt-0.5 shrink-0 text-[var(--status-danger)]' : 'mt-0.5 shrink-0 text-[var(--accent-default)]'} />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-foreground">{say(lineTitle(line))}</span>
        {detail && <span className="mt-0.5 block break-words text-[13px] text-muted-foreground">{detail}</span>}
      </span>
    </li>
  );
}
