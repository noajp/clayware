'use client';

import { useState } from 'react';
import { DomainMark } from '@/Function/shared/DomainMark';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { FONT } from '@/shared/designTokens';
import { DomainAgentSettings } from '@/ActivitySpace/execution/domain/DomainAgentSettings';
import { SettingsModal } from '@/Function/settings/SettingsModal';
import { SegmentedControl, SettingField } from '@/Function/settings/SettingsControls';
import { TeamSettings } from '@/Function/settings/TeamSettings';
import { ConfirmDialog } from '@/Function/shared/ConfirmDialog';
import { Bot, Settings, Users } from '@/ui/icons';
import { updateDomain, deleteDomain, leaveDomain, type Domain, type DomainPrivacy } from '@/hooks/useSupabase';
import { domainHasObjectsMessage, useDomainRole, type DomainRole } from '@/hooks/domainData';
import { countDomainObjects } from '@/hooks/useObjectArchive';
import { useI18n } from '@/Function/i18n/I18nProvider';

/** A Domain's settings: its name and who may see it, its members, and its
 *  AI. Opened from the Domain's own page. */
export function DomainSettingsModal({
  domain,
  onClose,
  onUpdated,
  onDeleted,
}: {
  domain: Domain;
  onClose: () => void;
  onUpdated: (domain: Domain) => void;
  /** The Domain is gone for this viewer — deleted, or they left it. */
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'general' | 'members' | 'agent'>('general');
  // The viewer's own seat, read once for every tab. It answers the same
  // question RLS answers on write: owner/admin may change the Domain, only
  // an owner may delete it, and anyone else is a guest who can only leave.
  const role = useDomainRole(domain.id).data ?? null;
  const canEdit = role === 'owner' || role === 'admin';

  return (
    <SettingsModal
      mark={<DomainMark domain={domain} size={24} />}
      title={domain.name}
      subtitle={t('Domain settings')}
      onClose={onClose}
      sections={[
        { id: 'general', icon: <Settings size={15} />, title: t('General'), description: t(canEdit ? 'Name and privacy' : 'Name and membership') },
        { id: 'members', icon: <Users size={15} />, title: t('Members'), description: t('Manage team members') },
        { id: 'agent', icon: <Bot size={15} />, title: t('AI agent'), description: t('Execution settings') },
      ]}
      active={tab}
      onSelect={(id) => setTab(id as 'general' | 'members' | 'agent')}
    >
      {tab === 'general' ? (
        <DomainGeneralSettings domain={domain} role={role} onUpdated={onUpdated} onDeleted={onDeleted} />
      ) : tab === 'agent' ? (
        <DomainAgentSettings key={domain.id} domain={domain} canEdit={canEdit} />
      ) : (
        <TeamSettings domainId={domain.id} />
      )}
    </SettingsModal>
  );
}

function DomainGeneralSettings({
  domain,
  role,
  onUpdated,
  onDeleted,
}: {
  domain: Domain;
  role: DomainRole | null;
  onUpdated: (domain: Domain) => void;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const isOwner = role === 'owner';
  const canEdit = isOwner || role === 'admin';
  const [name, setName] = useState(domain.name);
  const [identifier, setIdentifier] = useState(domain.identifier ?? '');
  const [privacy, setPrivacy] = useState<DomainPrivacy>(domain.privacy ?? 'workspace');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keyed on domain.id, not the domain object itself: onUpdated hands a new
  // `domain` object back down as this same prop after every save, and
  // resyncing on object identity would discard edits still in the fields.
  const [seededFor, setSeededFor] = useState(domain.id);
  if (seededFor !== domain.id) {
    setSeededFor(domain.id);
    setName(domain.name);
    setIdentifier(domain.identifier ?? '');
    setPrivacy(domain.privacy ?? 'workspace');
  }

  const canSave =
    name.trim() !== domain.name ||
    identifier.trim() !== (domain.identifier ?? '') ||
    privacy !== (domain.privacy ?? 'workspace');

  // Delete is offered to owners only, Leave to everyone else with a seat —
  // the same gates RLS applies, so nobody sees a button the database would
  // refuse.
  const [confirming, setConfirming] = useState<'delete' | 'leave' | null>(null);
  const [busy, setBusy] = useState(false);

  // A Domain that still has Objects (archived ones included) cannot be
  // deleted; say how many before asking to confirm. The database refuses it
  // too (domains_delete_guard), with the same message from deleteDomain.
  const askDelete = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const remaining = await countDomainObjects(domain.id);
      if (remaining > 0) setError(domainHasObjectsMessage(remaining));
      else setConfirming('delete');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('The Domain could not be deleted. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const runConfirmed = async () => {
    if (busy || !confirming) return;
    setBusy(true);
    setError(null);
    try {
      if (confirming === 'delete') await deleteDomain(domain.id);
      else await leaveDomain(domain.id);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : t(confirming === 'delete' ? 'The Domain could not be deleted. Try again.' : 'Could not leave the Domain. Try again.'));
      setBusy(false);
      setConfirming(null);
    }
  };

  const handleSave = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateDomain(domain.id, {
        name: name.trim() || domain.name,
        identifier: identifier.trim() || null,
        privacy,
      });
      onUpdated(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not update the Domain. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-xl">
      <div className="mb-5">
        <h3 className={`${FONT.lg} text-foreground`}>{t('General')}</h3>
        <p className="mt-1 text-[12px] text-muted-foreground">
          {t(canEdit
            ? 'Configure this Domain’s name, identifier, and access mode.'
            : 'You were invited to this Domain. Only its owner or admin can change these settings.')}
        </p>
      </div>

      <fieldset disabled={!canEdit} className="space-y-5">
        <SettingField flush label={t('Name')} htmlFor="domain-settings-name">
          <Input id="domain-settings-name" value={name} onChange={(e) => setName(e.target.value)} />
        </SettingField>

        <SettingField flush label={t('Identifier')} htmlFor="domain-settings-identifier">
          <Input id="domain-settings-identifier" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={t('e.g. MKT')} />
        </SettingField>

        <SettingField flush label={t('Privacy')}>
          <SegmentedControl
            label={t('Privacy')}
            value={privacy === 'workspace' ? 'Workspace' : 'Private'}
            options={['Workspace', 'Private']}
            onChange={(label) => setPrivacy(label === 'Workspace' ? 'workspace' : 'private')}
          />
        </SettingField>

        {error && (
          <p role="alert" className="text-[12px] text-[var(--status-danger)]">{error}</p>
        )}

        {canEdit && (
          <div className="flex justify-end">
            <Button variant="primary" onClick={handleSave} disabled={!canSave || saving}>
              {t(saving ? 'Saving…' : 'Save changes')}
            </Button>
          </div>
        )}
      </fieldset>

      {/* Outside the fieldset: a guest's one available action must stay enabled. */}
      {isOwner ? (
        <div className="mt-8 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-foreground">{t('Delete Domain')}</div>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {t('Permanently delete this Domain for every member. Move or delete its Objects first.')}
            </p>
          </div>
          <Button variant="danger" className="shrink-0" onClick={() => { void askDelete(); }} disabled={busy}>
            {t('Delete')}
          </Button>
        </div>
      ) : role ? (
        <div className="mt-8 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-foreground">{t('Leave Domain')}</div>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {t('Remove yourself. The Domain and your past work stay as they are.')}
            </p>
          </div>
          <Button variant="danger" className="shrink-0" onClick={() => setConfirming('leave')} disabled={busy}>
            {t('Leave Domain')}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming === 'delete'}
        title={t('Delete “{name}”?', { name: domain.name })}
        description={t('Its members, Phases, and templates are deleted. Tables stay but are no longer in any Domain. This can’t be undone.')}
        busy={busy}
        onConfirm={() => { void runConfirmed(); }}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === 'leave'}
        title={t('Leave “{name}”?', { name: domain.name })}
        description={t('You lose access to this Domain until someone invites you again.')}
        confirmLabel={t('Leave Domain')}
        busy={busy}
        onConfirm={() => { void runConfirmed(); }}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}
