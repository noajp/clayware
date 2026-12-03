'use client';

import { formatError } from '@/Function/shared/formatError';
import { useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { Integration, Json } from '@/types/database';
import {
  criticalClassOfManifestCommand, effectiveOutcome, policyLineFor, CRITICAL_CLASS_LABELS, type EffectiveOutcome,
} from './catalog';
import { useSpaceApprovalMode } from './approvalModeData';
import type { ApprovalMode } from './approvalModeModel';
import { useIntegrationActions } from './data';
import { useSpaceAutonomy, setAutonomyPin } from './autonomyData';
import { autonomyLineFor, laneOfManifestCommand, pinChoicesFor, AUTONOMY_INCIDENT_WORDS, type AutonomyLine } from './autonomyModel';
import type { AutonomyGrant, CommandTrackRecord } from '@/types/database';
import { Select } from '@/ui/select';
import { ChevronDown } from '@/ui/icons';
import { SETTINGS_ISLAND } from '@/shared/designTokens';
import { cn } from '@/lib/utils';
import { commandLabel } from './commandLabel';

// What agents may do with a connection, command by command, in two groups:
// what it reads and what it changes. The commands come from its manifest (an
// MCP server's own tool list, or what the connection was made with); a person
// only chooses, per command, whether agents may use it freely, must ask
// first, or may not use it at all. The rest of a command — its own name, what
// it does, its conditions and standing — opens under its row.
// A command can also carry conditions on its arguments ("repo is Clayware →
// allowed", "to is *@example.com → allowed, otherwise not allowed"): the
// first that matches decides, under any delegation. Approving with "Don’t ask
// again" adds one. The engine enforces exactly this (run-agent,
// _shared/connectorManifest.ts).

type Permission = 'allow' | 'ask' | 'deny';
interface Rule { when: Record<string, string>; permission: Permission }
/** How a call reads on an approval card, as the manifest declares it.
 *  Read for forward compatibility (a presentation editor is a later
 *  surface); nothing here renders it yet — the engine resolves it into
 *  the approval display when a call is held. */
interface CommandPresent { title?: string; fields?: { arg: string; label: string }[]; preview?: string }
interface Command {
  name: string; action: string; effect: 'read' | 'write'; permission: Permission | null; description: string; rules: Rule[];
  mcp: string | null; http: { method: string; path: string } | null; present: CommandPresent | null;
  /** The declared reversibility (B2), when the manifest carries one:
   *  graduated autonomy's lane derives from it (autonomyModel.ts). */
  reversibility: 'contained' | 'wide' | 'none' | null;
}

const LABEL: Record<Permission, string> = { allow: 'Allowed', ask: 'Asks first', deny: 'Not allowed' };

/**
 * The plain-words chip a row gains when what will happen differs from
 * what its stored setting says alone — the lift or the collapse a
 * person otherwise could not see on the row itself. Null when the
 * select already tells the truth, when a critical chip already says
 * it, or when conditions decide per call (the conditions are listed
 * on the row; they are the statement).
 */
function outcomeChipText(outcome: EffectiveOutcome): string | null {
  if (outcome.kind === 'runs' && outcome.how === 'delegation') return 'Runs without asking — full delegation';
  if (outcome.kind === 'runs' && outcome.how === 'mode-free') return 'Runs without asking — recorded as a policy approval (Free action)';
  if (outcome.kind === 'asks' && outcome.why === 'mode') return 'Asks first — this Space asks every time';
  return null;
}

function readCommands(manifest: Json | null): { commands: Command[]; defaults: Record<string, Permission> } {
  const m = manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest as Record<string, unknown> : {};
  const d = m.defaults && typeof m.defaults === 'object' ? m.defaults as Record<string, unknown> : {};
  const perm = (v: unknown): Permission | null => (v === 'allow' || v === 'ask' || v === 'deny' ? v : null);
  const defaults = { read: perm(d.read) ?? 'allow', write: perm(d.write) ?? 'ask' };
  const commands = (Array.isArray(m.commands) ? m.commands : []).flatMap((c): Command[] => {
    const x = c && typeof c === 'object' ? c as Record<string, unknown> : null;
    if (!x || typeof x.name !== 'string') return [];
    const rules = (Array.isArray(x.rules) ? x.rules : []).flatMap((r): Rule[] => {
      const y = r && typeof r === 'object' ? r as Record<string, unknown> : null;
      const when = y?.when && typeof y.when === 'object' && !Array.isArray(y.when) ? y.when as Record<string, unknown> : null;
      const p = perm(y?.permission);
      if (!when || !p || !Object.values(when).every((v) => typeof v === 'string') || !Object.keys(when).length) return [];
      return [{ when: when as Record<string, string>, permission: p }];
    });
    const h = x.http && typeof x.http === 'object' && !Array.isArray(x.http) ? x.http as Record<string, unknown> : null;
    const pv = x.present && typeof x.present === 'object' && !Array.isArray(x.present) ? x.present as Record<string, unknown> : null;
    const present: CommandPresent | null = pv ? {
      ...(typeof pv.title === 'string' ? { title: pv.title } : {}),
      ...(Array.isArray(pv.fields) ? {
        fields: pv.fields.flatMap((f): { arg: string; label: string }[] => {
          const y = f && typeof f === 'object' ? f as Record<string, unknown> : null;
          return y && typeof y.arg === 'string' && typeof y.label === 'string' ? [{ arg: y.arg, label: y.label }] : [];
        }),
      } : {}),
      ...(typeof pv.preview === 'string' ? { preview: pv.preview } : {}),
    } : null;
    return [{
      name: x.name, action: typeof x.action === 'string' && x.action ? x.action : x.name,
      effect: x.effect === 'read' ? 'read' : 'write', permission: perm(x.permission),
      description: typeof x.description === 'string' ? x.description : '', rules,
      mcp: typeof x.mcp === 'string' && x.mcp ? x.mcp : null,
      http: h && typeof h.method === 'string' && typeof h.path === 'string' ? { method: h.method, path: h.path } : null,
      present,
      reversibility: x.reversibility === 'contained' || x.reversibility === 'wide' || x.reversibility === 'none' ? x.reversibility : null,
    }];
  });
  return { commands, defaults };
}

/** Whether a connection's manifest lists anything agents can do. */
export function hasCommands(manifest: Json | null): boolean {
  return readCommands(manifest).commands.length > 0;
}

/** Rows of a group shown before "Show all". */
const GROUP_ROWS = 8;

export function CommandPermissions({ integration, spaceId, readOnly }: { integration: Integration; spaceId: string; readOnly: boolean }) {
  const { t } = useI18n();
  const actions = useIntegrationActions(spaceId);
  // The Space's approval mode composes over every command's setting;
  // until it loads, the mirror reads "auto" — the mode that changes
  // nothing — so a chip is never shown on a guess.
  const spaceMode = useSpaceApprovalMode(spaceId);
  const mode: ApprovalMode = spaceMode.mode ?? 'auto';
  // Graduated autonomy (B7): each command's standing, read from the
  // grants and records the evaluator keeps. The rows below show the
  // standing as a line with its one explaining number; an owner pins
  // a level through the RPC, which logs the change itself.
  const autonomy = useSpaceAutonomy(spaceId);
  const [pinBusy, setPinBusy] = useState<string | null>(null);
  const pin = (name: string, level: 'ask' | 'auto' | null) => {
    setError(null);
    setPinBusy(name);
    setAutonomyPin(spaceId, integration.id, name, level)
      .then(() => autonomy.refetch())
      .catch((e) => setError(formatError(e)))
      .finally(() => setPinBusy(null));
  };
  const [error, setError] = useState<string | null>(null);
  const { commands, defaults } = readCommands(integration.manifest);
  if (commands.length === 0) {
    return <p className="text-[12px] text-muted-foreground">{t('Run the connection test to list what agents can do here.')}</p>;
  }

  const write = (name: string, patch: (c: Record<string, unknown>) => Record<string, unknown>) => {
    setError(null);
    const m = integration.manifest as Record<string, unknown>;
    const next = {
      ...m,
      commands: (m.commands as Record<string, unknown>[]).map((c) => (c.name === name ? patch(c) : c)),
    } as Json;
    actions.update.mutate({ id: integration.id, patch: { manifest: next } }, { onError: (e) => setError(formatError(e)) });
  };
  const set = (name: string, permission: Permission) => write(name, (c) => ({ ...c, permission }));
  const setRules = (name: string, rules: Rule[]) => write(name, (c) => ({ ...c, rules }));

  const anyCritical = commands.some((c) => criticalClassOfManifestCommand(c) !== null);
  // Commands with conditions first: they are what a person set by hand.
  const group = (effect: Command['effect']) => commands.filter((c) => c.effect === effect)
    .sort((a, b) => Number(b.rules.length > 0) - Number(a.rules.length > 0) || a.name.localeCompare(b.name));
  const row = (c: Command) => {
    const effective = c.permission ?? defaults[c.effect];
    const critical = criticalClassOfManifestCommand(c);
    // A critical row already carries its "Always asks" chip; the
    // outcome chip stays off it (under Free action the section's
    // policy line, not a second chip, says what the mode does).
    const chip = critical ? null : outcomeChipText(effectiveOutcome(
      { permission: effective, effect: c.effect, hasRules: c.rules.length > 0, critical },
      { delegation: integration.delegation, mode },
    ));
    return (
      <CommandRow key={c.name} command={c} label={commandLabel(c.name, integration)}
        chip={critical ? t('Always asks · {class}', { class: t(CRITICAL_CLASS_LABELS[critical]) }) : chip ? t(chip) : null}
        control={(
          <Select size="sm" value={effective} disabled={readOnly || actions.update.isPending} onChange={(e) => set(c.name, e.target.value as Permission)}
            aria-label={t('Permission for {name}', { name: commandLabel(c.name, integration) })}
            style={effective === 'deny' ? { color: 'var(--status-danger-text)' } : undefined}>
            {(['allow', 'ask', 'deny'] as const).map((p) => <option key={p} value={p}>{t(LABEL[p])}</option>)}
          </Select>
        )}>
        <CommandRules rules={c.rules} disabled={readOnly || actions.update.isPending} onChange={(rules) => setRules(c.name, rules)} />
        {c.effect === 'write' && (
          <CommandAutonomy
            grant={autonomy.grants.get(`${integration.id}:${c.name}`) ?? null}
            record={autonomy.records.get(`${integration.id}:${c.name}`) ?? null}
            lane={laneOfManifestCommand(c)}
            critical={critical !== null}
            readOnly={readOnly}
            busy={pinBusy === c.name}
            onPin={(level) => pin(c.name, level)}
          />
        )}
      </CommandRow>
    );
  };
  return (
    <div className="w-full min-w-0 space-y-6">
      <CommandGroup title={t('Read permissions')} rows={group('read').map(row)} />
      <CommandGroup title={t('Write and delete permissions')} rows={group('write').map(row)}
        note={<>
          {/* One policy line, computed from the delegation and the Space's
              mode by the same mirror the rows use — never a stack of
              warnings that can tell a different story than the rows. */}
          {t(policyLineFor(integration.delegation, mode))}
          {anyCritical && <> {t('Critical operations (send / money / delete / contract) always ask. Full delegation, “Allowed”, and conditions do not lift them, and they cannot be remembered.')}</>}
        </>} />
      {error && <p role="alert" className="text-[12px] text-[var(--status-danger)]">{error}</p>}
    </div>
  );
}

function CommandGroup({ title, rows, note }: { title: string; rows: React.ReactNode[]; note?: React.ReactNode }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  if (rows.length === 0) return null;
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 px-1 text-[12px] font-medium text-muted-foreground">{title}</h3>
      {note && <p className="-mt-0.5 mb-2 px-1 text-[12px] leading-4 text-muted-foreground">{note}</p>}
      <ul className={`${SETTINGS_ISLAND} min-w-0 divide-y divide-[var(--border-subtle)] px-5`}>
        {showAll ? rows : rows.slice(0, GROUP_ROWS)}
      </ul>
      {rows.length > GROUP_ROWS && (
        <button type="button" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)} className="mt-1.5 px-1 text-[12px] text-muted-foreground hover:text-foreground">
          {showAll ? t('Show fewer') : t('Show all {count}', { count: rows.length })}
        </button>
      )}
    </section>
  );
}

/** One command: what it does in words and the person's choice; the rest
 *  opens under it. */
function CommandRow({ command: c, label, chip, control, children }: {
  command: Command; label: string; chip: string | null; control: React.ReactNode; children: React.ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <li className="min-w-0 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="-ml-1.5 flex min-h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-[var(--surface-strong)]">
          <span className="min-w-0 truncate">{label}</span>
          <ChevronDown size={12} aria-hidden="true" className={cn('shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          {c.rules.length > 0 && <span className="shrink-0 text-[11px] text-muted-foreground">{t('{n} conditions', { n: c.rules.length })}</span>}
        </button>
        {control}
      </div>
      {chip && <p className="mt-0.5 text-[11px] leading-4 text-[var(--status-warning)]">{chip}</p>}
      {open && (
        <div className="space-y-1 pb-1 pt-1 text-[12px] text-muted-foreground">
          {c.description && <p className="leading-4">{c.description}</p>}
          <p className="font-mono text-[11px]">{c.name}</p>
          <div className="-ml-3">{children}</div>
        </div>
      )}
    </li>
  );
}

/** A command's conditions on its arguments: read, remove, or add one. */
function CommandRules({ rules, disabled, onChange }: { rules: Rule[]; disabled: boolean; onChange: (rules: Rule[]) => void }) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [field, setField] = useState('');
  const [pattern, setPattern] = useState('');
  const [permission, setPermission] = useState<Permission>('allow');
  const fieldOk = /^[A-Za-z0-9_.-]{1,64}$/.test(field.trim());
  const add = () => {
    if (!fieldOk || !pattern.trim()) return;
    onChange([...rules, { when: { [field.trim()]: pattern.trim() }, permission }]);
    setField(''); setPattern(''); setPermission('allow'); setAdding(false);
  };
  return (
    <div className="mt-1 space-y-0.5 pl-3">
      {rules.map((r, i) => (
        <div key={i} className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {t('When')} <span className="font-mono text-foreground">{Object.entries(r.when).map(([k, v]) => `${k} = ${v}`).join(', ')}</span>
            {' → '}<span className={r.permission === 'deny' ? 'text-[var(--status-danger)]' : 'text-foreground'}>{t(LABEL[r.permission])}</span>
          </span>
          {!disabled && (
            <button type="button" onClick={() => onChange(rules.filter((_, j) => j !== i))} aria-label={t('Remove condition')}
              className="rounded px-1 text-muted-foreground hover:bg-muted/40 hover:text-foreground">×</button>
          )}
        </div>
      ))}
      {!disabled && (adding ? (
        <form className="flex min-w-0 flex-wrap items-center gap-1 text-[11px]" onSubmit={(e) => { e.preventDefault(); add(); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }}>
          <input autoFocus value={field} onChange={(e) => setField(e.target.value)} placeholder={t('argument (e.g. repo)')} aria-label={t('Argument')}
            className="w-28 rounded border border-border/60 bg-transparent px-1 py-0.5" />
          <span>=</span>
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder={t('value (* matches anything)')} aria-label={t('Value')}
            className="w-40 rounded border border-border/60 bg-transparent px-1 py-0.5" />
          <span>→</span>
          <Select size="sm" value={permission} onChange={(e) => setPermission(e.target.value as Permission)} aria-label={t('Permission')}>
            {(['allow', 'ask', 'deny'] as const).map((p) => <option key={p} value={p}>{t(LABEL[p])}</option>)}
          </Select>
          <button type="submit" disabled={!fieldOk || !pattern.trim()} className="rounded px-1.5 py-0.5 text-foreground hover:bg-muted/40 disabled:opacity-50">{t('Add')}</button>
          <button type="button" onClick={() => setAdding(false)} className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted/40">{t('Cancel')}</button>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="text-[11px] text-muted-foreground hover:text-foreground">+ {t('Condition')}</button>
      ))}
    </div>
  );
}

/**
 * A command's graduated-autonomy standing (B7): the level line — what
 * it is and the one number or event that explains it — and, for an
 * owner, the pin controls. A pin is the owner's own standing word:
 * pinned ask outranks every rule, pinned auto is their standing
 * approval; the evaluator never moves a pinned grant. Nothing renders
 * when there is neither a standing to report nor a control to offer.
 */
function CommandAutonomy({ grant, record, lane, critical, readOnly, busy, onPin }: {
  grant: AutonomyGrant | null;
  record: CommandTrackRecord | null;
  lane: 1 | 2 | 3 | null;
  critical: boolean;
  readOnly: boolean;
  busy: boolean;
  onPin: (level: 'ask' | 'auto' | null) => void;
}) {
  const { t } = useI18n();
  const line: AutonomyLine | null = autonomyLineFor(grant, record);
  const choices = pinChoicesFor(grant, lane, critical);
  if (!line && (readOnly || choices.length === 0)) return null;
  const text = line === null ? null
    : line.kind === 'pinned-auto' ? t('Pinned by the owner: runs without asking')
    : line.kind === 'pinned-ask' ? t('Pinned by the owner: asks first')
    : line.kind === 'earned' ? t('Runs without asking — earned by {n} clean completions', { n: line.clean })
    : line.kind === 'stopped' ? t('Asks first — stopped by {cause}', { cause: t(AUTONOMY_INCIDENT_WORDS[line.cause]) })
    : t('Asks first — {n} clean completions so far', { n: line.clean });
  return (
    <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-2 pl-3 text-[11px] text-muted-foreground">
      {text && <span>{text}</span>}
      {!readOnly && choices.map((choice) => (
        <button key={choice} type="button" disabled={busy}
          onClick={() => onPin(choice === 'unpin' ? null : choice)}
          className="rounded px-1 text-muted-foreground hover:bg-muted/40 hover:text-foreground disabled:opacity-50">
          {choice === 'unpin' ? t('Unpin') : choice === 'ask' ? t('Pin: asks first') : t('Pin: runs without asking')}
        </button>
      ))}
    </div>
  );
}
