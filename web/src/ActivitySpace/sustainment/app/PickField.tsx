'use client';

import { useState } from 'react';
import { Check, ChevronDown } from '@/ui/icons';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FIELD } from '@/shared/designTokens';

// A form's choice of one from a list: a choice's options, yes or no, or the
// records a reference may point at. A long list is searched as it is typed.

const SEARCH_FROM = 8;

export function PickField({ id, value, options, onChange, placeholder, label, invalid, describedBy, disabled, className = 'w-full' }: {
  id?: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  const pick = (next: string) => { onChange(next); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id={id} type="button" disabled={disabled} aria-label={label} aria-describedby={describedBy} data-invalid={invalid || undefined}
          className={`flex h-8 min-w-0 items-center justify-between gap-2 px-2.5 text-left outline-none focus-visible:bg-[var(--surface-strong)] data-[invalid]:bg-destructive/10 ${FIELD.base} ${className}`}>
          <span className={`truncate ${current || value ? 'text-foreground' : 'text-muted-foreground'}`}>{current?.label ?? (value || placeholder)}</span>
          <ChevronDown size={13} className="shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[200px] p-0">
        <Command>
          {options.length > SEARCH_FROM && <CommandInput placeholder={t('Search')} />}
          <CommandList className="max-h-[260px]">
            <CommandEmpty>{t('Nothing found')}</CommandEmpty>
            {options.map((o) => (
              <CommandItem key={o.value} value={`${o.label} ${o.value}`} onSelect={() => pick(o.value)} className="text-[13px]">
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                <Check size={13} className={o.value === value ? 'shrink-0' : 'invisible shrink-0'} />
              </CommandItem>
            ))}
            {value && <CommandItem value="clear" onSelect={() => pick('')} className="text-[13px] text-muted-foreground">{t('Clear')}</CommandItem>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
