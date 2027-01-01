'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { Check, CheckCheck, Code, Copy, FileText, Globe, Pencil, Plus, RotateCcw, Search, Square, Trash2, Wrench, X } from '@/ui/icons';
import { formatAge } from '@/Function/shared/dateUtils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MarkdownLite } from '@/Function/shared/MarkdownLite';
import { ApprovalDecisionCard } from '@/Function/shared/ApprovalDecisionCard';
import type { AgentAction } from '@/types/database';
import type { ChatPlanStep, CopilotApproval, CopilotAttachment, CopilotConnectionProposal, CopilotCredentialAsk, CopilotMessage, ToolEvent } from './useClaywareCopilot';
import { standingFailures, workSummary, toolCardOf, type ToolCardKind } from './copilotToolCards';
import { ToolCallCard } from '@/Function/shared/ToolCallCard';
import { ThinkingTrace } from '@/Function/shared/ThinkingTrace';
import { splitAnswer } from './chartSpec';
import { joinCitedLines, leadOf, withoutSourceList } from './answerText';
import { ChatChoices } from './ChatChoices';
import { ChatElementList } from './ChatElementList';
import { ChatSchedule } from './ChatSchedule';
import { CHART_CARD_CLASS } from './chartColors';
import { CreatedEntities } from './CreatedEntityCard';
import { DeletedUndoCard } from './DeletedUndoCard';
import { flattenDeleted, type TurnBlock } from './copilotSteps';
import { RunAuditTimeline } from '@/Function/shared/RunAuditTimeline';
import { ChatPlan } from './ChatPlan';
import { useSteadyText } from './steadyText';
import { ChatRunCards, type ChatRunCardItem } from './ChatRunCard';
import { QuestionTicketCard } from './QuestionTicketCard';
import { StartRunsCard } from './StartRunsCard';
import { ConnectRequestCard } from '@/AIP/connectors/ConnectRequestCard';
import { CredentialRequestCard } from '@/AIP/connectors/CredentialRequestCard';
import { missingConnectors } from '@/AIP/harness/installFlow';
import { useIntegrations } from '@/AIP/connectors/data';
import { AiFace, faceOf } from './AiFace';
import { useAiDefinitions } from './aiCreatorData';
import { standingAiById } from './aiCreatorModel';

const ChatChart = dynamic(() => import('./ChatChart'), { ssr: false, loading: () => <div className={`h-52 ${CHART_CARD_CLASS}`} /> });

/** One turn of the conversation. The AI's answer is Markdown, rendered — no
 *  bare asterisks; its work shows as steps above it. Under each turn, as in
 *  Claude's chat: copy, and on the latest exchange retry (an answer) or edit
 *  (a question); the time shows beside them. */
export function CopilotMessageView({
  message, streaming, compact = false, named = true, onRetry, onEdit, onDecideApproval, canRememberApproval, spaceId, runId,
  onContinueConnection, onContinueCredential, onChartColors, onQuestionAnswered, onSavePlanAsElements, onPickChoice,
}: {
  message: CopilotMessage;
  streaming: boolean;
  /** The pop-up: a step smaller text and tighter bubbles than the Agent screen. */
  compact?: boolean;
  /** Whether the answer says which Agent wrote it: where the chat's header does not already. */
  named?: boolean;
  /** Present on the latest answer once it is in. */
  onRetry?: () => void;
  /** Records the person's chart colors on this answer (chart ordinal
   *  → the chart's whole next override record). Offered to the charts
   *  only once the message is settled. */
  onChartColors?: (chartIndex: number, colors: Record<string, string>) => void;
  /** Present on the latest question while nothing is streaming. */
  onEdit?: () => void;
  /** Present when an approval card on this answer can be decided now. */
  onDecideApproval?: (approval: CopilotApproval, approve: boolean, opts: { note?: string; remember?: string[] }) => void;
  /** Whether the viewer owns the Space (a standing approval is theirs to give). */
  canRememberApproval?: boolean;
  /** The conversation's Space — what a connection proposal's card reads and opens against. */
  spaceId?: string | null;
  /** The session's run id, for opening the collapsible execution audit log (G8). */
  runId?: string | null;
  /** Continue the work a connection proposal was waiting on (person-pressed). */
  onContinueConnection?: (proposal: CopilotConnectionProposal) => void;
  /** Continue the work a credential capture was waiting on (person-pressed). */
  onContinueCredential?: (ask: CopilotCredentialAsk) => void;
  /** Called after the person answers an ask_question card in this chat (CUX-05). */
  onQuestionAnswered?: () => void;
  /** Called when the person clicks "Save as Elements" on a settled ChatPlan (CUX-06). */
  onSavePlanAsElements?: (steps: readonly ChatPlanStep[]) => void;
  /** Called when the person picks an option from a ```choices card (UND-14). */
  onPickChoice?: (label: string) => void;
}) {
  const { t } = useI18n();
  const quick = useQuickTurn(streaming, !!message.content, (message.toolEvents?.length ?? 0) > 0);
  const { ais } = useAiDefinitions();
  const answeredBy = standingAiById(message.ai?.definitionId, ais);
  const [startedFromProposal, setStartedFromProposal] = useState<ChatRunCardItem[]>([]);
  if (message.role === 'user') {
    return (
      <div className="group flex flex-col items-end gap-1 animate-fade-in">
        {message.attachments?.length ? <AttachmentChips files={message.attachments} /> : null}
        {message.refs?.length ? (
          <div className="flex max-w-[82%] flex-wrap justify-end gap-1">
            {message.refs.map((r) => (
              <span key={`${r.kind}:${r.id}`} className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/40 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                <span>{r.kind === 'harness' ? '/' : '@'}</span>
                <span className="max-w-[160px] truncate">{r.title}</span>
              </span>
            ))}
          </div>
        ) : null}
        {message.content && (
          <div className={`max-w-[82%] whitespace-pre-wrap break-words rounded-[16px] rounded-br-[4px] bg-[var(--surface-muted)] text-foreground ${compact ? 'px-3 py-1.5 text-[12px] leading-[1.6]' : 'px-4 py-2.5 text-[15px] leading-[1.7] font-[450]'}`}>
            {message.content}
          </div>
        )}
        {/* The latest question keeps its row in view; earlier ones show it on hover. */}
        <div className={`flex items-center gap-0.5 transition-opacity ${onEdit ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`}>
          <CheckCheck size={12} className="text-muted-foreground/70" aria-label={t('Sent')} />
          {message.at != null && <span className="px-1 text-[11px] tabular-nums text-muted-foreground/70">{formatAge(new Date(message.at), true)}</span>}
          {message.content && <CopyButton text={message.content} />}
          {onEdit && <ActionButton label={t('Edit')} onClick={onEdit}><Pencil size={12} /></ActionButton>}
        </div>
      </div>
    );
  }
  const events = message.toolEvents ?? [];
  const settled = message.done && !streaming;
  // While the Agent works, its words and its calls show in the order they came;
  // the work itself shows only once the turn has run past a few seconds.
  const timeline = streaming ? message.timeline : undefined;
  return (
    <div className="group space-y-2.5">
      {message.ai && named && (
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <AiFace {...(answeredBy ? faceOf(answeredBy) : message.ai)} name={message.ai.name} size={18} />
          {message.ai.name}
        </div>
      )}
      {timeline ? (
        <LiveTurn timeline={timeline} events={events} shown={quick.shown} progress={message.progress} compact={compact} />
      ) : <>
      {(streaming ? quick.shown : !quick.quick) && (
        <ToolSteps events={events} live={streaming} answered={!!message.content} progress={message.progress} stopped={!!message.stopped}
          footer={settled && runId ? <RunAuditTimeline runId={runId} ownOnly /> : undefined} />
      )}
      {message.content && (
        <Answer content={settled && message.sources?.length ? joinCitedLines(withoutSourceList(message.content)) : message.content} chartColors={message.chartColors} settled={settled} compact={compact}
          writing={streaming && !message.done} onChartColors={settled ? onChartColors : undefined}
          onPickChoice={settled ? onPickChoice : undefined} />
      )}
      </>}
      {message.approvals?.map((a) => (
        <ApprovalCard key={a.inputHash} approval={a} canRemember={canRememberApproval}
          onDecide={onDecideApproval ? (approve, opts) => onDecideApproval(a, approve, opts) : undefined} />
      ))}
      {message.connections?.map((c, i) => (
        <ConnectProposalCard key={i} spaceId={spaceId ?? null} proposal={c}
          onContinue={onContinueConnection ? () => onContinueConnection(c) : undefined} />
      ))}
      {message.credentials?.map((c) => (
        <CredentialRequestCard key={c.requestId} spaceId={spaceId ?? null} requestId={c.requestId} label={c.label}
          onContinue={onContinueCredential ? () => onContinueCredential(c) : undefined} />
      ))}
      {message.questions?.map((q) => (
        <QuestionTicketCard key={q.ticketId} ticketId={q.ticketId} variant="inline" onAnswered={onQuestionAnswered} />
      ))}
      {settled && message.plan && message.plan.length > 0 && (
        <ChatPlan
          steps={message.plan}
          onSaveAsElements={onSavePlanAsElements ? () => onSavePlanAsElements(message.plan!) : undefined}
        />
      )}
      {message.startRequests?.map((proposal, i) => (
        <StartRunsCard
          key={i}
          proposal={proposal}
          spaceId={spaceId ?? null}
          triggeredFrom="chat"
          onStarted={(ids) => {
            setStartedFromProposal((prev) => [
              ...prev,
              ...ids.map((id) => ({
                elementId: id,
                title: proposal.titles[proposal.elementIds.indexOf(id)] || null,
              })),
            ]);
          }}
        />
      ))}
      {(() => {
        const waitingItems: ChatRunCardItem[] = (message.waitingRuns ?? [])
          .filter((w): w is typeof w & { elementId: string } => typeof w.elementId === 'string' && w.elementId.length > 0)
          .map((w) => ({ elementId: w.elementId, title: w.title }));
        const allCards = [...waitingItems, ...startedFromProposal];
        return allCards.length > 0 ? <ChatRunCards items={allCards} /> : null;
      })()}
      {/* What the turn created, as cards — with the message's other
          card blocks, under the answer. Renders from the live events
          while streaming too, so the block grows as creations land. */}
      <CreatedEntities events={events} />
      {settled && message.sources && message.sources.length > 0 && <AnswerSources sources={message.sources} />}
      {flattenDeleted(events).map((batch) => (
        <DeletedUndoCard key={batch.deletionIds.join(',')} batch={batch} />
      ))}
      {settled && message.stopped ? (
        // A stopped turn's place in the record: one quiet caption where
        // the action row would stand — the state, and the turn's time —
        // never a sentence put in the assistant's mouth.
        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          {/* The Stop button's own square, so the mark reads as the act. */}
          <Square size={9} aria-hidden="true" className="shrink-0 fill-current" />
          <span>{t('Stopped')}</span>
          {message.at != null && <span>{formatAge(new Date(message.at), true)}</span>}
        </div>
      ) : settled && message.content && (
        <div className={`flex items-center gap-0.5 transition-opacity ${onRetry ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`}>
          <CopyButton text={message.content} />
          {onRetry && <ActionButton label={t('Retry')} onClick={onRetry}><RotateCcw size={12} /></ActionButton>}
          {message.at != null && <span className="pl-1 text-[11px] text-muted-foreground/70">{formatAge(new Date(message.at), true)}</span>}
        </div>
      )}
    </div>
  );
}

/** How many source chips show before the rest fold behind "+N more". */
const SOURCES_SHOWN = 4;

/**
 * The web pages the answer drew on, in one quiet row under it: the
 * pages it cited or read first, then the rest of what its searches
 * returned. Each chip names the site; the page's title is its tooltip.
 */
function AnswerSources({ sources }: { sources: NonNullable<CopilotMessage['sources']> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ordered = useMemo(() => [...sources.filter((s) => s.cited), ...sources.filter((s) => !s.cited)], [sources]);
  const shown = open ? ordered : ordered.slice(0, SOURCES_SHOWN);
  const rest = ordered.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-muted-foreground">{t('Sources')}</span>
      {shown.map((src) => {
        const site = src.host.replace(/^www\./, '');
        return (
          <a
            key={src.url}
            href={src.url}
            target="_blank"
            rel="noopener noreferrer"
            title={src.title ? `${src.title}\n${src.url}` : src.url}
            aria-label={src.title ? `${src.title} (${site})` : site}
            className="inline-flex max-w-[180px] items-center gap-1 rounded-full border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-border hover:bg-muted/40 hover:text-foreground"
          >
            <Globe size={11} className="shrink-0" />
            <span className="truncate">{site}</span>
          </a>
        );
      })}
      {(rest > 0 || open) && ordered.length > SOURCES_SHOWN && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="rounded-full px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          {open ? t('Show less') : t('+{n} more', { n: rest })}
        </button>
      )}
    </div>
  );
}

/**
 * A connection the turn proposed, as the same card the Portfolio
 * conversation shows: the needs are re-read from the Space's live
 * connections (a name connected since drops off; one whose latest test
 * failed stays, as a reauth), and connecting happens in the dialog the
 * card opens — the person's act, as everywhere. Once everything asked
 * for is connected, the card offers to continue the waiting work; the
 * resume itself is the person's button press, so it never fires on a
 * connection made for another reason.
 */
function ConnectProposalCard({ spaceId, proposal, onContinue }: {
  spaceId: string | null;
  proposal: CopilotConnectionProposal;
  onContinue?: () => void;
}) {
  const integrations = useIntegrations(spaceId);
  const needs = useMemo(() => {
    const still = missingConnectors(proposal.names, integrations.data);
    return proposal.names.map((name) => still.find((n) => n.name === name) ?? { name, preset: null, kind: 'missing' as const });
  }, [integrations.data, proposal.names]);
  return (
    <ConnectRequestCard spaceId={spaceId} needs={needs} waitingFor={proposal.waitingFor || null}
      onContinue={onContinue} oauthReturn={{ kind: 'ai' }} />
  );
}

/**
 * Integration writes waiting for the person's decision, on a card in the
 * chat: the shared decision card (Function/shared/ApprovalDecisionCard),
 * fed by an action-shaped view of the turn payload — the same contract
 * as a run's approval card. Approving runs exactly these calls with
 * exactly this input; denying runs nothing. A persisted card (one with a
 * run and an action) is a run's approval like any other: it waits in the
 * Inbox too, for the person who started the conversation, and lapses
 * after seven days undecided. The chat's own addition over the shared
 * anatomy is the per-call results, which land on the card once its
 * approved calls have run.
 */
function ApprovalCard({ approval, onDecide, canRemember }: {
  approval: CopilotApproval;
  /** Absent while a turn is streaming, or on a surface that cannot decide. */
  onDecide?: (approve: boolean, opts: { note?: string; remember?: string[] }) => void;
  canRemember?: boolean;
}) {
  const { t } = useI18n();
  const action = useMemo<AgentAction>(() => {
    // The grouped summary the chat card has always headlined a mixed
    // batch with; a uniform batch's headline comes from the model.
    const groups = new Map<string, number>();
    for (const c of approval.calls) {
      const key = `${c.display.integration} · ${c.display.operation || t('write')}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    const summary = [...groups.entries()].map(([k, n]) => (n > 1 ? `${k} × ${n}` : k)).join(', ');
    return {
      id: approval.actionId ?? approval.inputHash,
      run_id: approval.runId ?? '',
      element_id: null,
      tool: '',
      input: {
        calls: approval.calls.map((c) => ({ id: c.id, name: c.name, input: c.input })),
        display: approval.calls.map((c) => ({ ...c.display, id: c.id })),
      } as AgentAction['input'],
      input_hash: approval.inputHash,
      summary,
      integration_id: null,
      status: approval.status === 'pending' ? 'pending'
        : approval.status === 'executing' ? 'approved'
        : approval.status === 'executed' ? 'executed'
        : approval.status === 'denied' ? 'rejected'
        : approval.status === 'failed' ? 'failed' : 'expired',
      decided_by: null,
      decided_at: null,
      decision_note: null,
      result: null,
      expires_at: null,
      created_at: '',
    };
  }, [approval, t]);
  return (
    <ApprovalDecisionCard action={action} surface="chat"
      canDecide={!!onDecide} canRemember={canRemember} results={approval.results}
      onDecide={async (approve, opts) => { onDecide?.(approve, opts); }} />
  );
}

function ActionButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
      {children}
    </button>
  );
}

/** Copies the text as written (Markdown for an answer); a check confirms it. */
function CopyButton({ text }: { text: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <ActionButton label={t(copied ? 'Copied' : 'Copy')} onClick={() => { void navigator.clipboard.writeText(text).then(() => setCopied(true)); }}>
      {copied ? <Check size={12} className="animate-scale-in" /> : <Copy size={12} />}
    </ActionButton>
  );
}

/** The answer's prose as Markdown, with any chart blocks drawn as charts.
 *  Charts are counted as they are met: a chart's ordinal in the message
 *  keys the person's colors on it (chartColors), the same index the
 *  message is rendered by. */
function Answer({ content, chartColors, settled, writing, compact, onChartColors, onPickChoice }: {
  content: string;
  compact?: boolean;
  /** The answer is still arriving: a caret stands after its last word. */
  writing?: boolean;
  chartColors?: Record<number, Record<string, string>>;
  /** The message is settled: its charts show their toolbars. */
  settled?: boolean;
  /** Present on a settled answer the person may recolor. */
  onChartColors?: (chartIndex: number, colors: Record<string, string>) => void;
  /** Present on a settled answer whose ```choices card can send a reply (UND-14). */
  onPickChoice?: (label: string) => void;
}) {
  // While it arrives, the answer is let out at a steady pace, not a piece at a time.
  const shown = useSteadyText(content, !!writing);
  const parts = useMemo(() => splitAnswer(shown), [shown]);
  // Each chart part's ordinal among the message's charts (-1 for prose).
  const ordinals = useMemo(() => {
    let n = 0;
    return parts.map((p) => (p.kind === 'chart' ? n++ : -1));
  }, [parts]);
  // The answer opens with what it comes to, in one line, set above the rest.
  const first = parts[0]?.kind === 'text' ? leadOf(parts[0].text) : null;
  const prose = (key: string | number, text: string, last: boolean) => (
    <MarkdownLite key={key} text={text} size={compact ? 'ui' : 'reading'} className={`break-words ${last ? 'writing-caret' : ''}`} />
  );
  return (
    <div className={compact ? 'space-y-2' : 'space-y-3'}>
      {first && (
        <MarkdownLite text={first.lead} size={compact ? 'ui' : 'reading'}
          className={`break-words font-medium leading-[1.5] text-foreground ${compact ? 'text-[15px]' : 'text-[18px]'} ${writing && !first.rest && parts.length === 1 ? 'writing-caret' : ''}`} />
      )}
      {parts.map((p, i) => p.kind === 'text'
        ? (i > 0 || !first ? prose(i, p.text, !!writing && i === parts.length - 1) : first.rest ? prose(i, first.rest, !!writing && parts.length === 1) : null)
        : p.kind === 'chart'
          ? <ChatChart key={i} spec={p.spec} colors={chartColors?.[ordinals[i]]} interactive={settled}
              onColorsChange={onChartColors ? (next) => onChartColors(ordinals[i], next) : undefined} />
          : p.kind === 'elements'
            ? <ChatElementList key={i} items={p.items} />
            : p.kind === 'schedule'
              ? <ChatSchedule key={i} spec={p.spec} />
            : p.kind === 'choices'
              ? <ChatChoices key={i} spec={p.spec} onPick={onPickChoice} />
              : <div key={i} className={`h-52 ${CHART_CARD_CLASS} animate-pulse`} />)}
    </div>
  );
}

export function AttachmentChips({ files, onRemove, align = 'end' }: { files: CopilotAttachment[]; onRemove?: (index: number) => void; align?: 'start' | 'end' }) {
  const { t } = useI18n();
  return (
    <div className={`flex max-w-full flex-wrap gap-1 ${align === 'start' ? 'justify-start' : 'justify-end'}`}>
      {files.map((f, i) => (
        <span key={`${f.name}-${i}`} className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 py-0.5 pl-1.5 pr-1 text-[12px] text-foreground animate-scale-in">
          <FileText size={12} className="shrink-0 text-muted-foreground" />
          <span className="truncate" title={f.name}>{f.name}</span>
          {onRemove && (
            <button type="button" onClick={() => onRemove(i)} aria-label={t('Remove {name}', { name: f.name })}
              className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
              <X size={12} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

/** How long a turn runs before its work shows: an answer that comes in
 *  this soon shows alone, with no steps and no "Thinking…" before it. */
const QUICK_TURN_MS = 3000;

/** Whether a turn's work is shown yet, and whether a turn that ran here
 *  stayed quick to the end (then only its answer shows, now and after).
 *  The work shows once the turn is a few seconds old — unless words came
 *  in before that with no call made, which is a quick answer: then the work
 *  shows only if a call comes after all. */
function useQuickTurn(live: boolean, answered: boolean, called: boolean): { shown: boolean; quick: boolean } {
  const [elapsed, setElapsed] = useState(!live);
  const [everLive, setEverLive] = useState(live);
  const [answeredEarly, setAnsweredEarly] = useState(false);
  const [shownEver, setShownEver] = useState(!live);
  if (live && !everLive) setEverLive(true);
  if (live && !elapsed && answered && !called && !answeredEarly) setAnsweredEarly(true);
  const shown = elapsed && (!answeredEarly || called);
  if (shown && !shownEver) setShownEver(true);
  useEffect(() => {
    if (!live || elapsed) return;
    const timer = window.setTimeout(() => setElapsed(true), QUICK_TURN_MS);
    return () => window.clearTimeout(timer);
  }, [live, elapsed]);
  return { shown, quick: everLive && !live && !shownEver };
}

/**
 * A turn while the Agent works, in the order it happened: what the Agent says, then
 * the calls it makes, then what it says next. A batch of calls already done
 * folds to its title ("Used 2 tools ›"); the latest batch, while nothing has
 * been said after it, shows its steps and the working time. Words after a
 * batch stand alone: they may be the answer, and a turn goes on resting for
 * a while after its answer. Until the turn is a few seconds old (`shown`)
 * only the words show.
 */
function LiveTurn({ timeline, events, shown, progress, compact }: {
  timeline: TurnBlock[]; events: ToolEvent[]; shown: boolean; progress?: string | null; compact: boolean;
}) {
  return (
    <>
      {timeline.map((block, i) => block.kind === 'tools'
        ? (shown ? (
          <ToolSteps key={`tools-${block.from}`} events={events.slice(block.from, block.to)} live
            answered={i !== timeline.length - 1} progress={i === timeline.length - 1 ? progress : null} />
        ) : null)
        : <Answer key={`words-${i}`} content={block.text} settled={false} compact={compact} writing={!!block.writing} />)}
      {shown && timeline.length === 0 && <ThinkingTrace working progress={progress} />}
    </>
  );
}

/**
 * The AI's work, as a chain of steps: "Thinking…" while the turn runs, with
 * each call appearing as it starts; once the answer begins the chain folds to
 * its title, so the answer is the thing to read. A step opens to its card,
 * with the arguments and what came back.
 */
function ToolSteps({ events, live, answered, progress, stopped, footer }: {
  events: ToolEvent[]; live: boolean; answered: boolean; progress?: string | null;
  /** The person stopped the turn: a step it cut off is not a failure. */
  stopped?: boolean;
  /** Under the opened steps: the run's full audit log. */
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  const cards = events.map(toolCardOf);
  const { read, changed } = workSummary(events);
  const checked = read.map((r) => t(r.key, { n: r.n })).reduce((a, b) => (a ? t('{a} and {b}', { a, b }) : b), '');
  const title = [checked && t('Checked {list}', { list: checked }), changed > 0 && t('Made {n} changes', { n: changed })].filter(Boolean).join(' · ');
  return (
    <ThinkingTrace
      title={title || null}
      working={live && !answered}
      progress={progress}
      failures={live ? undefined : stopped ? 0 : standingFailures(events)}
      footer={footer}
      steps={cards.map((c, i) => {
        // A kept turn's call that never answered was stopped, not running.
        const status = live || c.status !== 'running' ? c.status : 'error';
        return {
          key: String(i),
          primary: c.verb ? t(c.verb) : c.name,
          secondary: [c.target, c.subject].filter(Boolean).join(' · ') || null,
          icon: <ToolKindIcon kind={c.kind} />,
          count: typeof c.result?.rows === 'number' ? t('{n} rows', { n: c.result.rows }) : undefined,
          status,
          detail: (
            <ToolCallCard name={c.name} icon={<ToolKindIcon kind={c.kind} />}
              summary={<ToolSummary verb={c.verb} subject={[c.target, c.subject].filter(Boolean).join(' · ') || null} />}
              status={status} error={!live && c.status === 'running' ? t('Stopped') : c.error}
              args={c.args} result={c.result} defaultOpen openOnError={false} />
          ),
        };
      })}
    />
  );
}

function ToolSummary({ verb, subject }: { verb: string | null; subject: string | null }) {
  const { t } = useI18n();
  return <>{[verb ? t(verb) : null, subject].filter(Boolean).join(' · ')}</>;
}

const KIND_ICON: Record<ToolCardKind, typeof Wrench> = {
  web: Globe, fetch: FileText, code: Code, search: Search, read: Search, create: Plus, update: Pencil, delete: Trash2,
};

function ToolKindIcon({ kind }: { kind: ToolCardKind }) {
  const Icon = KIND_ICON[kind] ?? Wrench;
  return <Icon strokeWidth={1.6} />;
}
