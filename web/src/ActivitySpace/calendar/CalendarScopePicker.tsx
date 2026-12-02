'use client';

import { useState } from 'react';
import { ChevronsUpDown, Globe } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/ui/command';
import { MenuShell } from '@/Function/shared/menu';
import { ObjectIcon, ElementIcon } from '@/Function/shared/conceptIcons';
import type { ClaywareObject } from '@/types/database';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { MenuCheck } from '@/ui/dropdown-menu';

/** Whose Elements the calendar shows: the viewer's own, some Objects', or —
 *  with neither — the whole Space's. */
export interface CalendarSelection {
  mine: boolean;
  objectIds: string[];
}

interface Props {
  objects: ClaywareObject[];
  selection: CalendarSelection;
  onChange: (selection: CalendarSelection) => void;
  onOpenChange?: (open: boolean) => void;
}

const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];

export function CalendarScopePicker({ objects, selection, onChange, onOpenChange }: Props) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const whole = !selection.mine && selection.objectIds.length === 0;
  const names = selection.mine ? [t('My Elements')]
    : whole ? [t('Whole Space')]
      : objects.filter(object => selection.objectIds.includes(object.id)).map(object => object.name);
  const Icon = selection.mine ? ElementIcon : whole ? Globe : ObjectIcon;
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" align="start" aria-label={t('Choose calendar scope')} title={names.join(', ')}>
          <Icon size={16} /><span className="max-w-48 truncate">{names[0] ?? t('Choose scope')}{names.length > 1 ? ` +${names.length - 1}` : ''}</span><ChevronsUpDown size={12} />
        </Button>
      </PopoverTrigger>
      <MenuShell width="wide" align="end">
        <Command>
          <CommandInput value={search} onValueChange={setSearch} placeholder={t('Find a calendar…')} />
          <CommandList>
            <CommandEmpty>{t('No matches.')}</CommandEmpty>
            <CommandItem value="mine" keywords={[t('My Elements')]} onSelect={() => onChange({ mine: true, objectIds: [] })}>
              <ElementIcon size={16} /><span className="flex-1">{t('My Elements')}</span>{selection.mine && <MenuCheck />}
            </CommandItem>
            <CommandItem value="space" keywords={[t('Whole Space')]} onSelect={() => onChange({ mine: false, objectIds: [] })}>
              <Globe size={16} /><span className="flex-1">{t('Whole Space')}</span>{whole && <MenuCheck />}
            </CommandItem>
            {objects.length > 0 && (
              <CommandGroup heading={t('Objects')}>
                {objects.map(object => (
                  <CommandItem key={object.id} value={`${object.name} ${object.id}`} keywords={[object.name]}
                    onSelect={() => onChange({ mine: false, objectIds: toggle(selection.mine ? [] : selection.objectIds, object.id) })}>
                    <ObjectIcon size={16} /><span className="flex-1 truncate">{object.name}</span>
                    {!selection.mine && selection.objectIds.includes(object.id) && <MenuCheck />}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </MenuShell>
    </Popover>
  );
}
