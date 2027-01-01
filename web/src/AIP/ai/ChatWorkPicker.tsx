'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronDown, CircleDashed } from '@/ui/icons';
import { NavPortfolioIcon } from '@/Frame/sidebar/NavIcons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { ObjectIcon } from '@/Function/shared/conceptIcons';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { MENU_ROW, MENU_SECTION_LABEL, MENU_SEPARATOR } from '@/Function/shared/menu';
import { usePortfoliosInSpace } from '@/hooks/portfolioData';
import { useSpaceExplorer } from '@/hooks/useSpaceExplorer';
import type { ChatWork } from '@/hooks/useAiConversations';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';

export interface ChatWorkItem extends ChatWork { name: string; icon: (size: number) => ReactNode }

/** The Portfolios and Objects a chat can be about, with their faces. */
export function useChatWorkItems(): { items: ChatWorkItem[]; itemOf: (work: ChatWork | null) => ChatWorkItem | null } {
  const { data: portfolios } = usePortfoliosInSpace();
  const { data: explorer } = useSpaceExplorer();
  return useMemo(() => {
    const items: ChatWorkItem[] = [
      ...portfolios.map((p): ChatWorkItem => ({ kind: 'portfolio', id: p.id, name: p.name,
        icon: (size) => <ItemIcon icon={p.icon} color={p.color} size={size} fallback={<NavPortfolioIcon size={size} />} /> })),
      ...explorer.objects.map((o): ChatWorkItem => ({ kind: 'object', id: o.id, name: o.name,
        icon: (size) => <ItemIcon icon={o.icon} color={o.color} size={size} fallback={<ObjectIcon size={size} />} /> })),
    ];
    const byId = new Map(items.map((i) => [`${i.kind}:${i.id}`, i]));
    return { items, itemOf: (work) => (work ? byId.get(`${work.kind}:${work.id}`) ?? null : null) };
  }, [portfolios, explorer.objects]);
}

/** What this chat is about, in the composer: one Portfolio, one Object or
 *  nothing. The Agent is told it at every turn. */
export function ChatWorkPicker({ work, onPick }: { work: ChatWork | null; onPick: (work: ChatWork | null) => void }) {
  const { t } = useI18n();
  const { items, itemOf } = useChatWorkItems();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = itemOf(work);
  const q = query.trim().toLowerCase();
  const found = q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  const pick = (next: ChatWork | null) => { onPick(next); setOpen(false); };
  const row = (i: ChatWorkItem) => (
    <button key={`${i.kind}:${i.id}`} type="button" className={MENU_ROW} onClick={() => pick({ kind: i.kind, id: i.id })}>
      <span className="flex w-4 shrink-0 justify-center text-muted-foreground">{i.icon(14)}</span>
      <span className="min-w-0 flex-1 truncate text-left">{i.name}</span>
      {current === i && <Check size={13} className="shrink-0" />}
    </button>
  );
  const portfolios = found.filter((i) => i.kind === 'portfolio');
  const objects = found.filter((i) => i.kind === 'object');
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setQuery(''); }}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t('What this chat is about')} title={t('What this chat is about')}
          className={`flex h-8 min-w-0 max-w-64 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors hover:bg-[var(--surface-strong)] data-[state=open]:bg-[var(--surface-strong)] ${current ? 'text-foreground' : 'text-muted-foreground'}`}>
          <span className="flex shrink-0">{current ? current.icon(14) : <NavPortfolioIcon size={14} />}</span>
          <span className="truncate">{current?.name ?? 'Work'}</span>
          <ChevronDown size={12} className="shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="flex max-h-[min(380px,50vh)] w-72 flex-col overflow-hidden p-0">
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('Search')} aria-label={t('Search')}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && q && found[0]) { e.preventDefault(); pick({ kind: found[0].kind, id: found[0].id }); } }}
          className="h-10 shrink-0 border-b border-[var(--border-subtle)] bg-transparent px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground" />
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {!q && (
            <>
              <button type="button" className={MENU_ROW} onClick={() => pick(null)}>
                <span className="flex w-4 shrink-0 justify-center text-muted-foreground"><CircleDashed size={14} /></span>
                <span className="flex-1 text-left">{t('Not set')}</span>
                {!current && <Check size={13} className="shrink-0" />}
              </button>
              <div className={MENU_SEPARATOR} />
            </>
          )}
          {portfolios.length > 0 && <><div className={MENU_SECTION_LABEL}>Portfolio</div>{portfolios.map(row)}</>}
          {objects.length > 0 && <><div className={MENU_SECTION_LABEL}>Object</div>{objects.map(row)}</>}
          {found.length === 0 && <p className="px-2 py-2 text-[12px] text-muted-foreground">{t('No results.')}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
