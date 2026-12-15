'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { PortfolioMeasures } from '@/ActivitySpace/work/portfolio/PortfolioMeasures';
import { PortfolioIntentProvider, usePortfolioIntentContext } from '@/ActivitySpace/work/portfolio/PortfolioIntent';

/** Reuse the same saved conditions from any strategic lens, even without a Measures widget. */
export function PortfolioMeasureEditor({ portfolioId, portfolioName, children }: {
  portfolioId: string;
  portfolioName: string;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(false);
  const portfolio = usePortfolioIntentContext();
  return (
    <div className="py-1">
      <Button variant="ghost" size="xs" aria-expanded={editing}
        onClick={() => { setOpened(true); setEditing((value) => !value); }}>
        {editing ? t('Close editor') : t('Edit key results')}
      </Button>
      {!editing && children}
      {opened && <div hidden={!editing}>{portfolio?.portfolioId === portfolioId
        ? <PortfolioMeasures portfolio={portfolio} inlineHeader />
        : <PortfolioIntentProvider portfolioId={portfolioId} portfolioName={portfolioName}>
            <NestedEditor />
          </PortfolioIntentProvider>}</div>}
    </div>
  );
}

function NestedEditor() {
  const portfolio = usePortfolioIntentContext();
  return portfolio ? <PortfolioMeasures portfolio={portfolio} inlineHeader /> : null;
}
