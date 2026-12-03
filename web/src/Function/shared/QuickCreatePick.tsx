'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from '@/ui/icons';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/ui/command';
import { MenuCheck } from '@/ui/dropdown-menu';
import { MenuShell } from '@/Function/shared/menu';
import { quickCreatePillClass } from '@/Function/shared/QuickCreatePopup';

export interface QuickCreateChoice { id: string; name: string; icon: ReactNode }

/** A create card's pill that picks several things from a searched list. */
export function QuickCreatePick({ icon, label, countLabel, searchLabel, emptyLabel, choices, selected, onChange }: {
  icon: ReactNode;
  /** The pill with nothing picked; one thing picked shows its name. */
  label: string;
  /** Two or more picked. */
  countLabel: (n: number) => string;
  searchLabel: string;
  emptyLabel: string;
  choices: readonly QuickCreateChoice[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const picked = choices.filter((c) => selected.has(c.id));
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    onChange(next);
  };
  return (
    <Popover onOpenChange={(open) => { if (!open) setQuery(''); }}>
      <PopoverTrigger asChild>
        <button type="button" className={quickCreatePillClass(picked.length > 0)} aria-label={picked.length > 0 ? `${label}: ${picked.map((c) => c.name).join(', ')}` : label}>
          {icon}
          <span className="max-w-[160px] truncate">{picked.length === 0 ? label : picked.length === 1 ? picked[0].name : countLabel(picked.length)}</span>
          <ChevronDown size={10} className="opacity-60" />
        </button>
      </PopoverTrigger>
      <MenuShell width="wide" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={searchLabel} />
          <CommandList>
            <CommandEmpty>{emptyLabel}</CommandEmpty>
            <CommandGroup>
              {choices.filter((c) => !q || c.name.toLowerCase().includes(q)).map((c) => (
                <CommandItem key={c.id} value={`${c.name} ${c.id}`} onSelect={() => toggle(c.id)}>
                  {c.icon}<span className="flex-1 truncate">{c.name}</span>{selected.has(c.id) && <MenuCheck />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </MenuShell>
    </Popover>
  );
}
