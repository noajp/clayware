'use client';

import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { QuickCreatePick } from '@/Function/shared/QuickCreatePick';
import { useActiveSpaceId } from '@/Function/space/activeSpaceStore';
import { canEditPortfolio } from '@/Function/portfolio/portfolioAccess';
import { usePortfolioAccess } from '@/ActivitySpace/work/portfolio/usePortfolioAccess';
import { artifactKey, useArtifactChoices } from '@/hooks/artifactLinkData';
import { usePortfoliosInSpace } from '@/hooks/portfolioData';
import { useCurrentUserId } from '@/providers/authContext';
import { FileText } from '@/ui/icons';
import { ArtifactIcon } from './ArtifactIcon';

// The pills the create cards of a Vision, a Portfolio and an Object share.

/** The Space's Artifacts to place on what is being made; picked as `artifactKey`s. */
export function ArtifactsPill({ selected, onChange }: { selected: ReadonlySet<string>; onChange: (next: Set<string>) => void }) {
  const { t } = useI18n();
  const { data: choices = [] } = useArtifactChoices(useActiveSpaceId(), true);
  return (
    <QuickCreatePick icon={<FileText size={12} />} label={t('Artifacts')} countLabel={(n) => t('{n} Artifacts', { n })}
      searchLabel={t('Search Artifacts…')} emptyLabel={t('No Artifacts match.')}
      choices={choices.map((c) => ({ id: artifactKey(c), name: c.name, icon: <ArtifactIcon kind={c.kind} name={c.name} mime={c.mime} /> }))}
      selected={selected} onChange={onChange} />
  );
}

/** The Space's Portfolios this person may change. */
export function PortfoliosPill({ selected, except, onChange }: {
  selected: ReadonlySet<string>;
  /** Left out of the list. */
  except?: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const { t } = useI18n();
  const spaceId = useActiveSpaceId();
  const userId = useCurrentUserId();
  const access = usePortfolioAccess(spaceId);
  const { data: portfolios } = usePortfoliosInSpace();
  const choices = portfolios.filter((p) => !except?.has(p.id)
    && (p.activity_space_id === spaceId ? access.canEdit(p) : canEditPortfolio(userId, p.created_by)));
  return (
    <QuickCreatePick icon={<NavPortfolioIcon size={12} />} label={t('Portfolios')} countLabel={(n) => t('{n} Portfolios', { n })}
      searchLabel={t('Search Portfolios…')} emptyLabel={t('No Portfolios match.')}
      choices={choices.map((p) => ({ id: p.id, name: p.name, icon: <ItemIcon icon={p.icon} size={14} fallback={<NavPortfolioIcon size={14} />} /> }))}
      selected={selected} onChange={onChange} />
  );
}
