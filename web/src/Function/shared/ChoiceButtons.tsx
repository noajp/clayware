'use client';

import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';

export interface ChoiceOption {
  label: string;
  recommended?: boolean;
}

/**
 * Shared option button row (UND-14 / CUX-05): used by both `QuestionTicketCard`
 * (async question tickets) and `ChatChoices` (lightweight ```choices fenced
 * blocks in chat replies). Uses only semantic design tokens.
 */
export function ChoiceButtons({
  options,
  onSelect,
  disabled = false,
  selectedLabel = null,
  size = 'sm',
}: {
  options: readonly ChoiceOption[];
  onSelect: (label: string) => void;
  disabled?: boolean;
  selectedLabel?: string | null;
  size?: 'sm' | 'md';
}) {
  const { t } = useI18n();
  if (!options.length) return null;
  return (
    <div className="flex flex-wrap items-start gap-2">
      {options.map((o) => {
        const primary = selectedLabel === o.label || !!o.recommended;
        return (
          <Button
            key={o.label}
            type="button"
            variant={primary ? 'primary' : 'secondary'}
            size={size}
            disabled={disabled}
            aria-pressed={selectedLabel === o.label}
            onClick={() => onSelect(o.label)}
            className="gap-2"
          >
            <span>{o.label}</span>
            {o.recommended && (
              <span className="rounded-[4px] bg-primary-foreground/20 px-1.5 py-0.5 text-[10.5px] font-medium text-primary-foreground">
                {t('Recommended')}
              </span>
            )}
          </Button>
        );
      })}
    </div>
  );
}
