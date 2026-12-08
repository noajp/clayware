'use client';

import { formatError } from '@/Function/shared/formatError';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Textarea } from '@/ui/textarea';
import { MoreHorizontal } from '@/ui/icons';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/ui/dialog';
import { Plus } from '@/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { Switch } from '@/Function/settings/SettingsControls';
import { appDialog } from '@/Function/shared/appDialogStore';
import { CARD_FLAT, FONT, SETTINGS_ISLAND } from '@/shared/designTokens';
import { cn } from '@/lib/utils';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { MarkdownLite } from '@/Function/shared/MarkdownLite';
import { useIntegrations, useIsSpaceOwner } from '@/AIP/connectors/data';
import { signsInWithOAuth } from '@/AIP/connectors/catalog';
import { ConnectDialogHost, openedForPreset, openedForRegistryEntry, type OpenedConnection } from '@/AIP/connectors/ConnectDialogHost';
import { saveOAuthReturnSettingsPage, useOAuthOutcome } from '@/AIP/connectors/oauthReturn';
import { applyDefinitionCatalogUpdate, createDefinition, deleteDefinition, markDefinitionCatalogVersion, setDefinitionEnabled, updateDefinition, useDefinitions, useSpaceDefaultHarness, type Definition } from '@/hooks/definitionData';
import { resolveRevisionCandidate, useDefinitionCalibration } from '@/hooks/calibrationData';
import { calibrationSummaryOf, candidateErrorCount, ratePercent } from './calibrationModel';
import { activateConstraintDraft, deactivatePlanningConstraint, rejectConstraintDraft, useDefinitionConstraints, useSpaceConstraintQueue } from '@/hooks/constraintData';
import { constraintEffectOf, constraintKpiOf, draftBaselineOf } from './constraintModel';
import { deleteDefinitionTest, launchDefinitionTestRun, useDefinitionTests, useSpaceDefinitionTests } from '@/hooks/definitionTestData';
import { useHeartbeatSteps } from '@/hooks/heartbeatData';
import { constraintTestSummary, definitionBodyHashWeb, fixtureExchangeCount, manifestActionsByIntegration, readTestVerdict, testFreshness, vanishedActions } from './definitionTestModel';
import type { DefinitionTest } from '@/types/database';
import { useCatalog, useConnectorDirectory, type CatalogDefinition } from '@/hooks/customizeData';
import { useExceptionInstalls } from '@/hooks/exceptionData';
import { ExceptionCatalogSection } from './ExceptionCatalog';
import { checkHarness, parseDefinition, type Diagnostic } from './harnessDefinition';
import { skillToHarness } from '@/Function/shared/skillImport';
import { catalogRelation, lineDiffCounts } from './installState';
import { enabledConnectedNames, installReadiness, missingConnectors } from './installFlow';
import { clearInstallSession, saveInstallSession, takeInstallSession } from './installReturn';
import { RegistrySection } from './RegistrySection';
import { PromotionsSection } from './PromotionDrafts';
import { TryDefinition } from './TryDefinition';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// Settings › AI › Harnesses: how a kind of work is carried out by AI — the
// goal, the steps or loop, where it stops, the result's shape, the
// connectors it uses and, for a Portfolio, how it is broken down. One page,
// top to bottom: the Space's own harnesses, shared by its members (one of
// them may be the Space's default, which Portfolios are worked by when they
// name none — otherwise Clayware's built-in way), then the catalog Clayware offers
// to start from, added by copying into the Space. Adding one starts an
// install walk: the
// connectors it still needs are connected one at a time through the usual
// connection dialog, then the harness is checked again. A walk left
// unfinished is not a failure — the definition stays installed and its row
// shows what it still needs. Every harness is checked as it is written
// (checkHarness), against the Space's enabled connections.

/** The fold connector names are matched by (the same fold as checkHarness and the runtime). */
const fold = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '');

/** One install walk, in progress or settled. Missing connectors are
 *  derivable at any time, so this is only the walk's own bookkeeping. */
interface InstallSession {
  definitionId: string;
  catalogId: string;
  phase: 'connecting' | 'needs-choice' | 'checking' | 'complete' | 'incomplete';
  /** Missing count when the walk started (the progress denominator). */
  totalMissing: number;
  /** Folded names already opened once this session (the loop guard). */
  attempted: string[];
  /** Why the walk stopped, when it ended incomplete. */
  note: string | null;
}

export function HarnessesPanel() {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const library = useDefinitions(spaceId);
  const catalog = useCatalog();
  const exceptionInstalls = useExceptionInstalls(spaceId);
  // The checker's exception knowledge (B13): what the catalog offers
  // and what this Space has installed, so a definition's exceptions
  // section is judged against both (F005 / F006).
  const exceptionsCtx = useMemo(() => ({
    catalog: catalog.exceptions.map((e) => e.id),
    installed: exceptionInstalls.data.map((i) => i.catalogItemId),
  }), [catalog.exceptions, exceptionInstalls.data]);
  const fallback = useSpaceDefaultHarness(spaceId);
  const isOwner = useIsSpaceOwner(spaceId) === true;
  const integrations = useIntegrations(spaceId);
  // "Connected" is the runtime's test: enabled connections only.
  const connected = useMemo(() => enabledConnectedNames(integrations.data), [integrations.data]);
  const connectedEndpoints = useMemo(() => new Set(integrations.data.map((i) => i.endpoint)), [integrations.data]);
  const [editing, setEditing] = useState<Definition | 'new' | null>(null);
  const [preview, setPreview] = useState<CatalogDefinition | null>(null);
  const [trying, setTrying] = useState<Definition | null>(null);
  const [reviewing, setReviewing] = useState<{ definition: Definition; item: CatalogDefinition } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const added = new Set(library.data.map((d) => d.source_id).filter(Boolean));
  const defaultHarness = library.data.find((d) => d.id === fallback.data) ?? null;
  const catalogById = useMemo(() => new Map(catalog.definitions.map((i) => [i.id, i])), [catalog.definitions]);

  // ── The install walk ────────────────────────────────────────────────────
  const [session, setSession] = useState<InstallSession | null>(null);
  const [opened, setOpened] = useState<OpenedConnection | null>(null);
  const [activeNeed, setActiveNeed] = useState<string | null>(null);
  const [choiceFor, setChoiceFor] = useState<string | null>(null);
  const directory = useConnectorDirectory(choiceFor ?? '', !!choiceFor);
  const oauthOutcome = useOAuthOutcome();
  const sessionDef = session ? library.data.find((d) => d.id === session.definitionId) ?? null : null;
  const sessionName = sessionDef?.name ?? (session ? catalog.definitions.find((i) => i.id === session.catalogId)?.name ?? '' : '');

  const startWalk = (definition: Definition, catalogId: string) => {
    const missing = missingConnectors(parseDefinition(definition.body).connectors, integrations.data);
    if (!isOwner && missing.length) {
      setSession({
        definitionId: definition.id, catalogId, phase: 'incomplete', totalMissing: missing.length, attempted: [],
        note: t('Only a Space owner can connect these: {names}.', { names: missing.map((m) => m.name).join(', ') }),
      });
      return;
    }
    setSession({ definitionId: definition.id, catalogId, phase: 'connecting', totalMissing: missing.length, attempted: [], note: null });
  };

  // Drive the walk: open the dialog for the first missing connector not yet
  // attempted this session; a name with no preset goes to the registry step.
  /* eslint-disable react-hooks/set-state-in-effect -- the walk is a state machine over the Space's connections, an outside store; their changes advance it */
  useEffect(() => {
    if (!session || session.phase !== 'connecting' || opened || !sessionDef || !spaceId) return;
    const missing = installReadiness(sessionDef, integrations.data).missing;
    if (!missing.length) { setSession((s) => (s ? { ...s, phase: 'checking' } : s)); return; }
    if (!isOwner) {
      setSession((s) => (s ? {
        ...s, phase: 'incomplete',
        note: t('Only a Space owner can connect these: {names}.', { names: missing.map((m) => m.name).join(', ') }),
      } : s));
      return;
    }
    const next = missing.find((n) => !session.attempted.includes(fold(n.name)));
    if (!next) {
      setSession((s) => (s ? { ...s, phase: 'incomplete', note: t('{name} is not connected yet', { name: missing[0].name }) } : s));
      return;
    }
    if (next.preset) {
      // A sign-in with OAuth leaves the app: keep the walk's place for the return.
      if (signsInWithOAuth(next.preset)) {
        saveInstallSession({ spaceId, definitionId: session.definitionId, catalogId: session.catalogId });
        saveOAuthReturnSettingsPage('harnesses');
      }
      setActiveNeed(next.name);
      setOpened(openedForPreset(next.preset, integrations.data));
    } else {
      setChoiceFor(next.name);
      setSession((s) => (s ? { ...s, phase: 'needs-choice' } : s));
    }
  }, [session, opened, sessionDef, spaceId, integrations.data, isOwner, t]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // The registry step: an exact title match opens at once; anything else is
  // the person's pick in the step's own dialog.
  /* eslint-disable react-hooks/set-state-in-effect -- the registry's answer arrives from outside the component; an exact match opens its dialog */
  useEffect(() => {
    if (!session || session.phase !== 'needs-choice' || !choiceFor || opened || directory.loading) return;
    const exact = directory.data.find((e) => fold(e.title) === fold(choiceFor));
    if (!exact) return;
    setActiveNeed(choiceFor);
    setOpened(openedForRegistryEntry(exact));
    setSession((s) => (s ? { ...s, phase: 'connecting' } : s));
  }, [session, choiceFor, opened, directory.loading, directory.data]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // The walk's last step is the check itself: passing means no connector is
  // missing and no error-severity diagnostic remains.
  /* eslint-disable react-hooks/set-state-in-effect -- the check's verdict over the outside connections is what settles the walk */
  useEffect(() => {
    if (!session || session.phase !== 'checking' || !sessionDef) return;
    const r = installReadiness(sessionDef, integrations.data);
    if (r.passing) {
      clearInstallSession();
      setSession((s) => (s ? { ...s, phase: 'complete' } : s));
    } else if (r.missing.length) {
      setSession((s) => (s ? { ...s, phase: 'connecting', attempted: [] } : s));
    } else {
      const firstError = r.diagnostics.find((d) => d.severity === 'error');
      setSession((s) => (s ? { ...s, phase: 'incomplete', note: firstError ? firstError.message : null } : s));
    }
  }, [session, sessionDef, integrations.data]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // A walk kept across an OAuth sign-in resumes at the recompute step, once
  // the sign-in's outcome is known.
  const restoreTried = useRef(false);
  /* eslint-disable react-hooks/set-state-in-effect -- the stored session and the sign-in's outcome are outside stores; their arrival resumes the walk */
  useEffect(() => {
    if (restoreTried.current || !spaceId || library.loading || !oauthOutcome || oauthOutcome.status === 'pending') return;
    restoreTried.current = true;
    const stored = takeInstallSession();
    if (!stored || stored.spaceId !== spaceId) return;
    const def = library.data.find((d) => d.id === stored.definitionId);
    if (!def) return;
    if (oauthOutcome.status === 'error' || oauthOutcome.status === 'admin_consent') {
      setSession({
        definitionId: def.id, catalogId: stored.catalogId, phase: 'incomplete', totalMissing: 1, attempted: [],
        note: oauthOutcome.status === 'admin_consent'
          ? t('Your organization requires an administrator to approve Clayware before this can be connected. Settings › Connectors has the approval link.')
          : t('Sign-in did not finish, so nothing was connected. Try again.'),
      });
      return;
    }
    void integrations.refetch();
    const missing = missingConnectors(parseDefinition(def.body).connectors, integrations.data);
    setSession({ definitionId: def.id, catalogId: stored.catalogId, phase: 'connecting', totalMissing: Math.max(missing.length, 1), attempted: [], note: null });
  }, [oauthOutcome, spaceId, library, integrations, t]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const closeDialog = async () => {
    setOpened(null);
    const need = activeNeed;
    setActiveNeed(null);
    setChoiceFor(null);
    if (need) setSession((s) => (s ? { ...s, attempted: [...s.attempted, fold(need)] } : s));
    await integrations.refetch();
  };
  const skipNeed = () => {
    if (choiceFor) setSession((s) => (s ? { ...s, attempted: [...s.attempted, fold(choiceFor)], phase: 'connecting' } : s));
    setChoiceFor(null);
  };
  const cancelWalk = () => {
    setSession(null); setOpened(null); setActiveNeed(null); setChoiceFor(null);
    clearInstallSession();
  };
  const endWalkIncomplete = () => {
    setOpened(null); setActiveNeed(null); setChoiceFor(null);
    setSession((s) => (s ? { ...s, phase: 'incomplete', note: t('Connect the rest later, from the harness’s row in the library.') } : s));
  };
  const retryWalk = () => setSession((s) => (s ? { ...s, phase: 'connecting', attempted: [], note: null } : s));
  const dismissWalk = () => { setSession(null); clearInstallSession(); };

  const act = async (id: string, f: () => Promise<unknown>) => {
    setBusy(id); setError(null);
    try { await f(); } catch (e) { setError(formatError(e)); }
    setBusy(null);
  };
  const add = (item: CatalogDefinition) => act(item.id, async () => {
    if (!spaceId) return;
    const created = await createDefinition({ spaceId, name: item.name, body: item.body, sourceId: item.id, sourceVersion: item.version });
    await library.refetch();
    startWalk(created, item.id);
  });

  const sessionReadiness = sessionDef ? installReadiness(sessionDef, integrations.data) : null;
  const sessionDone = session ? session.totalMissing - (sessionReadiness ? sessionReadiness.missing.length : session.totalMissing) : 0;
  const sessionWarnings = sessionReadiness?.diagnostics.some((d) => d.severity === 'warning') ?? false;
  const canRetry = isOwner && !!sessionReadiness && sessionReadiness.missing.length > 0;

  return (
    <div className="space-y-6">
      {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}

      {session && (
        <div className="rounded-md bg-[var(--surface-strong)] px-3 py-2 text-[12px] text-foreground" role="status">
          {session.phase === 'complete' ? (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                {sessionWarnings
                  ? t('{name} is installed — with check warnings', { name: sessionName })
                  : t('{name} is installed and passing', { name: sessionName })}
              </span>
              <Button size="xs" variant="ghost" onClick={dismissWalk}>{t('Dismiss')}</Button>
            </div>
          ) : session.phase === 'incomplete' ? (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">{session.note ?? t('{name} is not fully set up yet', { name: sessionName })}</span>
              {canRetry && <Button size="xs" variant="secondary" onClick={retryWalk}>{t('Retry')}</Button>}
              <Button size="xs" variant="ghost" onClick={dismissWalk}>{t('Dismiss')}</Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1">{t('Connectors for {harness} — {done} of {total} connected', { harness: sessionName, done: sessionDone, total: session.totalMissing })}</span>
              <Button size="xs" variant="ghost" onClick={endWalkIncomplete}>{t('Skip')}</Button>
              <Button size="xs" variant="ghost" onClick={cancelWalk}>{t('Cancel')}</Button>
            </div>
          )}
        </div>
      )}

      <PromotionsSection spaceId={spaceId} isOwner={isOwner} definitions={library.data}
        onChanged={() => { void library.refetch(); }} />

      <ConstraintsSection spaceId={spaceId} isOwner={isOwner}
        bodiesById={new Map(library.data.map((d) => [d.id, d.body]))} />

      <section className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className={`${FONT.lg} text-foreground`}>{t('In this Space')}</h2>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {defaultHarness
                ? defaultHarness.enabled
                  ? t('Default harness: {name}', { name: defaultHarness.name })
                  : t('Default harness: {name} · Off — Portfolios use Clayware’s built-in way', { name: defaultHarness.name })
                : t('A Portfolio that names no harness is worked the way built into Clayware. Make one of these the default to change that.')}
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setEditing('new')} disabled={!spaceId}>
            <Plus size={14} aria-hidden="true" />
            <span>{t('New harness')}</span>
          </Button>
        </div>
        <div className={`${SETTINGS_ISLAND} overflow-hidden`}>
          {library.loading ? <p className="px-5 py-3.5 text-[13px] text-muted-foreground">{t('Loading…')}</p>
            : library.data.length === 0 ? (
              <p className="px-5 py-3.5 text-[13px] text-muted-foreground">{t('No harnesses yet. Add one from the catalog below, or write a new one.')}</p>
            ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {library.data.map((d) => {
                const isDefault = d.id === fallback.data;
                const item = d.source_id ? catalogById.get(d.source_id) ?? null : null;
                const relation = catalogRelation(d, item);
                const needs = installReadiness(d, integrations.data).missing;
                const metaParts: string[] = [];
                if (d.source_id) metaParts.push(t('Official'));
                if (d.promoted_from_draft_id) metaParts.push(t('Promoted'));
                if ((relation.kind === 'current' || relation.kind === 'legacy-unknown') && relation.differs) metaParts.push(t('Edited locally'));
                if (!d.enabled) metaParts.push(t('Off'));
                return (
                  <div key={d.id} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-[var(--surface-strong)]/40">
                    <button type="button" onClick={() => setEditing(d)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:underline">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className={cn('truncate text-[13px] font-medium', d.enabled ? 'text-foreground' : 'text-muted-foreground')}>{d.name}</span>
                          {isDefault && (
                            <span className="shrink-0 rounded-sm bg-[var(--accent-subtle)] px-1.5 py-px text-[11px] font-medium text-[var(--accent-text)]">
                              {t('Default')}
                            </span>
                          )}
                          {metaParts.length > 0 && (
                            <span className="truncate text-[12px] text-muted-foreground">
                              {metaParts.join(' · ')}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[12px] text-muted-foreground">{firstLine(d.body)}</div>
                        {needs.length > 0 && (
                          <div className="text-[12px] text-[var(--status-warning)]">
                            {t('Needs: {names}', { names: needs.map((n) => n.name).join(', ') })}
                          </div>
                        )}
                      </div>
                      <CheckSummary diagnostics={checkHarness(parseDefinition(d.body), { connected, exceptions: exceptionsCtx })} />
                    </button>
                    {needs.length > 0 && (
                      <Button size="xs" variant="secondary" disabled={busy !== null}
                        onClick={() => startWalk(d, d.source_id ?? '')}>
                        {t('Set up connectors')}
                      </Button>
                    )}
                    {needs.length === 0 && relation.kind === 'update-available' && item && (
                      <Button size="xs" variant="secondary" disabled={busy !== null}
                        onClick={() => setReviewing({ definition: d, item })}>
                        <MenuIcon name="update" />
                              {t('Update v{from} → v{to}', { from: relation.installedVersion, to: relation.catalogVersion })}
                      </Button>
                    )}
                    <Switch
                      label={d.name}
                      value={d.enabled}
                      disabled={busy !== null}
                      onChange={(next) => void act(d.id, async () => { await setDefinitionEnabled(d.id, next); await library.refetch(); })}
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon-xs" variant="ghost" aria-label={t('More options')} disabled={busy !== null}>
                          <MoreHorizontal size={14} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing(d)}><MenuIcon name="edit" />{t('Edit')}</DropdownMenuItem>
                        {d.enabled && (
                          <DropdownMenuItem onSelect={() => setTrying(d)}><MenuIcon name="try" />{t('Try')}</DropdownMenuItem>
                        )}
                        {relation.kind === 'update-available' && item && needs.length > 0 && (
                          <DropdownMenuItem onSelect={() => setReviewing({ definition: d, item })}>
                            <MenuIcon name="update" />
                              {t('Update v{from} → v{to}', { from: relation.installedVersion, to: relation.catalogVersion })}
                          </DropdownMenuItem>
                        )}
                        {relation.kind === 'legacy-unknown' && item && (
                          <DropdownMenuItem onSelect={() => setReviewing({ definition: d, item })}>
                            <MenuIcon name="review" />
                            {t('Review catalog version')}
                          </DropdownMenuItem>
                        )}
                        {isOwner && d.enabled && (
                          <DropdownMenuItem onSelect={() => void act(d.id, () => fallback.set(isDefault ? null : d.id))}>
                            <MenuIcon name={isDefault ? 'unstar' : 'star'} />
                          {isDefault ? t('Stop using as default') : t('Make default')}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className={`${FONT.lg} text-foreground`}>{t('Add from the catalog')}</h2>
          <p className="mt-0.5 text-[12px] text-muted-foreground">{t('Ready-made harnesses from Clayware. Adding one copies it into this Space, where you can change it.')}</p>
        </div>
        {catalog.loading ? <p className="text-[12px] text-muted-foreground">{t('Loading…')}</p> : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {catalog.definitions.map((item) => (
            <div key={item.id} className={`${CARD_FLAT} flex flex-col gap-2 p-4`}>
              <div className="text-[13px] font-semibold text-foreground">{item.name}</div>
              <p className="line-clamp-2 text-[12px] text-muted-foreground">{item.description}</p>
              <ConnectorChips names={parseDefinition(item.body).connectors} connected={connected} />
              <div className="mt-auto flex items-center gap-2 pt-1">
                <Button size="xs" variant="ghost" onClick={() => setPreview(item)}>{t('Preview')}</Button>
                {added.has(item.id)
                  ? <span className="ml-auto text-[11px] text-[var(--status-success)]">{t('Installed')}</span>
                  : <Button size="xs" variant="secondary" className="ml-auto" onClick={() => void add(item)} disabled={busy !== null || !spaceId}>{busy === item.id ? t('Adding…') : t('Add')}</Button>}
              </div>
            </div>
          ))}
        </div>
        )}
      </section>

      <ExceptionCatalogSection spaceId={spaceId} isOwner={isOwner} />

      {preview && (
        <Dialog open onOpenChange={(o) => { if (!o) setPreview(null); }}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>{preview.name}</DialogTitle></DialogHeader>
            <div className="max-h-[60vh] overflow-y-auto text-[13px]"><MarkdownLite text={preview.body} /></div>
            <DialogFooter>
              {added.has(preview.id)
                ? <span className="text-[12px] text-[var(--status-success)]">{t('Installed')}</span>
                : <Button size="sm" onClick={() => void add(preview).then(() => setPreview(null))} disabled={busy !== null}>{t('Add')}</Button>}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {reviewing && (
        <CatalogReviewDialog definition={reviewing.definition} item={reviewing.item}
          onClose={() => setReviewing(null)}
          onDone={() => { void library.refetch(); setReviewing(null); }} />
      )}

      {opened && spaceId && (
        <ConnectDialogHost spaceId={spaceId} opened={opened} integrations={integrations.data} canEdit={isOwner}
          onClose={() => void closeDialog()}
          onCreated={(created) => setOpened((o) => (o ? { preset: o.preset, integration: created } : o))} />
      )}

      {session?.phase === 'needs-choice' && choiceFor && (
        <Dialog open onOpenChange={(o) => { if (!o) skipNeed(); }}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>{t('Connect {name}', { name: choiceFor })}</DialogTitle></DialogHeader>
            <RegistrySection connectedEndpoints={connectedEndpoints} canAdd={isOwner} initialQuery={choiceFor}
              onAdd={(e) => {
                setActiveNeed(choiceFor);
                setOpened(openedForRegistryEntry(e));
                setSession((s) => (s ? { ...s, phase: 'connecting' } : s));
              }} />
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={skipNeed}>{t('Skip')}</Button>
              <Button variant="ghost" size="sm" onClick={cancelWalk}>{t('Cancel')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {trying && <TryDefinition definition={trying} onClose={() => setTrying(null)} />}

      {editing && spaceId && (
        <HarnessEditor spaceId={spaceId} definition={editing === 'new' ? null : editing} connected={connected} isOwner={isOwner}
          exceptions={exceptionsCtx}
          onClose={() => setEditing(null)} onSaved={() => { void library.refetch(); setEditing(null); }} />
      )}
    </div>
  );
}

/** An installed copy held against the catalog version it came from: how far
 *  the texts have drifted, and the choice to take the catalog version —
 *  or, for an untouched copy from before versioning, to record which
 *  catalog version it already is. Updating replaces; nothing is merged. */
function CatalogReviewDialog({ definition, item, onClose, onDone }: {
  definition: Definition; item: CatalogDefinition; onClose: () => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const relation = catalogRelation(definition, item);
  const differs = 'differs' in relation ? relation.differs : false;
  const counts = lineDiffCounts(definition.body, item.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await f(); onDone(); } catch (e) { setError(formatError(e)); setBusy(false); }
  };
  const canUpdate = relation.kind === 'update-available' || (relation.kind === 'legacy-unknown' && differs);
  const canRecord = relation.kind === 'legacy-unknown' && !differs;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{definition.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-[12px] tabular-nums text-muted-foreground">{t('−{removed} / +{added} lines', { removed: counts.removed, added: counts.added })}</p>
          {differs && (
            <p className="text-[12px] text-foreground">{t('This copy differs from the catalog version. Updating replaces its name and text; local edits are not merged.')}</p>
          )}
          <div>
            <div className="mb-1 text-[11px] text-muted-foreground">{t('Installed copy')}</div>
            <div className="max-h-[24vh] overflow-y-auto rounded-md border border-[var(--border-default)] p-3 text-[13px]"><MarkdownLite text={definition.body} /></div>
          </div>
          <div>
            <div className="mb-1 text-[11px] text-muted-foreground">{t('Catalog version')}</div>
            <div className="max-h-[24vh] overflow-y-auto rounded-md border border-[var(--border-default)] p-3 text-[13px]"><MarkdownLite text={item.body} /></div>
          </div>
          {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>{t('Close')}</Button>
          {canRecord && (
            <Button size="sm" disabled={busy} onClick={() => void run(() => markDefinitionCatalogVersion(definition.id, item.version))}>
              {t('Record as catalog v{n}', { n: item.version })}
            </Button>
          )}
          {canUpdate && (
            <Button size="sm" disabled={busy} onClick={() => void run(() => applyDefinitionCatalogUpdate(definition.id, item))}>
              {t('Update to v{n}', { n: item.version })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function firstLine(body: string): string {
  return body.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#')) ?? '';
}

/** The connectors a catalog harness uses, marked by whether the Space has them. */
function ConnectorChips({ names, connected }: { names: string[]; connected: string[] }) {
  const { t } = useI18n();
  if (!names.length) return null;
  const have = new Set(connected.map((c) => c.trim().toLowerCase().replace(/\s+/g, '')));
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-[11px] text-muted-foreground">{t('Uses')}</span>
      {names.map((n) => (
        <span key={n} className={cn('rounded-md border border-[var(--border-default)] px-1.5 py-0.5 text-[11px]',
          have.has(n.toLowerCase().replace(/\s+/g, '')) ? 'text-[var(--text-secondary)]' : 'text-muted-foreground')}>
          {n}
        </span>
      ))}
    </div>
  );
}

/** Surface problems and warnings inline; stay quiet when checks pass. */
function CheckSummary({ diagnostics }: { diagnostics: Diagnostic[] }) {
  const { t } = useI18n();
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = diagnostics.filter((d) => d.severity === 'warning').length;
  if (!errors && !warnings) return null;
  return (
    <span className={cn('shrink-0 text-[12px] font-medium tabular-nums', errors ? 'text-[var(--status-danger)]' : 'text-[var(--status-warning)]')}>
      {errors ? t('Problems: {count}', { count: errors }) : t('Warnings: {count}', { count: warnings })}
    </span>
  );
}

const SEVERITY_CLASS: Record<Diagnostic['severity'], string> = {
  error: 'text-[var(--status-danger)]',
  warning: 'text-[var(--status-warning)]',
  hint: 'text-muted-foreground',
};

/** What the check found, as the person writes: each finding with how to fix it. */
function Diagnostics({ diagnostics }: { diagnostics: Diagnostic[] }) {
  const { t } = useI18n();
  if (!diagnostics.length) return <p className="text-[12px] text-[var(--status-success)]">{t('No problems found.')}</p>;
  const label: Record<Diagnostic['severity'], string> = { error: t('Problem'), warning: t('Warning'), hint: t('Hint') };
  return (
    <ul className="space-y-1.5" aria-label={t('Check')}>
      {diagnostics.map((d, i) => (
        <li key={`${d.code}-${i}`} className="text-[12px] leading-relaxed">
          <span className={cn('mr-1.5 font-medium', SEVERITY_CLASS[d.severity])}>{label[d.severity]}</span>
          <span className="text-foreground">{d.message}</span>
          {d.fix && <span className="block text-muted-foreground">{d.fix}</span>}
        </li>
      ))}
    </ul>
  );
}

function HarnessEditor({ spaceId, definition, connected, isOwner, exceptions, onClose, onSaved }: {
  spaceId: string; definition: Definition | null; connected: string[]; isOwner: boolean;
  exceptions: { catalog: string[]; installed: string[] }; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(definition?.name ?? '');
  const [body, setBody] = useState(definition?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skillFileRef = useRef<HTMLInputElement>(null);
  const importSkillFile = async (file: File) => {
    try {
      const text = await file.text();
      const draft = skillToHarness(text, { fallbackName: file.name.replace(/\.md$/i, '') });
      setName(draft.name);
      setBody(draft.body);
      setError(null);
    } catch (e) {
      setError(formatError(e));
    }
  };
  const diagnostics = useMemo(() => checkHarness(parseDefinition(body), { connected, exceptions }), [body, connected, exceptions]);
  // Errors block saving (CLAUDE.md: a harness is checked as it is saved);
  // warnings and hints are shown but left to the person's judgment.
  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await f(); onSaved(); } catch (e) { setError(formatError(e)); setBusy(false); }
  };
  const save = () => run(() => (definition
    ? updateDefinition(definition.id, { name: name.trim(), body })
    : createDefinition({ spaceId, name, body })));
  const remove = async () => {
    if (!definition || !(await appDialog.confirm(t('Delete “{name}”? Portfolios and Elements that follow it go back to the Space’s default.', { name: definition.name })))) return;
    void run(() => deleteDefinition(definition.id));
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{definition ? t('Edit harness') : t('New harness')}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          {definition ? (
            <p className="text-[11px] tabular-nums text-muted-foreground">{t('Updated')} {definition.updated_at.slice(0, 10)}</p>
          ) : (
            <div className="flex items-center justify-end">
              <input
                ref={skillFileRef}
                type="file"
                accept=".md,text/markdown,text/plain"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importSkillFile(f);
                  e.target.value = '';
                }}
              />
              <Button type="button" variant="ghost" size="xs" onClick={() => skillFileRef.current?.click()}>
                {t('Import SKILL.md')}
              </Button>
            </div>
          )}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Name')} className="h-8 text-[13px] md:text-[13px]" />
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={14} spellCheck={false} className="font-mono text-[12px]"
            placeholder={'# 目的\n…\n# 進め方\n1. …\n# 止める条件\n- …\n# 使うコネクタ\n- GitHub\n# 成果物の型\n```md\n# …\n```'} />
          {body.trim() && <Diagnostics diagnostics={diagnostics} />}
          {definition && <CalibrationSection spaceId={spaceId} definitionId={definition.id} isOwner={isOwner} />}
          {definition && <ActiveConstraintsSection spaceId={spaceId} definitionId={definition.id} isOwner={isOwner} />}
          {definition && <DefinitionTestsSection spaceId={spaceId} definitionId={definition.id} savedBody={definition.body} editingBody={body} />}
          {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
        </div>
        <DialogFooter>
          {definition && <Button variant="ghost" size="sm" className="mr-auto text-[var(--status-danger)]" onClick={remove} disabled={busy}>{t('Delete')}</Button>}
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>{t('Cancel')}</Button>
          <Button size="sm" onClick={() => void save()} disabled={busy || !name.trim() || !body.trim() || hasErrors}>{t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The definition's calibration drill-down (B5): how its verifier's
 *  checked verdicts paired with people's eventual judgements over the
 *  trailing window — agree / false pass / false fail, the three
 *  numbers that answer "is my verifier lying to me on this
 *  definition" — and, when the tick evaluator has queued the
 *  definition for revision, the claim itself with the owner's two
 *  answers (the definition was revised, or the claim is dismissed).
 *  Nothing renders until pairs exist: calibration speaks only where
 *  a person judged the work, and silence below the data is the
 *  honest state, not a missing feature. Resolving goes through the
 *  owner-checked RPC; a member sees the claim but no buttons. */
function CalibrationSection({ spaceId, definitionId, isOwner }: {
  spaceId: string; definitionId: string; isOwner: boolean;
}) {
  const { t } = useI18n();
  const { calibration, candidate, loading, refetch } = useDefinitionCalibration(spaceId, definitionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const summary = calibrationSummaryOf(calibration);
  if (loading || (!summary && !candidate)) return null;
  const resolve = async (status: 'dismissed' | 'addressed') => {
    if (!candidate) return;
    setBusy(true); setError(null);
    try { await resolveRevisionCandidate(candidate.id, status); refetch(); }
    catch (e) { setError(formatError(e)); }
    setBusy(false);
  };
  return (
    <div className="space-y-2 rounded-md border border-[var(--border-default)] p-3">
      <div className="text-[11px] text-muted-foreground">{t('Verifier calibration')}</div>
      {summary && (
        <p className="text-[12px] tabular-nums text-foreground">
          {t('Agree {agree} · False pass {fp} · False fail {ff} — {n} paired results in the last {days} days', {
            agree: summary.agree, fp: summary.falsePass, ff: summary.falseFail, n: summary.pairs, days: summary.windowDays,
          })}
        </p>
      )}
      {candidate && (
        <div className="space-y-2">
          <p className="text-[12px] text-[var(--status-warning)]">
            {candidate.reason === 'false_pass_heavy'
              ? t('Queued for revision: this verifier passes work people send back ({errors} of {n} paired results, {rate}%).', {
                  errors: candidateErrorCount(candidate), n: candidate.pairs, rate: ratePercent(candidate.rate),
                })
              : candidate.reason === 'false_fail_heavy'
                ? t('Queued for revision: this verifier fails work people accept ({errors} of {n} paired results, {rate}%).', {
                    errors: candidateErrorCount(candidate), n: candidate.pairs, rate: ratePercent(candidate.rate),
                  })
                : t('Queued for revision.')}
          </p>
          {isOwner && (
            <div className="flex items-center gap-2">
              <Button size="xs" variant="secondary" disabled={busy} onClick={() => void resolve('addressed')}>{t('Mark addressed')}</Button>
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => void resolve('dismissed')}>{t('Dismiss')}</Button>
            </div>
          )}
          {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
        </div>
      )}
    </div>
  );
}

/** The learned-constraints queue (B6): the lessons the tick's
 *  derivation drafted from this Space's outcome clusters, waiting for
 *  an owner's Activate / Reject. Each draft shows its text, its
 *  target, where the lesson came from, the baseline it claims it
 *  will move (the failure's rate over the target's recent runs) and
 *  how many outcomes stand as evidence — the decision minimum for
 *  "do I believe this lesson", and nothing else. Activation goes
 *  through the owner-checked, hash-bound RPC: if the target was
 *  edited after drafting, the RPC refuses and the error says why.
 *  The KPI line is the loop's own scoreboard: drafted / active /
 *  established / not helping. Nothing renders at all until the
 *  derivation has something to say. */
function ConstraintsSection({ spaceId, isOwner, bodiesById }: {
  spaceId: string | null; isOwner: boolean; bodiesById: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  const { drafts, constraints, loading, refetch } = useSpaceConstraintQueue(spaceId);
  const { tests: spaceTests } = useSpaceDefinitionTests(spaceId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!spaceId || (drafts.length === 0 && constraints.length === 0 && !loading)) return null;
  const kpi = constraintKpiOf(drafts, constraints);
  const derivedLabel = (d: (typeof drafts)[number]) =>
    d.derived_from === 'verifier_gap' ? t('From verifier gaps')
      : d.derived_from === 'rejection_cluster' ? t('From work people rejected')
      : t('From a repeated correction');
  const decide = async (id: string, act: 'activate' | 'reject') => {
    setBusyId(id); setError(null);
    try {
      if (act === 'activate') await activateConstraintDraft(id);
      else await rejectConstraintDraft(id);
      refetch();
    } catch (e) { setError(formatError(e)); }
    setBusyId(null);
  };
  return (
    <div className="space-y-2">
      <h3 className="text-[13px] font-semibold text-foreground">{t('Learned constraints')}</h3>
      <p className="text-[11px] tabular-nums text-muted-foreground">
        {t('{proposed} drafted · {activated} active · {established} established · {ineffective} not helping', {
          proposed: kpi.proposed, activated: kpi.active, established: kpi.established, ineffective: kpi.ineffective,
        })}
      </p>
      <div>
        {drafts.map((d) => {
          const baseline = draftBaselineOf(d);
          return (
            <div key={d.id} className="-mx-2 flex w-[calc(100%+16px)] items-start gap-2 rounded-md px-2 py-2 transition-colors hover:bg-[var(--surface-strong)]">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-[13px] font-medium text-foreground">{d.constraint_text}</div>
                <div className="truncate text-[12px] text-muted-foreground">
                  {d.targetName} · {derivedLabel(d)}
                </div>
                {d.target_definition_id && bodiesById.get(d.target_definition_id) !== undefined && (
                  <ConstraintTestSummaryLine
                    body={bodiesById.get(d.target_definition_id)!}
                    tests={spaceTests.filter((x) => x.definition_id === d.target_definition_id)}
                  />
                )}
                {baseline && (
                  <div className="text-[11px] tabular-nums text-muted-foreground">
                    {t('This failure showed in {with} of {total} runs ({rate}%)', {
                      with: baseline.withSignature, total: baseline.windowOutcomes, rate: baseline.ratePercent,
                    })}
                    {' · '}
                    {t('Evidence: {n} results', { n: d.evidence_outcome_ids.length })}
                    {d.expires_at ? ` · ${t('Review by {date}', { date: d.expires_at.slice(0, 10) })}` : ''}
                  </div>
                )}
              </div>
              {isOwner && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button size="xs" variant="secondary" disabled={busyId !== null} onClick={() => void decide(d.id, 'activate')}>{t('Activate')}</Button>
                  <Button size="xs" variant="ghost" disabled={busyId !== null} onClick={() => void decide(d.id, 'reject')}>{t('Reject')}</Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
    </div>
  );
}

/** A definition's active constraints (B6), in its editor: the rules
 *  currently layered over this body — rendered into its effective
 *  body at resolution, never written into the body itself — each with
 *  its scoreboard. A constraint whose failure is not going down is
 *  flagged here in warning tone; flagging is all the measurement
 *  does. Retiring one is the owner's act (Deactivate), here or
 *  nowhere — nothing retires a constraint on its own. */
function ActiveConstraintsSection({ spaceId, definitionId, isOwner }: {
  spaceId: string; definitionId: string; isOwner: boolean;
}) {
  const { t } = useI18n();
  const { constraints, loading, refetch } = useDefinitionConstraints(spaceId, definitionId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (loading || constraints.length === 0) return null;
  const retire = async (id: string) => {
    setBusyId(id); setError(null);
    try { await deactivatePlanningConstraint(id, 'owner'); refetch(); }
    catch (e) { setError(formatError(e)); }
    setBusyId(null);
  };
  return (
    <div className="space-y-2 rounded-md border border-[var(--border-default)] p-3">
      <div className="text-[11px] text-muted-foreground">{t('Active constraints')}</div>
      {constraints.map((c) => {
        const fx = constraintEffectOf(c);
        return (
          <div key={c.id} className="space-y-1">
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-[12px] text-foreground">{c.constraint_text}</p>
              {isOwner && (
                <Button size="xs" variant="ghost" className="shrink-0" disabled={busyId !== null} onClick={() => void retire(c.id)}>{t('Deactivate')}</Button>
              )}
            </div>
            <p className={`text-[11px] tabular-nums ${fx.status === 'ineffective' ? 'text-[var(--status-warning)]' : 'text-muted-foreground'}`}>
              {fx.status === 'ineffective'
                ? t('Not helping — the failure it targets has not gone down ({with} of {under} runs under it; it was {rate}% before)', {
                    with: fx.withSignature, under: fx.under, rate: fx.baselinePercent,
                  })
                : fx.status === 'established'
                  ? t('Holding — the failure rate has stayed below where it started')
                  : fx.status === 'improving'
                    ? t('Helping — the failure is going down ({with} of {under} runs under it; it was {rate}% before)', {
                        with: fx.withSignature, under: fx.under, rate: fx.baselinePercent,
                      })
                    : t('Still measuring — {under} runs under it so far', { under: fx.under })}
            </p>
          </div>
        );
      })}
      {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
    </div>
  );
}

/** The constraint review's test line (B14 §8.3, D2): how the target
 *  definition's tests stand against its CURRENT body — one line of
 *  information at the moment of the activation decision. It never
 *  blocks activation and never renders when the definition has no
 *  tests; absence is not a warning, and the owner's judgement
 *  decides. */
function ConstraintTestSummaryLine({ body, tests }: { body: string; tests: DefinitionTest[] }) {
  const { t } = useI18n();
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    definitionBodyHashWeb(body).then((h) => { if (live) setHash(h); }).catch(() => { /* no line without the hash */ });
    return () => { live = false; };
  }, [body]);
  const summary = hash ? constraintTestSummary(tests, hash) : null;
  if (!summary) return null;
  return (
    <div className="text-[11px] tabular-nums text-muted-foreground">
      {t('Definition tests — {pass} passed · {fail} failed · {old} older-version results, of {total}', {
        pass: summary.passCurrent, fail: summary.failCurrent, old: summary.oldVersion, total: summary.total,
      })}
    </div>
  );
}

/** The latest test run's steps, inline (the drill-down §8.2 asks
 *  for): the run is a real run on a real Element, and its step
 *  record is the audit's own — read here the way the heartbeat
 *  card reads a wake's. */
function TestRunSteps({ runId }: { runId: string }) {
  const { t } = useI18n();
  const { steps, loading } = useHeartbeatSteps(runId);
  if (loading) return <p className="mt-1 text-[12px] text-muted-foreground">{t('Loading…')}</p>;
  if (!steps.length) return <p className="mt-1 text-[12px] text-muted-foreground">{t('No steps recorded.')}</p>;
  return (
    <ol className="mt-1 space-y-1 border-l border-border/60 pl-3">
      {steps.map((s) => (
        <li key={s.idx} className="text-[12px] text-muted-foreground">
          <span className="text-foreground/80">{s.title}</span>
          {s.detail && <span className="block whitespace-pre-wrap">{s.detail}</span>}
        </li>
      ))}
    </ol>
  );
}

/** The definition's tests (B14 §8.2): the fixtures a person cut
 *  from real runs, each with its latest settled result on one line
 *  (pass/fail + the classification + the first divergence), and the
 *  freshness chips on their two separate axes — a result that tried
 *  an older body, a fixture past the staleness age, and the taint
 *  mark a web-reading source run leaves. Launching is always a
 *  person's act (D7); a launch runs against the body AS EDITED here
 *  when it differs from the saved one (D6), the result binding to
 *  that body's hash. Actions a manifest no longer declares are
 *  named as a courtesy before launch — never a block (§5.4). */
function DefinitionTestsSection({ spaceId, definitionId, savedBody, editingBody }: {
  spaceId: string; definitionId: string; savedBody: string; editingBody: string;
}) {
  const { t } = useI18n();
  const { tests, loading, refetch } = useDefinitionTests(definitionId);
  const integrations = useIntegrations(spaceId);
  const [savedHash, setSavedHash] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    definitionBodyHashWeb(savedBody).then((h) => { if (live) setSavedHash(h); }).catch(() => { /* chips wait for the hash */ });
    return () => { live = false; };
  }, [savedBody]);
  const manifestActions = useMemo(() => manifestActionsByIntegration(integrations.data), [integrations.data]);
  const knownIds = useMemo(() => new Set(integrations.data.map((r) => r.id)), [integrations.data]);
  const bodyOverride = editingBody !== savedBody ? editingBody : undefined;
  const busy = busyId !== null || runningAll;

  const launch = async (testId: string) => {
    const res = await launchDefinitionTestRun(testId, bodyOverride);
    if (!res.ok) throw new Error(res.reason);
  };
  const runOne = async (testId: string) => {
    setBusyId(testId); setError(null);
    try { await launch(testId); refetch(); } catch (e) { setError(formatError(e)); }
    setBusyId(null);
  };
  const runAll = async () => {
    setRunningAll(true); setError(null);
    try {
      // Sequential on purpose (§8.2): one run at a time — cost, and
      // the replay transport's simplicity.
      for (const test of tests) await launch(test.id);
      refetch();
    } catch (e) { setError(formatError(e)); }
    setRunningAll(false);
  };
  const remove = async (test: DefinitionTest) => {
    if (!(await appDialog.confirm(t('Delete the test “{name}”?', { name: test.name })))) return;
    setBusyId(test.id); setError(null);
    try { await deleteDefinitionTest(test.id); refetch(); }
    catch (e) { setError(formatError(e)); }
    setBusyId(null);
  };

  if (loading) return null;
  return (
    <div className="space-y-2 rounded-md border border-[var(--border-default)] p-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 text-[11px] text-muted-foreground">{t('Definition tests')}</div>
        {tests.length > 1 && (
          <Button size="xs" variant="secondary" disabled={busy} onClick={() => void runAll()}>{t('Run all tests')}</Button>
        )}
      </div>
      {tests.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t('No tests yet. Record one from a finished run or the Audit log.')}</p>
      ) : (
        <>
          {bodyOverride !== undefined && (
            <p className="text-[11px] text-muted-foreground">
              {t('Tests run against the body as edited here. Results bind to that version and read as older-version results once the saved body differs.')}
            </p>
          )}
          {tests.map((test) => {
            const verdict = readTestVerdict(test.last_result);
            const fresh = testFreshness(test, savedHash, new Date());
            const vanished = integrations.loading ? [] : vanishedActions(test, manifestActions, knownIds);
            return (
              <div key={test.id} className="space-y-1">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] text-foreground">{test.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {test.source_run_label} · {test.captured_at.slice(0, 10)} · {t('{n} exchanges', { n: fixtureExchangeCount(test) })}
                    </p>
                  </div>
                  <Button size="xs" variant="secondary" className="shrink-0" disabled={busy} onClick={() => void runOne(test.id)}>{t('Run test')}</Button>
                  <Button size="xs" variant="ghost" className="shrink-0 text-[var(--status-danger)]" disabled={busy} onClick={() => void remove(test)}>{t('Delete')}</Button>
                </div>
                <div className="flex flex-wrap items-baseline gap-x-2 text-[11px]">
                  {verdict ? (
                    <button
                      type="button"
                      className="text-left"
                      aria-expanded={!!test.last_run_id && openRunId === test.last_run_id}
                      onClick={() => { if (test.last_run_id) setOpenRunId(openRunId === test.last_run_id ? null : test.last_run_id); }}
                    >
                      <span className={verdict.outcome === 'pass' ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'}>
                        {verdict.outcome === 'pass' ? t('Passed') : t('Failed')}
                      </span>
                      <span className="text-muted-foreground"> · {verdict.classification}</span>
                      {verdict.firstDivergence && (
                        <span className="text-muted-foreground">
                          {' · '}{t('First divergence: {kind} ({action})', { kind: verdict.firstDivergence.kind, action: verdict.firstDivergence.action })}
                        </span>
                      )}
                    </button>
                  ) : (
                    <span className="text-muted-foreground">{t('No result yet')}</span>
                  )}
                  {fresh.staleBody && <span className="text-[var(--status-warning)]">{t('Result for an older version')}</span>}
                  {fresh.oldFixture && <span className="text-[var(--status-warning)]">{t('Old fixture')}</span>}
                  {test.tainted && <span className="text-[var(--status-warning)]">{t('Tainted')}</span>}
                </div>
                {vanished.length > 0 && (
                  <p className="text-[11px] text-[var(--status-warning)]">
                    {t('Some recorded actions no longer exist: {names}. The test can still run; the replay will name them as divergences.', { names: vanished.join(', ') })}
                  </p>
                )}
                {test.last_run_id && openRunId === test.last_run_id && <TestRunSteps runId={test.last_run_id} />}
              </div>
            );
          })}
        </>
      )}
      {error && <p className="text-[12px] text-[var(--status-danger)]">{error}</p>}
    </div>
  );
}
