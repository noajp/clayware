import type { ConnectionAsk, Integration, IntegrationDraft, SiteCredential } from '@/types/database';
import { missingConnectors } from '@/AIP/harness/installFlow';
import { INTEGRATION_STATUS_LABELS, integrationStatus, presetById, readLastTest, signInUnfinished, testOutcomeLabel, TOOLS_UNDECLARED_LABEL, toolsUndeclared,
} from './catalog';
import { openDraftForName } from './draftModel';
import { siteCredentialStatus } from './siteCredentialModel';

// What on Settings › Connectors waits on a person, for the strip at the
// top of the page. Drafts count when the drafting AI is waiting — on an
// answer (awaiting_input) or on a review (awaiting_review), the two
// states the server's heartbeat treats as waiting on a person — and the
// Space's connections and site logins count when they stopped working.
// Connection asks (P-04) count while the work that asked for a
// connection still waits on it: an ask the server recorded when a
// connection proposal was judged — from any entry, including outside
// the app — shown with the work waiting on it, and gone the moment the
// connection lands, because standing is derived from the live
// connections here, never stored on the ask. Only the person who
// started a draft can answer its AI (the drafting run is theirs), and
// reviewing is an owner's act (RLS); everyone else reads who it waits
// on instead of being asked. Pure.

export type AttentionKind = 'draft-question' | 'draft-review' | 'connection' | 'site-login' | 'connection-ask';

export interface AttentionItem {
  kind: AttentionKind;
  /** The draft's, connection's, site login's or ask's id. */
  id: string;
  name: string;
  icon: string | null;
  /** Why it is here (a t() key). */
  reason: string;
  tone: 'warning' | 'danger';
  /** connection-ask only: the work waiting on the connection, in the asker's words. */
  waitingFor?: string;
  /** connection-ask only: the entry that asked ('external' | 'panel' | 'conversation'). */
  entry?: string;
  /** connection-ask only: who asked (a user id), when known. */
  requestedBy?: string | null;
  /** connection-ask only: the connection row the ask points at, when one exists. */
  integrationId?: string | null;
  /** connection-ask only: the preset the name resolved to, when one did. */
  presetKey?: string | null;
}

export function attentionItems({ drafts, integrations, siteLogins, asks = [], isOwner, userId, now = new Date() }: {
  drafts: readonly Pick<IntegrationDraft, 'id' | 'name' | 'name_key' | 'status' | 'created_by'>[];
  integrations: readonly Pick<Integration, 'id' | 'name' | 'kind' | 'preset' | 'icon' | 'enabled' | 'last_test' | 'auth_type' | 'secret_id'>[];
  siteLogins: readonly Pick<SiteCredential, 'id' | 'origin' | 'label' | 'secret_id' | 'last_test'>[];
  asks?: readonly Pick<ConnectionAsk, 'id' | 'name' | 'preset_key' | 'integration_id' | 'waiting_for' | 'entry' | 'requested_by' | 'status' | 'expires_at'>[];
  isOwner: boolean;
  /** The signed-in person; null while the session resolves. */
  userId: string | null;
  /** The reading moment; an ask past its life reads as closed. */
  now?: Date;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const d of drafts) {
    if (d.status !== 'awaiting_input') continue;
    items.push({ kind: 'draft-question', id: d.id, name: d.name, icon: null, tone: 'warning',
      reason: userId !== null && d.created_by === userId ? 'The AI is asking you something' : 'The AI is waiting for the person who started it' });
  }
  for (const d of drafts) {
    if (d.status !== 'awaiting_review') continue;
    items.push({ kind: 'draft-review', id: d.id, name: d.name, icon: null, tone: 'warning',
      reason: isOwner ? 'Waiting for your review' : 'Waiting for an owner’s review' });
  }
  // The connections this strip itself flags as stopped working: an ask
  // pointing at one of those rows is the same wait (and the same
  // dialog), so the ask folds into the connection's own row instead
  // of standing beside it.
  const brokenIds = new Set(
    integrations.filter((i) => i.kind !== 'model' && integrationStatus(i) === 'action-needed').map((i) => i.id),
  );
  for (const a of asks) {
    if (a.status !== 'pending') continue;
    if (new Date(a.expires_at).getTime() <= now.getTime()) continue;
    // Still a need in the live connections? The fold is the same one
    // the connect card reads (installFlow's missingConnectors), so a
    // connection that landed — by any route — clears its ask here
    // with no writer having touched the ask.
    if (missingConnectors([a.name], integrations).length === 0) continue;
    // An open draft for the same name already stands in this strip
    // (its question or its review): the drafting surface has taken
    // the ask over, so it is not shown twice. If the draft dies
    // without connecting, the ask surfaces again — it never went away.
    if (openDraftForName(drafts as readonly IntegrationDraft[], a.name)) continue;
    if (a.integration_id !== null && brokenIds.has(a.integration_id)) continue;
    items.push({ kind: 'connection-ask', id: a.id, name: a.name, icon: presetById(a.preset_key)?.icon ?? null, tone: 'warning',
      reason: 'Waiting to be connected',
      waitingFor: a.waiting_for, entry: a.entry, requestedBy: a.requested_by,
      integrationId: a.integration_id, presetKey: a.preset_key });
  }
  for (const i of integrations) {
    // Model connections are managed in Settings › Team.
    if (i.kind === 'model' || integrationStatus(i) !== 'action-needed') continue;
    const last = readLastTest(i.last_test);
    items.push({ kind: 'connection', id: i.id, name: i.name, icon: i.icon ?? presetById(i.preset)?.icon ?? null, tone: 'danger',
      reason: signInUnfinished(i) ? 'Sign-in hasn’t finished' : toolsUndeclared(i) ? TOOLS_UNDECLARED_LABEL : last ? testOutcomeLabel(last.code) : INTEGRATION_STATUS_LABELS['action-needed'] });
  }
  for (const c of siteLogins) {
    if (siteCredentialStatus(c) !== 'action-needed') continue;
    const last = readLastTest(c.last_test);
    items.push({ kind: 'site-login', id: c.id, name: c.label || c.origin, icon: null, tone: 'danger',
      reason: last ? testOutcomeLabel(last.code) : INTEGRATION_STATUS_LABELS['action-needed'] });
  }
  return items;
}
