'use client';

import { useI18n } from '@/Function/i18n/I18nProvider';
import { ServiceGroup, ServiceRow } from './ServiceRow';
import { readLastTest, testOutcomeLabel } from './catalog';
import type { SiteCredentialRow } from './siteCredentialData';
import { SITE_CREDENTIAL_STATUS_LABELS, siteCredentialStatus } from './siteCredentialModel';

// Settings › Connectors: the Space's site logins, beside its connections
// (secure-login PR1). A site login is the credential for a website that
// has no connection — the agent signs in with the saved username/password
// pair on that origin only. They are things the Space already has, so they
// sit on the first screen once one exists; adding one is under "Other ways
// to connect", and the page owns the dialog both open. Members see which
// sites have one; saving, replacing and deleting are the owner's acts, and
// the password itself is never shown (no read path exists for it).

export function SiteCredentialsSection({ credentials, loading, error, isOwner, ownerKnown, onOpen }: {
  credentials: SiteCredentialRow[];
  loading: boolean;
  error: Error | null;
  isOwner: boolean;
  ownerKnown: boolean;
  onOpen: (credential: SiteCredentialRow) => void;
}) {
  const { t } = useI18n();
  // Nothing saved: nothing to show here.
  if (!error && !loading && credentials.length === 0) return null;
  if (!error && loading) return null;

  if (error) return <p role="alert" className="text-[12px] text-[var(--status-danger)]">{t("Couldn't load site logins: {error}", { error: error.message })}</p>;
  return (
    <ServiceGroup title={t('Site logins')}
      note={ownerKnown && !isOwner
        ? t('Only Space owners can save or change site logins. You can see which sites have one.')
        : t('Sign-ins for websites that have no connection. The saved username and password are used only on that site, and the password is never shown back.')}>
      {credentials.map((c) => <SiteCredentialRowView key={c.id} credential={c} onOpen={() => onOpen(c)} />)}
    </ServiceGroup>
  );
}

function SiteCredentialRowView({ credential, onOpen }: { credential: SiteCredentialRow; onOpen: () => void }) {
  const { t, locale } = useI18n();
  const status = siteCredentialStatus(credential);
  const last = readLastTest(credential.last_test);
  const meta = [
    credential.label,
    credential.username,
    last && !last.ok ? t(testOutcomeLabel(last.code)) : null,
    credential.last_used_at
      ? t('Last used {when}', { when: new Date(credential.last_used_at).toLocaleDateString(locale) })
      : null,
  ].filter(Boolean).join(' · ');
  return (
    <ServiceRow name={siteName(credential.origin)} icon={null} detail={meta || null}
      status={status === 'saved' ? null : { label: t(SITE_CREDENTIAL_STATUS_LABELS[status]), tone: status === 'action-needed' ? 'danger' : 'muted' }}
      action={t('View')} onOpen={onOpen} />
  );
}

/** The site's host; its whole origin when that is not a URL. */
function siteName(origin: string): string {
  try { return new URL(origin).host; } catch { return origin; }
}
