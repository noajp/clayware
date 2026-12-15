'use client';

import { useState } from 'react';
import { ArtifactsPill } from '@/ActivitySpace/work/shared/createPills';
import { NavPortfolioModeIcon } from '@/Frame/sidebar/NavIcons';
import { QuickCreatePopup, type QuickCreateInput } from '@/Function/shared/QuickCreatePopup';
import { useI18n } from '@/Function/i18n/I18nProvider';

/** A new Vision: the same create card Objects and Portfolios use — its name,
 *  what it aims for, and the Artifacts placed on it. */
export function QuickAddVisionPopup({ open, onClose, onSubmit }: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: QuickCreateInput & { artifactKeys: string[] }) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [artifactKeys, setArtifactKeys] = useState<Set<string>>(new Set());
  // Every opening starts blank.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) { setWasOpen(open); setArtifactKeys(new Set()); }
  return (
    <QuickCreatePopup
      open={open}
      icon={<NavPortfolioModeIcon size={12} />}
      contextLabel={t('New Vision')}
      ariaLabel={t('Quick add Vision')}
      namePlaceholder={t('Vision name…')}
      descriptionPlaceholder={t('What this Vision aims for…')}
      onClose={onClose}
      onSubmit={(input) => onSubmit({ ...input, artifactKeys: [...artifactKeys] })}
    >
      <ArtifactsPill selected={artifactKeys} onChange={setArtifactKeys} />
    </QuickCreatePopup>
  );
}
