'use client';

import { formatError } from '@/Function/shared/formatError';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Search } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { SETTINGS_ISLAND } from '@/shared/designTokens';
import { cn } from '@/lib/utils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useCurrentUserId } from '@/providers/authContext';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import type { Integration } from '@/types/database';
import {
  CATEGORY_LABELS, INTEGRATION_PRESETS, INTEGRATION_STATUS_LABELS,
  catalogByCategory, installedPresetIds, integrationStatus, matchesQuery, presetById, presetMatchesQuery, readLastTest,
  type CatalogCardState, type IntegrationPreset, type IntegrationStatus, type OAuthProvider, TOOLS_UNDECLARED_LABEL, toolsUndeclared,
} from './catalog';
import { useIntegrationOAuthStatus, useIntegrations, useIsSpaceOwner } from './data';
import { useSpaceApprovalMode } from './approvalModeData';
import { APPROVAL_MODE_LABELS } from './approvalModeModel';
import { ServiceGroup, ServiceRow, type ServiceRowTone } from './ServiceRow';
import { setActiveSettingsSection } from '@/Function/settings/settingsNav';
import { createDraft, useIntegrationDrafts } from './draftData';
import { DRAFT_STATUS_LABELS, reconcileDraftWeb } from './draftModel';
import { IntegrationDraftDialog } from './IntegrationDraftDialog';
import { SiteCredentialsSection } from './SiteCredentialsSection';
import { SiteCredentialDialog } from './SiteCredentialDialog';
import { useSiteCredentials, type SiteCredentialRow } from './siteCredentialData';
import { attentionItems, type AttentionItem } from './connectorsAttention';
import { dismissConnectionAsk, useConnectionAsks } from './connectionAskData';
import { Textarea } from '@/ui/textarea';
import type { IntegrationDraft } from '@/types/database';
import { ConnectDialogHost, openedForIntegration, openedForPreset, openedForRegistryEntry, type OpenedConnection } from './ConnectDialogHost';
import { setOAuthOutcome, useOAuthOutcome } from './oauthReturn';
import { AdminConsentNotice } from './AdminConsentNotice';
import { RegistrySection } from '@/AIP/harness/RegistrySection';
import type { DirectoryEntry } from '@/hooks/customizeData';

// Settings › AI › Connectors: the outside services the Space's AI can use, as
// one list read from the top: a search box, what needs attention
// (connectorsAttention.ts: a draft whose AI is asking or waiting for review, a
// connection ask with the work waiting on it, a site login that stopped
// working), what is connected — one that stopped working first, with why — then what can be connected, by purpose,
// each row ending in what pressing it does. Ways to add something that is not
// listed — a custom connection, a website login, the public directory, drafting
// by AI — come last, under "Other ways to connect". A row opens the connection
// as its own page, in place of the list. Members see everything read-only;
// only owners can connect or change.

const DOCS_URL = 'https://github.com/noajp/clayware/blob/main/docs/mcp.md';

// What a connection's row says about itself; one that works says nothing.
const STATUS_TONES: Record<IntegrationStatus, ServiceRowTone | null> = {
  connected: null,
  reachable: null,
  'not-tested': 'muted',
  off: 'muted',
  'action-needed': 'danger',
};

function hostOf(url: string | null | undefined): string | null {
  try { return url ? new URL(url).host : null; } catch { return null; }
}

export function ConnectorsSettings() {

  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const { data: integrations, loading, error, refetch: refetchIntegrations } = useIntegrations(spaceId);
  const draftsQuery = useIntegrationDrafts(spaceId);
  const drafts = draftsQuery.data;
  const asksQuery = useConnectionAsks(spaceId);
  const asks = asksQuery.data;
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [openedDraftId, setOpenedDraftId] = useState<string | null>(null);
  const openedDraft = openedDraftId ? drafts.find((d) => d.id === openedDraftId) ?? null : null;
  const ownerRole = useIsSpaceOwner(spaceId);
  const isOwner = ownerRole === true;
  const userId = useCurrentUserId();
  const [opened, setOpened] = useState<OpenedConnection | null>(null);
  // The site login dialog: an existing login (from its row or the strip) or a new one.
  const siteLoginsQuery = useSiteCredentials(spaceId);
  const siteLogins = siteLoginsQuery.data;
  const [siteLoginOpened, setSiteLoginOpened] = useState<SiteCredentialRow | 'new' | null>(null);
  const siteLoginOpenedRow = siteLoginOpened && siteLoginOpened !== 'new'
    ? siteLogins.find((c) => c.id === siteLoginOpened.id) ?? siteLoginOpened
    : null;
  // Sign-in readiness is the server's fact, shared with the detail
  // dialog: every provider read sits on the one status fetch.
  const googleConfigured = useIntegrationOAuthStatus(true, 'google');
  const githubConfigured = useIntegrationOAuthStatus(true, 'github');
  const microsoftConfigured = useIntegrationOAuthStatus(true, 'microsoft');
  const oauthOutcome = useOAuthOutcome();
  const oauthReturnName = oauthOutcome?.integrationId ? integrations.find((i) => i.id === oauthOutcome.integrationId)?.name ?? null : null;
  // A confirmed sign-in changed the row (account, last test): read it again.
  const queryClient = useQueryClient();
  const oauthStatus = oauthOutcome?.status ?? null;
  useEffect(() => {
    if (oauthStatus === 'ok' || oauthStatus === 'error' || oauthStatus === 'admin_consent') void queryClient.invalidateQueries({ queryKey: ['integrations'] });
  }, [oauthStatus, queryClient]);

  // The search box, and the public directory's copy of it (debounced: the
  // directory is a network search).
  const [query, setQuery] = useState('');
  const q = query.trim();
  const [directoryQuery, setDirectoryQuery] = useState('');
  useEffect(() => { const id = setTimeout(() => setDirectoryQuery(q), 400); return () => clearTimeout(id); }, [q]);

  // What is open under "Other ways to connect", and the draft's prefill.
  const [otherOpen, setOtherOpen] = useState<'directory' | 'draft' | null>(null);
  const [draftPrefill, setDraftPrefill] = useState<{ name: string; at: number } | null>(null);
  const draftRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (draftPrefill) draftRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [draftPrefill]);
  const askAiFor = (name: string) => {
    setQuery('');
    setOtherOpen('draft');
    setDraftPrefill((prev) => ({ name, at: (prev?.at ?? 0) + 1 }));
  };

  const installed = useMemo(() => installedPresetIds(integrations), [integrations]);
  // Model connections live in Team settings, under Models — this page's
  // connections are the Space's business connections.
  const connectedRows = useMemo(() => integrations.filter((i) => i.kind !== 'model'), [integrations]);
  const oauthConfigured = useMemo<Record<OAuthProvider, boolean | null>>(
    () => ({ google: googleConfigured, github: githubConfigured, microsoft: microsoftConfigured }),
    [googleConfigured, githubConfigured, microsoftConfigured],
  );
  const categories = useMemo(() => catalogByCategory(INTEGRATION_PRESETS, installed, oauthConfigured), [installed, oauthConfigured]);
  const customPresets = useMemo(() => INTEGRATION_PRESETS.filter((p) => p.custom && p.kind !== 'model'), []);

  const attention = useMemo(
    () => attentionItems({ drafts, integrations, siteLogins, asks, isOwner, userId }),
    [drafts, integrations, siteLogins, asks, isOwner, userId],
  );
  // A connection that stopped working says so on its own row, under Connected.
  const strip = attention.filter((item) => item.kind !== 'connection');
  const broken = new Map(attention.flatMap((item) => (item.kind === 'connection' ? [[item.id, item.reason] as const] : [])));
  const connectedSorted = [...connectedRows].sort((a, b) => Number(broken.has(b.id)) - Number(broken.has(a.id)));
  // A draft that ended because the service turned out to have a route already
  // is not a connection anyone is waiting for.
  const shownDrafts = drafts.filter((d) => d.status !== 'rerouted' && d.status !== 'superseded');
  const openAttention = (item: AttentionItem) => {
    if (item.kind === 'draft-question' || item.kind === 'draft-review') { setOpenedDraftId(item.id); return; }
    if (item.kind === 'site-login') {
      const cred = siteLogins.find((c) => c.id === item.id);
      if (cred) setSiteLoginOpened(cred);
      return;
    }
    if (item.kind === 'connection-ask') {
      // The ask opens what it waits on, the connect card's branches:
      // its connection row when one exists, its preset when the name
      // resolved to one, and the drafting route when nothing knows
      // the service yet.
      const row = item.integrationId ? integrations.find((i) => i.id === item.integrationId) : undefined;
      if (row) { openIntegration(row); return; }
      const preset = item.presetKey ? presetById(item.presetKey) : undefined;
      if (preset) { openPreset(preset); return; }
      askAiFor(item.name);
      return;
    }
    const row = integrations.find((i) => i.id === item.id);
    if (row) openIntegration(row);
  };
  /** The owner's dismissal of a connection ask: the one stored
   *  transition a person makes on it (the RPC re-checks ownership). */
  const dismissAsk = async (item: AttentionItem) => {
    setDismissError(null);
    try {
      await dismissConnectionAsk(item.id);
      void asksQuery.refetch();
    } catch (e) {
      setDismissError(formatError(e));
    }
  };

  const matchedConnections = useMemo(() => (q ? connectedRows.filter((i) => {
    const preset = presetById(i.preset);
    return matchesQuery([i.name, i.endpoint, preset?.name, preset ? t(preset.description) : null], q);
  }) : []), [q, connectedRows, t]);
  const matchedPresets = useMemo(() => (q ? [
    ...categories.flatMap((g) => g.cards),
    ...customPresets.map((preset) => ({ preset, state: 'ready' as CatalogCardState })),
  ].filter((c) => presetMatchesQuery(c.preset, q, t)) : []), [q, categories, customPresets, t]);
  const nothingMatched = !!q && matchedConnections.length === 0 && matchedPresets.length === 0;

  const openPreset = (preset: IntegrationPreset) => setOpened(openedForPreset(preset, integrations));
  const openIntegration = (integration: Integration) => setOpened(openedForIntegration(integration));
  const connectedEndpoints = useMemo(() => new Set(integrations.map((i) => i.endpoint)), [integrations]);
  const addFromRegistry = (e: DirectoryEntry) => setOpened(openedForRegistryEntry(e));

  const connectionRow = (i: Integration) => {
    const preset = presetById(i.preset);
    const status = integrationStatus(i);
    const tone = STATUS_TONES[status];
    const reason = broken.get(i.id);
    const last = readLastTest(i.last_test);
    const detail = [
      i.external_account ?? (preset && !preset.custom ? t(preset.description) : hostOf(i.endpoint)),
      toolsUndeclared(i) ? t(TOOLS_UNDECLARED_LABEL) : last?.toolCount != null ? t('{count} tools', { count: last.toolCount }) : null,
    ].filter(Boolean).join(' · ');
    return (
      <ServiceRow key={i.id} name={i.name} icon={i.icon ?? preset?.icon ?? null} detail={detail}
        status={tone ? { label: t(reason ?? INTEGRATION_STATUS_LABELS[status]), tone } : null}
        action={t('View')} onOpen={() => openIntegration(i)} />
    );
  };
  const presetRow = ({ preset, state }: { preset: IntegrationPreset; state: CatalogCardState }) => (
    <ServiceRow key={preset.id} name={t(preset.name)} icon={preset.icon} detail={t(preset.description)}
      status={state === 'setup-needed' ? { label: t('Needs setup'), tone: 'warning' } : null}
      action={t(!isOwner || state === 'setup-needed' ? 'View' : preset.custom ? 'Set up' : 'Connect')} onOpen={() => openPreset(preset)} />
  );

  // A connection opens in place of the list, with a way back.
  if (opened && spaceId) {
    return (
      <ConnectDialogHost
        page
        spaceId={spaceId}
        opened={opened}
        integrations={integrations}
        canEdit={isOwner}
        onClose={() => setOpened(null)}
        onCreated={(created) => setOpened({ preset: opened.preset, integration: created })}
      />
    );
  }

  return (
    <div className="space-y-6">
      {oauthOutcome && (
        <div role="status" className={cn('flex items-start justify-between gap-3 rounded-md px-3 py-2 text-[12px] text-foreground',
          oauthOutcome.status === 'ok' ? 'bg-[var(--status-success-subtle)]'
            : oauthOutcome.status === 'error' ? 'bg-[var(--status-danger-subtle)]'
            : oauthOutcome.status === 'admin_consent' ? 'bg-[var(--status-warning-subtle)]'
            : 'bg-[var(--surface-strong)]')}>
          {oauthOutcome.status === 'admin_consent' ? (
            <AdminConsentNotice key={oauthOutcome.integrationId ?? ''} integrationId={isOwner ? oauthOutcome.integrationId : null} name={oauthReturnName} />
          ) : (
            <span>
              {oauthOutcome.status === 'pending'
                ? t('Finishing sign-in…')
                : oauthOutcome.status === 'ok'
                  ? oauthReturnName ? t('{name} is connected.', { name: oauthReturnName }) : t('Connected')
                  : oauthOutcome.message
                    ? t(oauthOutcome.message)
                    : t('Sign-in did not finish, so nothing was connected. Try again.')}
            </span>
          )}
          {oauthOutcome.status !== 'pending' && (
            <Button variant="ghost" size="xs" onClick={() => setOAuthOutcome(null)}>{t('Dismiss')}</Button>
          )}
        </div>
      )}

      {ownerRole === false && (
        <p className="text-[12px] text-muted-foreground">{t('Only Space owners can connect or change integrations. You can see what is connected.')}</p>
      )}

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Find a service, e.g. Slack or Google Drive')} aria-label={t('Search services')}
            className="h-8 pl-8 text-[13px] md:text-[13px]" />
        </div>
        <Button asChild variant="ghost" size="sm">
          <a href={DOCS_URL} target="_blank" rel="noreferrer">
            <ExternalLink size={14} aria-hidden="true" />
            <span>{t('Docs')}</span>
          </a>
        </Button>
      </div>

      {q ? (
        <section className="space-y-5" aria-live="polite">
          {nothingMatched ? (
            <p className="text-[13px] text-muted-foreground">{t('Nothing built in matches “{query}”.', { query: q })}</p>
          ) : (
            <>
              {matchedConnections.length > 0 && <ServiceGroup title={t('Connected')}>{matchedConnections.map(connectionRow)}</ServiceGroup>}
              {matchedPresets.length > 0 && <ServiceGroup title={t('Add a service')}>{matchedPresets.map(presetRow)}</ServiceGroup>}
            </>
          )}
          {isOwner && (
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
              {!nothingMatched && <span>{t('Not what you need?')}</span>}
              <Button variant="secondary" size="sm" onClick={() => askAiFor(q)}>{t('Have the AI connect it')}</Button>
            </div>
          )}
          {nothingMatched && directoryQuery && (
            <RegistrySection key={directoryQuery} initialQuery={directoryQuery} connectedEndpoints={connectedEndpoints}
              canAdd={isOwner} onAdd={addFromRegistry} searchable={false}
              title="In the public directory"
              note="Other services that offer a connection for AI. Anyone can list one there, so add only ones you trust." />
          )}
        </section>
      ) : (
        <>
          {strip.length > 0 && (
            <section>
              <h2 className="mb-1.5 px-1 text-[12px] font-medium text-muted-foreground">{t('Needs your attention')}</h2>
              {dismissError && (
                <p role="alert" className="rounded-md bg-[var(--status-danger-subtle)] px-3 py-2 text-[12px] text-foreground">{dismissError}</p>
              )}
              <div className={`${SETTINGS_ISLAND} divide-y divide-[var(--border-subtle)] overflow-hidden`}>
                {strip.map((item) => (
                  <AttentionRow key={`${item.kind}:${item.id}`} name={item.name} icon={item.icon} reason={t(item.reason)} tone={item.tone}
                    detail={item.kind === 'connection-ask' ? item.waitingFor ?? null : null}
                    onOpen={() => openAttention(item)}
                    onDismiss={item.kind === 'connection-ask' && isOwner ? () => void dismissAsk(item) : undefined} />
                ))}
              </div>
            </section>
          )}

          {error ? (
            <p role="alert" className="text-[13px] text-[var(--status-danger)]">{t("Couldn't load integrations: {error}", { error: error.message })}</p>
          ) : loading ? (
            <p className="text-[13px] text-muted-foreground">{t('Loading…')}</p>
          ) : connectedRows.length > 0 && (
            <ServiceGroup title={t('Connected')} note={t('Services this Space is connected to. Open one to see what AI may do with it.')}>
              {connectedSorted.map(connectionRow)}
            </ServiceGroup>
          )}

          <SiteCredentialsSection credentials={siteLogins} loading={siteLoginsQuery.loading} error={siteLoginsQuery.error}
            isOwner={isOwner} ownerKnown={ownerRole !== null} onOpen={setSiteLoginOpened} />

          {categories.map((group) => (
            <ServiceGroup key={group.category} title={t(CATEGORY_LABELS[group.category])}>
              {group.cards.map(presetRow)}
            </ServiceGroup>
          ))}

          {shownDrafts.length > 0 && (
            <ServiceGroup title={t('Drafted connections')}>
              {shownDrafts.map((d) => (
                <ServiceRow key={d.id} name={d.name} icon={null} detail={d.endpoint ?? t('No definition yet')}
                  status={{ label: t(DRAFT_STATUS_LABELS[d.status]), tone: d.status === 'awaiting_review' ? 'warning' : 'muted' }}
                  onOpen={() => setOpenedDraftId(d.id)} />
              ))}
            </ServiceGroup>
          )}

          <ServiceGroup title={t('Other ways to connect')}>
            {customPresets.map((preset) => presetRow({ preset, state: 'ready' }))}
            {isOwner && (
              <ServiceRow name={t('Website sign-in')} icon={null} detail={t('For a website with no API: The Agent signs in with a login you save.')}
                action={t('Set up')} onOpen={() => setSiteLoginOpened('new')} />
            )}
            <div>
              <ServiceRow name={t('Public directory')} icon={null} detail={t('Other services that offer a connection for AI. Anyone can list one there, so add only ones you trust.')}
                expanded={otherOpen === 'directory'} onOpen={() => setOtherOpen(otherOpen === 'directory' ? null : 'directory')} />
              {otherOpen === 'directory' && (
                <div className="px-4 pb-4 pt-2"><RegistrySection heading={false} connectedEndpoints={connectedEndpoints} canAdd={isOwner} onAdd={addFromRegistry} /></div>
              )}
            </div>
            {spaceId && (
              <div ref={draftRef} className="scroll-mt-6">
                <ServiceRow name={t('Have the AI draft it')} icon={null} detail={t('For a service with a public API that is not listed here. An owner reviews it before it connects.')}
                  expanded={otherOpen === 'draft'} onOpen={() => setOtherOpen(otherOpen === 'draft' ? null : 'draft')} />
                {otherOpen === 'draft' && (
                  <div className="px-4 pb-4 pt-2">
                    <DraftCreateSection
                      key={draftPrefill?.at ?? 0}
                      initialName={draftPrefill?.name ?? ''}
                      spaceId={spaceId}
                      integrations={integrations}
                      drafts={drafts}
                      onCreated={(draft) => { void draftsQuery.refetch(); setOpenedDraftId(draft.id); }}
                      onOpenDraft={(draft) => setOpenedDraftId(draft.id)}
                    />
                  </div>
                )}
              </div>
            )}
          </ServiceGroup>

          {spaceId && <ApprovalModePointerRow spaceId={spaceId} />}
        </>
      )}

      {siteLoginOpened && spaceId && (
        <SiteCredentialDialog
          spaceId={spaceId}
          credential={siteLoginOpenedRow}
          integrations={integrations}
          canEdit={isOwner}
          onClose={() => setSiteLoginOpened(null)}
          onChanged={() => { void siteLoginsQuery.refetch(); }}
        />
      )}

      {openedDraft && spaceId && (
        <IntegrationDraftDialog
          draft={openedDraft}
          spaceId={spaceId}
          integrations={integrations}
          canReview={isOwner}
          onClose={() => setOpenedDraftId(null)}
          onChanged={() => { void draftsQuery.refetch(); void refetchIntegrations(); }}
        />
      )}
    </div>
  );
}

/** One thing that needs a person, as a row: what it is, why, and the way in. */
function AttentionRow({ name, icon, reason, detail, tone, onOpen, onDismiss }: {
  name: string; icon: string | null; reason: string; detail?: string | null; tone: 'warning' | 'danger';
  onOpen: () => void;
  /** A connection ask's dismissal (owners only): the row gains a
   *  quiet way to say "no longer needed" beside the way in. */
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  const row = <ServiceRow name={name} icon={icon} detail={detail} status={{ label: reason, tone }} onOpen={onOpen} />;
  if (!onDismiss) return row;
  return (
    <div className="flex items-center pr-3">
      <div className="min-w-0 flex-1">{row}</div>
      <Button variant="ghost" size="xs" onClick={onDismiss}>{t('Dismiss')}</Button>
    </div>
  );
}

/** The approval mode itself lives on the Agent's settings page, with the
 *  Space's other AI behaviours; this quiet row keeps the move
 *  discoverable from here — the current mode, read-only, and the way
 *  there. */
function ApprovalModePointerRow({ spaceId }: { spaceId: string }) {
  const { t } = useI18n();
  const { mode } = useSpaceApprovalMode(spaceId);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
      <span className="font-medium text-foreground">{t('Approval mode')}</span>
      {mode && <span>{t(APPROVAL_MODE_LABELS[mode])}</span>}
      <button type="button" onClick={() => setActiveSettingsSection('clay')}
        className="underline underline-offset-2 transition-colors hover:text-foreground">
        {t('Change in the Agent settings')}
      </button>
    </div>
  );
}

/** Entry C (G4): ask the AI to draft a connection for a service the
 *  catalog and the Registry do not have. The reconcile runs in the open
 *  as the person types — a name that already has a route is never
 *  drafted around, here or on the server (which reconciles again). The
 *  search box hands over the name it was looking for (`initialName`). */
function DraftCreateSection({ spaceId, integrations, drafts, initialName, onCreated, onOpenDraft }: {
  spaceId: string;
  integrations: Integration[];
  drafts: IntegrationDraft[];
  initialName: string;
  onCreated: (draft: IntegrationDraft) => void;
  onOpenDraft: (draft: IntegrationDraft) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [docsUrl, setDocsUrl] = useState('');
  const [purpose, setPurpose] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const knownHost = useMemo(() => {
    try { return docsUrl.trim() ? new URL(docsUrl.trim()).hostname : null; } catch { return null; }
  }, [docsUrl]);
  const outcome = useMemo(
    () => (name.trim() ? reconcileDraftWeb({ name, integrations, drafts, knownHost }) : null),
    [name, integrations, drafts, knownHost],
  );
  const existingDraft = outcome?.kind === 'join' ? drafts.find((d) => d.id === outcome.draftId) ?? null : null;
  const canStart = !!name.trim() && !!purpose.trim() && !starting
    && (outcome?.kind === 'create' || outcome?.kind === 'update');

  const start = async () => {
    if (!canStart) return;
    setStarting(true); setStartError(null);
    try {
      const draft = await createDraft(spaceId, {
        name, purpose: purpose.trim(), docsUrl: docsUrl.trim() || null, entry: 'settings',
      }, drafts);
      setName(''); setDocsUrl(''); setPurpose('');
      onCreated(draft);
    } catch (e) {
      setStartError(formatError(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="space-y-3">
      <p className="max-w-xl text-[12px] text-muted-foreground">
        {t('For a service with a public API that is not in the catalog: the AI reads the official documentation, drafts the connection definition and tests it. An owner reviews and activates it — nothing connects on its own.')}
      </p>
      <div className="grid max-w-xl gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Service name')}
          aria-label={t('Service name')} className="h-8 text-[13px] md:text-[13px]" />
        <Input value={docsUrl} onChange={(e) => setDocsUrl(e.target.value)} placeholder={t('Documentation URL (optional)')}
          aria-label={t('Documentation URL (optional)')} className="h-8 text-[13px] md:text-[13px]" />
        <Textarea value={purpose} onChange={(e) => setPurpose(e.target.value)}
          placeholder={t('What will you use it for? e.g. Look up orders and reply to inquiries')}
          aria-label={t('What will you use it for?')} className="min-h-16 text-[13px] md:text-[13px]" />
      </div>
      {outcome?.kind === 'connected' && (
        <p className="text-[12px] text-muted-foreground">{t('Already connected — no draft needed.')}</p>
      )}
      {outcome?.kind === 'preset' && (
        <p className="text-[12px] text-muted-foreground">{t('This service has a built-in connection in the catalog above.')}</p>
      )}
      {outcome?.kind === 'registry' && (
        <p className="text-[12px] text-muted-foreground">{t('This service is listed in the MCP Registry above.')}</p>
      )}
      {outcome?.kind === 'update' && (
        <p className="text-[12px] text-muted-foreground">{t('A connection with this name exists. The draft will update its definition instead; the live connection is not touched until activation.')}</p>
      )}
      {existingDraft && (
        <p className="text-[12px] text-muted-foreground">
          {t('A draft for this service is already open.')}{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => onOpenDraft(existingDraft)}>
            {t('Open the draft')}
          </button>
        </p>
      )}
      {startError && <p className="text-[12px] text-[var(--status-danger)]">{startError}</p>}
      <Button size="sm" onClick={() => void start()} disabled={!canStart}>
        {starting ? t('Starting…') : t('Start drafting')}
      </Button>
    </section>
  );
}
