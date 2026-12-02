'use client';

import { useVisibleDomains } from '@/hooks/useVisibleDomains';
import { CREATE_DOMAIN_EVENT, setActiveDomainId } from '@/Function/space/domainsStore';
import { openDomainSettings, openInApp } from '@/Function/shared/appNavigation';
import { DomainMark } from '@/Function/shared/DomainMark';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { Button } from '@/ui/button';
import { Plus, Settings } from '@/ui/icons';
import { SettingsIsland } from './SettingsControls';

/** Settings > Domains: the Domains the viewer may open — each opens its page,
 *  and its gear its settings — and making a new one. */
export function DomainListSettings() {
  const { t } = useI18n();
  const { domains, loading } = useVisibleDomains();
  return (
    <section className="mb-8" aria-label={t('Domains')}>
      <div className="mb-2 flex items-center gap-2">
        <p className="min-w-0 text-[12px] text-muted-foreground">{t('The places Objects are kept. Who sees an Object, and its types and settings, come from its Domain.')}</p>
        <Button variant="secondary" size="sm" className="ml-auto shrink-0" onClick={() => window.dispatchEvent(new CustomEvent(CREATE_DOMAIN_EVENT))}>
          <Plus size={14} />{t('Create Domain')}
        </Button>
      </div>
      <SettingsIsland>
        {domains.map((d) => (
          <div key={d.id} className="flex min-h-11 items-center gap-2 border-b border-[var(--border-subtle)] px-4 last:border-b-0">
            <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left text-[13px] font-medium text-foreground hover:underline focus-visible:underline"
              onClick={() => { setActiveDomainId(d.id); openInApp('domain-overview', { objectId: null, landOnTab: 'overview' }); }}>
              <DomainMark domain={d} size={16} /><span className="truncate">{d.name}</span>
            </button>
            <Button variant="ghost" size="icon-xs" aria-label={t('{name} settings', { name: d.name })} title={t('{name} settings', { name: d.name })}
              onClick={() => openDomainSettings(d.id)}>
              <Settings size={14} />
            </Button>
          </div>
        ))}
        {!loading && domains.length === 0 && <p className="px-4 py-3 text-[13px] text-muted-foreground">{t('No Domains yet')}</p>}
      </SettingsIsland>
    </section>
  );
}
