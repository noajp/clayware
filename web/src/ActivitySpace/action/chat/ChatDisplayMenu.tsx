'use client';

import { useCallback, useState } from 'react';
import { SlidersHorizontal } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { LabeledSelect, PropertyPill } from '@/Function/shared/listControls';
import { MenuShell } from '@/Function/shared/menu';
import { PanelGroupButton } from '@/Function/shared/PanelLayout';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { chatDisplayOf, type ChatDisplay, type ChatGrouping, type ChatOrdering } from './chatModel';

const KEY = 'clayware:chat:display';

/** How this person's list stands, kept in this browser. */
export function useChatDisplay(): [ChatDisplay, (patch: Partial<ChatDisplay>) => void] {
  const [display, setDisplay] = useState<ChatDisplay>(() => {
    if (typeof window === 'undefined') return chatDisplayOf(null);
    try { return chatDisplayOf(JSON.parse(window.localStorage.getItem(KEY) ?? 'null')); } catch { return chatDisplayOf(null); }
  });
  const change = useCallback((patch: Partial<ChatDisplay>) => setDisplay((prev) => {
    const next = { ...prev, ...patch };
    try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* kept for this visit */ }
    return next;
  }), []);
  return [display, change];
}

export function ChatDisplayMenu({ display, onChange }: { display: ChatDisplay; onChange: (patch: Partial<ChatDisplay>) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <span className="flex"><PanelGroupButton label={t('Display options')} pressed={open} onClick={() => undefined}><SlidersHorizontal size={15} /></PanelGroupButton></span>
      </PopoverTrigger>
      <MenuShell align="start" width="wide">
        <div className="space-y-0.5 px-1 py-1">
          <LabeledSelect<ChatGrouping> label="Grouping" value={display.grouping} onSelect={(grouping) => onChange({ grouping })} options={[
            { id: 'none', label: t('By chat') },
            { id: 'who', label: t('By person') },
            { id: 'work', label: t('By Work') },
          ]} />
          <LabeledSelect<ChatOrdering> label="Ordering" value={display.ordering} onSelect={(ordering) => onChange({ ordering })} options={[
            { id: 'recent', label: t('Newest first') },
            { id: 'name', label: t('Name') },
          ]} />
          <div className="px-1 pt-2">
            <div className="pb-1.5 text-[12px] text-muted-foreground">{t('Display properties')}</div>
            <div className="flex flex-wrap gap-1">
              <PropertyPill active={display.preview} onClick={() => onChange({ preview: !display.preview })}>{t('Last message')}</PropertyPill>
              <PropertyPill active={display.time} onClick={() => onChange({ time: !display.time })}>{t('Time')}</PropertyPill>
            </div>
          </div>
        </div>
      </MenuShell>
    </Popover>
  );
}
