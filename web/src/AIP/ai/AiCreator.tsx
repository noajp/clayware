'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Blocks, Brain, Calendar, CodeXml, FileText, Globe, ListChecks, Pencil, Plug, Plus, TriangleAlert, Users,
} from '@/ui/icons';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Textarea } from '@/ui/textarea';
import { Select } from '@/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/dialog';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatError } from '@/Function/shared/formatError';
import { LABEL_PALETTE } from '@/Function/shared/labelColor';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { integrationStatus, presetById } from '@/AIP/connectors/catalog';
import { useIntegrations } from '@/AIP/connectors/data';
import { IntegrationIcon } from '@/AIP/connectors/IntegrationDetailDialog';
import type { Integration } from '@/types/database';
import { CHAT_EFFORT_OPTIONS } from './claySettings';
import {
  AI_CAPABILITIES, AI_MEMORY_SCOPES, chatAiId, effectiveCapabilities, modelCapabilityState,
  type AiCapabilityId, type AiDefinition, type AiModelId, type AvailableAiModel,
  type CapabilityLevel,
} from './aiCreatorModel';
import {
  setSessionAi, uploadAiAvatar, useAiDefinitions, useAvailableAiModels, useSaveAi,
  useSessionAiId, type AiDraft,
} from './aiCreatorData';
import { useCopilotConversation } from './CopilotProvider';

// The AIs, standing on the Chat screen itself: square tiles in a row,
// each one a name badge on a strap — the face large, the name, the
// role, and the marks of what this one can really do here. A tap
// switches the conversation to that AI. Settings holds the same
// tiles larger, to edit and to add; the editor is one sheet either
// way (docs/research/2026-12-action-ai-creator.md).
//
// A mark is never decoration. A capability shows only when the
// definition asked for it and this place and this configured model
// carry it, dimmed when the model carries only part of it (an
// external model's web is Clayware's public-information tools, not
// Anthropic's search; its sandbox mark is absent altogether), and
// a service's logo only when that service is really connected here
// and the definition may use connections. The model and the effort
// live in the definition, so the conversation screen never names
// them: who you are talking to is the whole of it.

type ModelList = ReturnType<typeof useAvailableAiModels>;

/** What a model cannot do inside one capability, in one line — the
 *  editor's description and the badge mark's title say the same. */
function modelLimitText(
  model: AvailableAiModel, id: AiCapabilityId, t: (s: string) => string,
): string | null {
  if (id === 'web' && modelCapabilityState(model, id) === 'partial') {
    return model.chat.webSearch
      ? t('Search and public information; pages only through the explore sub-agent.')
      : t('Clayware public information only — no web search, page reading, or explore sub-agent.');
  }
  if (id === 'files' && !model.vision) return t('Files in Clayware; this model cannot read images.');
  if (id === 'memory' && !model.chat.automaticMemory) {
    return t('Explicit memory only — automatic memory capture does not run.');
  }
  return null;
}

const CAPABILITY_ICONS: Record<AiCapabilityId, typeof Globe> = {
  web: Globe,
  code: CodeXml,
  files: FileText,
  memory: Brain,
  connections: Plug,
  work: ListChecks,
  apps: Blocks,
  schedule: Calendar,
  delegate: Users,
};

/** The services a badge may claim: connected in this place, of a
 *  kind Chat assembles, with declared commands (Drive's are typed,
 *  not a manifest). Untested, off, expired and undeclared stay off
 *  the badge, exactly as the turn leaves them out. */
function connectedServices(integrations: Integration[]): Integration[] {
  return integrations.filter((i) =>
    (i.kind === 'mcp' || i.kind === 'http')
    && integrationStatus(i) === 'connected'
    && (i.manifest != null || i.preset === 'google-drive'));
}

/** An AI's face: the picture its person uploaded, or its colour and
 *  the first letter of its name. Nothing is generated. */
export function AiFace({ name, avatarUrl, avatarColor, size }: {
  name: string; avatarUrl?: string | null; avatarColor?: string | null; size: number;
}) {
  const style = { width: size, height: size, ...(avatarColor ? { backgroundColor: avatarColor } : {}) };
  return (
    <span aria-hidden="true" style={style}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--surface-strong)] font-semibold text-white">
      {avatarUrl
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={avatarUrl} alt="" className="size-full object-cover" />
        : <span style={{ fontSize: Math.round(size * 0.44) }}>{name.trim().charAt(0) || '?'}</span>}
    </span>
  );
}

/** The marks under a name: the capabilities that are really in
 *  effect here, and the logos of the services really connected. */
function AiMarks({ ai, spaceId, services, cap, modelList }: {
  ai: AiDefinition; spaceId: string | null; services: Integration[]; cap: number;
  modelList: ModelList;
}) {
  const { t } = useI18n();
  const model = modelList.models.find((m) => m.id === ai.model) ?? null;
  const effective = effectiveCapabilities(ai, { spaceId, connectedServices: services.length }, model);
  const marks = AI_CAPABILITIES.filter((c) => c.id !== 'connections' && effective[c.id] !== 'off');
  const logos = effective.connections === 'off' ? [] : services;
  const shown = marks.slice(0, Math.max(0, cap - Math.min(logos.length, 3)));
  const rest = marks.length - shown.length + Math.max(0, logos.length - 3);
  if (!model && !modelList.loading) {
    const note = modelList.error
      ? t('Could not check which models are configured.')
      : t('This AI model is not configured on this server.');
    return (
      <span className="flex h-4 items-center justify-center text-[var(--status-danger)]" title={note}>
        <TriangleAlert size={13} />
      </span>
    );
  }
  return (
    <span className="flex h-4 items-center justify-center gap-1 text-muted-foreground">
      {shown.map((c) => {
        const Icon = CAPABILITY_ICONS[c.id];
        const limit = model ? modelLimitText(model, c.id, t) : null;
        const partial = !!model && modelCapabilityState(model, c.id) === 'partial';
        return (
          <span key={c.id}
            title={`${t(c.label)} · ${t(effective[c.id] === 'read' ? 'Read' : 'Act')}${limit ? ` · ${limit}` : ''}`}
            className={`flex ${partial ? 'opacity-45' : ''}`}>
            <Icon size={13} />
          </span>
        );
      })}
      {logos.slice(0, 3).map((i) => (
        <span key={i.id} title={i.name} className="flex">
          <IntegrationIcon name={i.name} icon={i.icon ?? presetById(i.preset)?.icon ?? null} size={16} />
        </span>
      ))}
      {rest > 0 && <span className="text-[10px] tabular-nums">+{rest}</span>}
    </span>
  );
}

/** One AI as a square name badge: the strap's clip at the top, the
 *  face large, the name and the role, the marks of what it can do. */
function AiTile({ ai, spaceId, services, selected, large = false, modelList }: {
  ai: AiDefinition; spaceId: string | null; services: Integration[]; selected: boolean;
  large?: boolean; modelList: ModelList;
}) {
  return (
    <span className={`relative flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-[14px] border px-2 pb-2 pt-3.5 text-center transition-colors ${
      selected
        ? 'border-[var(--accent-default)] bg-[var(--accent-subtle)]'
        : 'border-[var(--border-subtle)] bg-[var(--surface-muted)]/60'
    }`}>
      {/* The strap: two cords meeting at the badge's clip. */}
      <span aria-hidden="true" className="absolute left-1/2 top-0 flex -translate-x-1/2 flex-col items-center">
        <span className="flex gap-[7px]">
          <span className="h-2.5 w-px origin-bottom rotate-[24deg] bg-[var(--border-default)]" />
          <span className="h-2.5 w-px origin-bottom -rotate-[24deg] bg-[var(--border-default)]" />
        </span>
        <span className="h-[5px] w-4 rounded-full border border-[var(--border-default)] bg-[var(--surface-raised)]" />
      </span>
      <AiFace name={ai.name} avatarUrl={ai.avatarUrl} avatarColor={ai.avatarColor} size={large ? 56 : 38} />
      <span className={`w-full truncate font-medium leading-tight text-foreground ${large ? 'text-[14px]' : 'text-[12px]'}`}>{ai.name}</span>
      <span className={`w-full truncate leading-tight text-muted-foreground ${large ? 'text-[12px]' : 'text-[10px]'}`} title={ai.role}>{ai.role}</span>
      <AiMarks ai={ai} spaceId={spaceId} services={services} cap={large ? 9 : 6} modelList={modelList} />
    </span>
  );
}

/**
 * The row of AIs on the Chat screen — the six presets from the start,
 * the person's own after them, a tap to switch. Switching retires
 * the conversation's open run first (a run pins its model, its
 * frozen prefix and its permissions), so the next send is the new
 * AI's whole; a turn in flight or waiting on a person is never cut.
 */
export function AiTileRow({ onPicked }: { onPicked?: () => void }) {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const { ais } = useAiDefinitions();
  const modelList = useAvailableAiModels();
  const { data: integrations } = useIntegrations(spaceId);
  const {
    library, sessionId, draftAiId, setDraftAiId, streaming, stopping, pendingApproval, retireActiveRun,
  } = useCopilotConversation();
  const sessionAiId = useSessionAiId(sessionId);
  const qc = useQueryClient();
  const [picked, setPicked] = useState<{ sessionId: string | null; id: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ editing: AiDefinition | null } | null>(null);
  if (!ais.length) return null;
  const services = connectedServices(integrations);
  const currentId = (picked && picked.sessionId === sessionId ? picked.id : null)
    ?? chatAiId({
      sessionId,
      listedAiId: library.sessions.find((s) => s.id === sessionId)?.current_ai_definition_id,
      storedAiId: sessionAiId,
      draftAiId,
    }, ais)
    ?? ais[0].id;
  const current = ais.find((a) => a.id === currentId) ?? ais[0];
  const busy = streaming || stopping || !!pendingApproval;

  const pick = async (id: string) => {
    if (busy || id === currentId) return;
    setNote(null);
    try {
      if (sessionId) {
        if (!await retireActiveRun()) {
          setNote(t('This turn is still running or waiting. Switch AI when it ends.'));
          return;
        }
        await setSessionAi(sessionId, id);
        // The list too, or the sidebar keeps filing this conversation
        // under whoever held it before the switch.
        library.noteSessionAi(sessionId, id);
        void qc.invalidateQueries({ queryKey: ['ai-session-current', sessionId] });
      } else {
        setDraftAiId(id);
      }
      setPicked({ sessionId, id });
      onPicked?.();
    } catch (e) {
      setNote(formatError(e));
    }
  };

  return (
    <div className="flex-none px-8 pt-2">
      <div className="mx-auto flex w-fit max-w-full items-start gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label={t('Who you are talking to')}>
        {ais.map((ai) => (
          <button key={ai.id} type="button" role="radio" aria-checked={ai.id === current.id}
            disabled={busy} onClick={() => { void pick(ai.id); }}
            title={ai.role ? `${ai.name} — ${ai.role}` : ai.name}
            className="w-[98px] shrink-0 rounded-[14px] outline-none transition-opacity disabled:opacity-60">
            <AiTile ai={ai} spaceId={spaceId} services={services} selected={ai.id === current.id} modelList={modelList} />
          </button>
        ))}
        <div className="flex shrink-0 flex-col gap-1.5 pt-1">
          <Button type="button" variant="ghost" size="icon-sm" disabled={busy}
            title={t('Make an AI')} aria-label={t('Make an AI')} className="text-muted-foreground"
            onClick={() => setEditor({ editing: null })}>
            <Plus size={15} />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" disabled={busy}
            title={t('Edit this AI')}
            aria-label={t('Edit this AI')}
            className="text-muted-foreground"
            onClick={() => setEditor({ editing: current })}>
            <Pencil size={14} />
          </Button>
        </div>
      </div>
      {note && <p role="alert" className="pb-1 text-center text-[12px] text-[var(--status-danger)]">{note}</p>}
      {editor && (
        <AiEditor
          key={editor.editing?.id ?? 'new'}
          editing={editor.editing}
          spaceId={spaceId}
          services={services}
          modelList={modelList}
          onClose={() => setEditor(null)}
          onSaved={(id) => { setEditor(null); void pick(id); }}
        />
      )}
    </div>
  );
}

/** Settings › AIs: the same badges, larger — add one, edit your own,
 *  editing a preset changes it in place for this person. Chat stays the main door;
 *  this is where they are kept. */
export function AiSettings() {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const { ais, loading } = useAiDefinitions();
  const modelList = useAvailableAiModels();
  const { data: integrations } = useIntegrations(spaceId);
  const [editor, setEditor] = useState<{ editing: AiDefinition | null } | null>(null);
  const services = connectedServices(integrations);
  if (loading) return <p className="text-[13px] text-muted-foreground">{t('Loading…')}</p>;
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {ais.map((ai) => (
          <div key={ai.id} className="flex flex-col gap-1.5">
            <AiTile ai={ai} spaceId={spaceId} services={services} selected={false} large modelList={modelList} />
            <Button type="button" variant="ghost" size="xs" className="self-center text-muted-foreground"
              onClick={() => setEditor({ editing: ai })}>
              <Pencil size={12} />
              {t('Edit')}
            </Button>
          </div>
        ))}
        <button type="button" onClick={() => setEditor({ editing: null })}
          className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-[var(--border-default)] text-muted-foreground transition-colors hover:bg-[var(--surface-muted)] hover:text-foreground">
          <Plus size={20} />
          <span className="text-[13px] font-medium">{t('Make an AI')}</span>
        </button>
      </div>
      {editor && (
        <AiEditor
          key={editor.editing?.id ?? 'new'}
          editing={editor.editing}
          spaceId={spaceId}
          services={services}
          modelList={modelList}
          onClose={() => setEditor(null)}
          onSaved={() => setEditor(null)}
        />
      )}
    </div>
  );
}

const BLANK: AiDraft = {
  name: '',
  role: '',
  behavior: '',
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  capabilities: { web: 'read', files: 'read', memory: 'act', work: 'read' },
  memoryScope: 'person',
  caution: 'standard',
  avatarUrl: null,
  avatarColor: LABEL_PALETTE[6].hex,
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Choices<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly { id: T; label: string }[]; onChange: (v: T) => void; label: string;
}) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={label} className="flex shrink-0 items-center gap-0.5 rounded-lg bg-[var(--surface-muted)] p-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-md px-2.5 py-1 text-[12px] transition-colors ${
            value === o.id ? 'bg-[var(--surface-raised)] font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
          }`}>
          {t(o.label)}
        </button>
      ))}
    </div>
  );
}

/**
 * One sheet: face and name, role, brain, what it may do, memory.
 * Only the models this server has configured (the authenticated
 * list, never a baked-in one), only levels a capability really
 * offers, and a capability this model or this scope cannot carry
 * says so in a line instead of standing there as a dead toggle.
 * There is no tone setting — the register is read off the person
 * talking — and nothing here can loosen the platform's hard parts:
 * evidence, approval, secret isolation and the mechanical log are
 * not the character's to switch off. Caution only ever adds.
 */
function AiEditor({ editing, spaceId, services, modelList, onClose, onSaved }: {
  editing: AiDefinition | null;
  spaceId: string | null;
  services: Integration[];
  modelList: ModelList;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t } = useI18n();
  const save = useSaveAi();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AiDraft>(() => editing
    ? {
      name: editing.name, role: editing.role, behavior: editing.behavior,
      model: editing.model, effort: editing.effort, capabilities: { ...editing.capabilities },
      memoryScope: editing.memoryScope,
      caution: editing.caution, avatarUrl: editing.avatarUrl, avatarColor: editing.avatarColor,
    }
    : BLANK);
  const set = (patch: Partial<AiDraft>) => setDraft((d) => ({ ...d, ...patch }));
  // A new AI starts on a configured model (Sonnet when it is one);
  // an existing AI whose model is no longer configured is never
  // silently swapped — it stands unpicked until its person chooses.
  const model = modelList.models.find((m) => m.id === draft.model)
    ?? (editing ? null : modelList.models[0] ?? null);
  const providers = [...new Set(modelList.models.map((m) => m.providerLabel))];
  const levelOf = (id: AiCapabilityId): CapabilityLevel => draft.capabilities[id] ?? 'off';
  const unavailable = (id: AiCapabilityId): string | null => {
    if (id === 'code' && model && !model.chat.codeExecution) return t('This model does not carry code execution.');
    if (id === 'memory' && draft.memoryScope === 'conversation') return t('This AI keeps to the conversation, so it has no long-term memory.');
    if (!spaceId && (id === 'connections' || id === 'work' || id === 'apps' || id === 'schedule' || id === 'delegate')) {
      return t('Not in this place.');
    }
    return null;
  };

  const submit = async () => {
    if (!draft.name.trim() || !model || save.isPending) return;
    setError(null);
    // What cannot run is not saved as if it could.
    const capabilities = { ...draft.capabilities };
    for (const c of AI_CAPABILITIES) if (unavailable(c.id)) delete capabilities[c.id];
    try {
      onSaved(await save.mutateAsync({ editing, draft: { ...draft, model: model.id, capabilities } }));
    } catch (e) {
      setError(formatError(e));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {!editing ? t('Make an AI') : t('Edit this AI')}
          </DialogTitle>
          <DialogDescription>
            {t('Clayware provides what an AI can do. Who it is, what it cares about, and how far it may reach are yours.')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-6">
          <Section title={t('Face and name')}>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => fileRef.current?.click()}
                title={t('Upload a picture')} aria-label={t('Upload a picture')} className="shrink-0 rounded-full">
                <AiFace name={draft.name || '?'} avatarUrl={draft.avatarUrl} avatarColor={draft.avatarColor} size={52} />
              </button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) { setError(t('Image must be smaller than 5MB')); return; }
                  void uploadAiAvatar(file).then((url) => set({ avatarUrl: url })).catch((err) => setError(formatError(err)));
                }} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Input value={draft.name} maxLength={80} placeholder={t('Name')} aria-label={t('Name')}
                  onChange={(e) => set({ name: e.target.value })} />
                <div className="flex flex-wrap items-center gap-1.5">
                  {LABEL_PALETTE.map((c) => (
                    <button key={c.key} type="button" title={t(c.label)} aria-label={t(c.label)}
                      aria-pressed={draft.avatarColor === c.hex && !draft.avatarUrl}
                      onClick={() => set({ avatarColor: c.hex, avatarUrl: null })}
                      style={{ backgroundColor: c.hex }}
                      className={`size-5 rounded-full transition-transform ${draft.avatarColor === c.hex && !draft.avatarUrl ? 'ring-2 ring-[var(--accent-default)] ring-offset-2 ring-offset-card' : ''}`} />
                  ))}
                </div>
              </div>
            </div>
          </Section>

          <Section title={t('Role')}>
            <Input value={draft.role} maxLength={200} aria-label={t('Role')}
              placeholder={t('One line: what this AI is for')}
              onChange={(e) => set({ role: e.target.value })} />
            <Textarea value={draft.behavior} maxLength={8000} rows={4} aria-label={t('What it cares about')}
              placeholder={t('What it should care about, how it should judge, and how it should answer — in plain words.')}
              onChange={(e) => set({ behavior: e.target.value })} />
          </Section>

          <Section title={t('Brain')}>
            <div className="flex flex-wrap items-center gap-3">
              <Select className="w-56" value={model?.id ?? ''} aria-label={t('Model')}
                disabled={modelList.loading || !modelList.models.length}
                onChange={(e) => set({ model: e.target.value as AiModelId })}>
                {!model && <option value="">{t('Choose a model…')}</option>}
                {providers.map((provider) => (
                  <optgroup key={provider} label={provider}>
                    {modelList.models.filter((m) => m.providerLabel === provider).map((m) => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              {model?.chat.effort && (
                <Choices label={t('How hard it thinks')} value={draft.effort} options={CHAT_EFFORT_OPTIONS}
                  onChange={(effort) => set({ effort })} />
              )}
            </div>
            {modelList.loading && (
              <p className="text-[12px] text-muted-foreground">{t('Checking which models are configured…')}</p>
            )}
            {!modelList.loading && !!modelList.error && (
              <p role="alert" className="text-[12px] text-[var(--status-danger)]">{t('Could not check which models are configured.')}</p>
            )}
            {!modelList.loading && !modelList.error && !modelList.models.length && (
              <p className="text-[12px] text-muted-foreground">{t('No model is configured on this server yet.')}</p>
            )}
            {!modelList.loading && !modelList.error && editing && !model && !!modelList.models.length && (
              <p className="text-[12px] text-muted-foreground">{t('This AI model is not configured on this server. Choose a configured model to save.')}</p>
            )}
            {model && !model.chat.effort && (
              <p className="text-[12px] text-muted-foreground">{t('Thinking strength is not sent to this model.')}</p>
            )}
            {model && !model.vision && (
              <p className="text-[12px] text-muted-foreground">{t('This model cannot read images.')}</p>
            )}
          </Section>

          <Section title={t('What it may do')}>
            <div className="flex flex-col">
              {AI_CAPABILITIES.map((c) => {
                const reason = unavailable(c.id);
                const Icon = CAPABILITY_ICONS[c.id];
                return (
                  <div key={c.id} className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] py-2 last:border-0">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-muted)] text-muted-foreground">
                        <Icon size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-foreground">{t(c.label)}</div>
                        <div className="text-[12px] leading-snug text-muted-foreground">
                          {reason ?? (model ? modelLimitText(model, c.id, t) : null)
                            ?? (c.id === 'connections' && !services.length
                              ? t('Nothing is connected in this place yet.')
                              : t(c.description))}
                        </div>
                      </div>
                      {c.id === 'connections' && !reason && services.length > 0 && (
                        <span className="flex shrink-0 items-center gap-1">
                          {services.slice(0, 5).map((i) => (
                            <span key={i.id} title={i.name} className="flex">
                              <IntegrationIcon name={i.name} icon={i.icon ?? presetById(i.preset)?.icon ?? null} size={20} />
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                    {!reason && (
                      <Choices label={t(c.label)} value={levelOf(c.id)}
                        options={c.levels.map((l) => ({ id: l, label: l === 'off' ? 'Off' : l === 'read' ? 'Read' : 'Act' }))}
                        onChange={(level) => set({ capabilities: { ...draft.capabilities, [c.id]: level } })} />
                    )}
                  </div>
                );
              })}
            </div>
            <label className="flex items-center gap-2.5 text-[13px] text-foreground">
              <input type="checkbox" checked={draft.caution === 'ask_before_write'}
                onChange={(e) => set({ caution: e.target.checked ? 'ask_before_write' : 'standard' })} />
              {t('Ask me before writing anything')}
            </label>
          </Section>

          <Section title={t('Memory')}>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={t('Memory')}>
              {AI_MEMORY_SCOPES.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={draft.memoryScope === s.id}
                  onClick={() => set({ memoryScope: s.id })}
                  className={`rounded-[10px] border px-3 py-2 text-left transition-colors ${
                    draft.memoryScope === s.id
                      ? 'border-[var(--accent-default)] bg-[var(--accent-subtle)]'
                      : 'border-[var(--border-subtle)] hover:bg-[var(--surface-muted)]'
                  }`}>
                  <span className="block text-[13px] font-medium text-foreground">{t(s.label)}</span>
                  <span className="block text-[12px] text-muted-foreground">{t(s.description)}</span>
                </button>
              ))}
            </div>
            <p className="text-[12px] text-muted-foreground">
              {t('The conversation itself is always read whole. To keep an AI from reading it, start a new conversation.')}
            </p>
          </Section>
        </div>

        {error && <p role="alert" className="text-[12px] text-[var(--status-danger)]">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" disabled={!draft.name.trim() || !model || save.isPending} onClick={() => { void submit(); }}>
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Making an AI from outside the Chat screen (the rail's +): the same
 *  one sheet, with this place's real connections on it. */
export function AiMakeDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const spaceId = useActiveSpaceId();
  const { data: integrations } = useIntegrations(spaceId);
  const modelList = useAvailableAiModels();
  return <AiEditor editing={null} spaceId={spaceId} services={connectedServices(integrations)} modelList={modelList} onClose={onClose} onSaved={onSaved} />;
}
