'use client';

import { useState, type ReactNode } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ElementIcon, ObjectIcon } from '@/Function/shared/conceptIcons';
import { ElementProgressMark } from '@/Function/shared/ElementProgressMark';
import { DisplayIdChip } from '@/Function/shared/element/DisplayIdChip';
import { openInApp } from '@/Function/shared/appNavigation';
import { CARD_HOVER, statusLabel } from '@/shared/designTokens';
import { VIEW_REGISTRY } from '@/Frame/viewRegistry';
import { useElementById } from '@/hooks/elementData';
import { useObjectById } from '@/hooks/useObjectArchive';
import { usePortfolios } from '@/hooks/portfolioData';
import { useCodeChangeById } from '@/hooks/codeChangeData';
import { ChevronRight, FileText, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from '@/ui/icons';
import type { CodeChange, ElementStatus } from '@/types/database';
import { CHART_CARD_CLASS } from './chartColors';
import { flattenCreated } from './copilotSteps';
import type { CreatedEntity, ToolEvent } from './useClaywareCopilot';

// Cards for what a chat turn created in Clayware — Elements, Objects and
// Portfolios the turn's creation tools made, and the pull request a
// coding run's publish opened (coding capability PR3), drawn from the
// tool events' created records (server-side truth), never from parsing the
// answer's prose: a mentioned entity stays a sentence, a created one
// gets a card. One component family on the chat charts' island surface
// — deliberately not the board's ElementCard (drag, inline editing,
// menus: wrong weight for a chat column) and not a Planner draft card
// (a thing that does not exist yet — the opposite state).
//
// Each card reads its row live by id through the reads the app already
// has; the created snapshot is the fallback while that read loads, and
// the card's text if the row has since been deleted — then it renders
// muted and is not a link: the record says what was made, it does not
// pretend it still exists.

/** How many cards a turn's block shows before the expander — a
 *  50-Element turn must not become a 50-card wall. */
const CREATED_CARD_CAP = 12;

/** The floating island every created card sits on, with the card
 *  hover discipline (border brightens, background stays). A card that
 *  opens is a button wearing the shell; one that cannot (its row is
 *  gone) is a plain muted panel in the same shape. */
function CardShell({ onOpen, muted, children }: {
  onOpen?: () => void;
  muted?: boolean;
  children: ReactNode;
}) {
  const face = `${CHART_CARD_CLASS} flex w-full items-center gap-2 px-2.5 py-2 text-left`;
  if (!onOpen) {
    return <div className={`${face} ${muted ? 'opacity-60' : ''}`}>{children}</div>;
  }
  return (
    <button type="button" onClick={onOpen} className={`group/created ${face} ${CARD_HOVER}`}>
      {children}
      <ChevronRight size={14} className="shrink-0 text-muted-foreground/50 transition-transform group-hover/created:translate-x-0.5 group-hover/created:text-foreground" />
    </button>
  );
}

function ElementCreatedCard({ entity }: { entity: CreatedEntity }) {
  const { t } = useI18n();
  const { element, settled } = useElementById(entity.id);
  const objectId = element?.object_id ?? entity.objectId ?? null;
  const { object } = useObjectById(objectId);
  const gone = settled && !element;
  const status = element?.status ?? entity.status ?? undefined;
  return (
    <CardShell muted={gone}
      onOpen={gone ? undefined : () => openInApp('element', {
        elementId: entity.id,
        ...(objectId ? { objectId } : {}),
      })}>
      <ElementIcon size={16} className="shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[13px] text-foreground">{element?.title ?? entity.title}</span>
          <DisplayIdChip id={element?.display_id ?? entity.displayId} size="xs" />
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          {status && <ElementProgressMark status={status as ElementStatus} progress={element?.progress ?? 0} size={14} />}
          {status && <span className="shrink-0">{statusLabel(status)}</span>}
          {object?.name && <span className="min-w-0 truncate">· {object.name}</span>}
          {gone && <span className="shrink-0">{t('Deleted')}</span>}
        </span>
      </span>
    </CardShell>
  );
}

function ObjectCreatedCard({ entity }: { entity: CreatedEntity }) {
  const { t } = useI18n();
  const { object, settled } = useObjectById(entity.id);
  const gone = settled && !object;
  return (
    <CardShell muted={gone}
      onOpen={gone ? undefined : () => openInApp('objects', { objectId: entity.id })}>
      <ObjectIcon size={16} className="shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-[13px] text-foreground">{object?.name ?? entity.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span>{t('Object')}</span>
          {object?.prefix && (
            <>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{object.prefix}</span>
            </>
          )}
          {gone && <span>· {t('Deleted')}</span>}
        </span>
      </span>
    </CardShell>
  );
}

function PortfolioCreatedCard({ entity }: { entity: CreatedEntity }) {
  const { t } = useI18n();
  const { data, loading } = usePortfolios();
  const live = data.find((s) => s.id === entity.id);
  const gone = !loading && !live;
  const Glyph = VIEW_REGISTRY.portfolio.icon;
  return (
    <CardShell muted={gone}
      onOpen={gone ? undefined : () => openInApp('portfolio', { portfolioId: entity.id })}>
      {Glyph && (
        <span className="shrink-0 text-muted-foreground"><Glyph size={16} /></span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-[13px] text-foreground">{live?.name ?? entity.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span>{t('Portfolio')}</span>
          {gone && <span>· {t('Deleted')}</span>}
        </span>
      </span>
    </CardShell>
  );
}

const PR_STATES: readonly string[] = ['open', 'draft', 'merged', 'closed'];

/** A PR state's mark and word, mirroring the code-changes surface's
 *  own table (ActivitySpace/work/element/codeChanges/codeChangeLabels): that module
 *  lives on the surface layer, which this layer may not import, so
 *  the four marks are restated here from the same glyphs and the
 *  same label strings — the translations resolve identically. */
const PR_STATE_META: Record<CodeChange['state'], { icon: typeof GitPullRequest; color: string; label: string }> = {
  open: { icon: GitPullRequest, color: 'text-[var(--status-success)]', label: 'Open PR' },
  draft: { icon: GitPullRequestDraft, color: 'text-muted-foreground', label: 'Draft' },
  merged: { icon: GitMerge, color: 'text-[var(--accent-hover)]', label: 'Merged' },
  closed: { icon: GitPullRequestClosed, color: 'text-[var(--status-danger)]', label: 'Closed' },
};

/** A pull request a coding run published (coding capability PR3,
 *  design §8): the same card family, its row the code_changes link
 *  the publish wrote — read live by id, so the state word and icon
 *  follow the PR (open → merged → closed) after the run ends. The
 *  snapshot stands while the read loads; a link row that no longer
 *  resolves renders muted and unlinked, as with every kind here —
 *  the PR itself lives on GitHub, but its Clayware record is what the
 *  card vouches for. Clicking opens the PR on GitHub: a pull request
 *  has no in-app home of its own; code-changes is its durable record,
 *  reached from the Element. */
function PullRequestCreatedCard({ entity }: { entity: CreatedEntity }) {
  const { t } = useI18n();
  const { change, settled } = useCodeChangeById(entity.id);
  const gone = settled && !change;
  const url = change?.url ?? entity.url;
  const rawState = change?.state ?? entity.state;
  const state = rawState && PR_STATES.includes(rawState) ? (rawState as CodeChange['state']) : undefined;
  const repo = change?.repo ?? entity.repo;
  const number = change?.number ?? entity.number;
  const meta = state ? PR_STATE_META[state] : undefined;
  const StateIcon = meta?.icon ?? GitPullRequest;
  return (
    <CardShell muted={gone}
      onOpen={gone || !url ? undefined : () => window.open(url, '_blank', 'noopener,noreferrer')}>
      <StateIcon size={16} className={`shrink-0 ${meta?.color ?? 'text-muted-foreground'}`} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-[13px] text-foreground">{change?.title ?? entity.title}</span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          {repo && (
            <span className="min-w-0 truncate">{repo}{number ? ` #${number}` : ''}</span>
          )}
          {meta && <span className="shrink-0">{t(meta.label)}</span>}
          {gone && <span className="shrink-0">{t('Deleted')}</span>}
        </span>
      </span>
    </CardShell>
  );
}

/** A file created or saved during a chat turn (CUX-16: writeFile / createDocument / saveGeneratedFile). */
function FileCreatedCard({ entity }: { entity: CreatedEntity }) {
  const { t } = useI18n();
  const sizeLabel = typeof entity.sizeBytes === 'number'
    ? entity.sizeBytes >= 1024 * 1024
      ? `${(entity.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(entity.sizeBytes / 1024))} KB`
    : null;
  return (
    <CardShell onOpen={() => openInApp('files', { files: { fileId: entity.id } })}>
      <FileText size={16} className="shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-[13px] text-foreground">{entity.title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <span>{t('File')}</span>
          {sizeLabel && (
            <>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{sizeLabel}</span>
            </>
          )}
        </span>
      </span>
    </CardShell>
  );
}

/** One created entity's card, its body per kind. */
export function CreatedEntityCard({ entity }: { entity: CreatedEntity }) {
  switch (entity.kind) {
    case 'object':
      return <ObjectCreatedCard entity={entity} />;
    case 'strategy':
      return <PortfolioCreatedCard entity={entity} />;
    case 'pull_request':
      return <PullRequestCreatedCard entity={entity} />;
    case 'file':
      return <FileCreatedCard entity={entity} />;
    default:
      return <ElementCreatedCard entity={entity} />;
  }
}

/**
 * The block of cards under a turn's answer: everything the turn
 * created, flattened from its tool events in order. Renders while the
 * turn streams too — the block grows as creations land and freezes as
 * it stands when the turn settles or is stopped. No header: the cards
 * speak for themselves, and the steps line above already counts the
 * work. Beyond the cap, one expander (the PlanCard precedent).
 */
export function CreatedEntities({ events }: { events: readonly ToolEvent[] }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const created = flattenCreated(events);
  if (!created.length) return null;
  const shown = showAll ? created : created.slice(0, CREATED_CARD_CAP);
  return (
    <div className="flex flex-col gap-1.5">
      {shown.map((entity) => (
        <CreatedEntityCard key={`${entity.kind}:${entity.id}`} entity={entity} />
      ))}
      {created.length > CREATED_CARD_CAP && (
        <button type="button" onClick={() => setShowAll((v) => !v)}
          className="self-start text-[12px] text-muted-foreground transition-colors hover:text-foreground">
          {showAll ? t('Show fewer') : t('Show all {count}', { count: created.length })}
        </button>
      )}
    </div>
  );
}
