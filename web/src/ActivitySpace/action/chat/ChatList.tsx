'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Plus, Search, SquarePen } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatError } from '@/Function/shared/formatError';
import { formatAge } from '@/Function/shared/dateUtils';
import { SidebarRow } from '@/Function/shared/SidebarRow';
import { Panel, PanelBody, PanelGroup, PanelGroupButton, PanelHeader, PanelNote, PanelSearch } from '@/Function/shared/PanelLayout';
import { AiLookDialog } from '@/AIP/ai/AiLookDialog';
import { AiFaces } from '@/AIP/ai/AiFace';
import { AiWorkSidebar } from '@/AIP/ai/AiWorkSidebar';
import { useAiDefinitions } from '@/AIP/ai/aiCreatorData';
import { DEFAULT_AI_NAME, agentsOfChat, mainAi, standingAiById, type AiDefinition } from '@/AIP/ai/aiCreatorModel';
import { useCopilotConversation } from '@/AIP/ai/CopilotProvider';
import { useChatWorkItems } from '@/AIP/ai/ChatWorkPicker';
import { workOfChat, type ChatWork } from '@/hooks/useAiConversations';
import { useChatActions, useChatThreads, useLastAiWords } from '@/hooks/chatData';
import { useCurrentUserId } from '@/providers/authContext';
import { PeoplePicker } from './PeoplePicker';
import { ThreadFace } from './ThreadFace';
import { ChatDisplayMenu, useChatDisplay } from './ChatDisplayMenu';
import { firstLine, groupRows, isListed, threadName, type ChatDisplay } from './chatModel';
import { useSeenAiChats } from './seenAiChats';

interface Row {
  key: string;
  name: string;
  /** What the chat began with, beside the name. */
  topic?: string;
  pinned?: boolean;
  face: ReactNode;
  last: string;
  at: string | null;
  active: boolean;
  unread: number;
  state?: 'working' | 'waiting';
  /** Who it is with, as the list groups them: the Agents, or a kind of people. */
  who: { key: string; name: string; ais: readonly AiDefinition[] };
  /** What a chat with an Agent is called among the others with it. */
  title?: string;
  work?: ChatWork | null;
  open: () => void;
}

/** The time of a chat not yet begun: after every other. */
const NEWEST = 'new';
/** How many chats with Agents have their last words read for the list. */
const WORDS_READ = 60;

/**
 * Every chat in one list, whoever it is with: the chat with the Agent that
 * the app opens on, then the others — Agents, people, groups — by what was
 * said last. The pencil starts a new one with any of them. Search finds a
 * chat by name, and one with an Agent also by what was said in it. The same
 * chats can stand under who each is with, or under the Portfolio or Object
 * it is about (ChatDisplayMenu).
 */
export function ChatList({ threadId, onOpen }: { threadId: string | null; onOpen: (threadId: string | null) => void }) {
  const { t } = useI18n();
  const me = useCurrentUserId();
  const [display, setDisplay] = useChatDisplay();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const { itemOf } = useChatWorkItems();
  const { library, sessionId, draftAis, work: openWork, openSession, openMain, newAiChat } = useCopilotConversation();
  const { ais } = useAiDefinitions();
  const { threads, error: threadsError } = useChatThreads();
  const actions = useChatActions();
  const [adding, setAdding] = useState<null | 'chat' | 'agent'>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ q: string; hits: { id: string; title: string; updated_at: string; snippet: string }[] }>({ q: '', hits: [] });
  const q = query.trim().toLowerCase();

  const { searchSessions } = library;
  useEffect(() => {
    if (!q) return;
    let alive = true;
    const timer = setTimeout(() => {
      void searchSessions(q).then((hits) => { if (alive) setFound({ q, hits }); }).catch(() => undefined);
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, searchSessions]);

  const kept = library.sessions;
  const recent = useMemo(() => kept.slice(0, WORDS_READ), [kept]);
  const words = useLastAiWords(useMemo(() => recent.map((s) => s.id), [recent]), recent.map((s) => s.updated_at).join());
  const openSessionId = threadId ? null : sessionId;
  const seen = useSeenAiChats(kept, openSessionId);

  // Two chats with the same Agent are told apart by what each began with.
  const nameOf = (list: readonly AiDefinition[]) => list.map((a) => a.name).join(', ') || DEFAULT_AI_NAME;
  const names = new Map(kept.map((s) => [s.id, nameOf(agentsOfChat(s, ais))]));
  const times = new Map<string, number>();
  for (const n of names.values()) times.set(n, (times.get(n) ?? 0) + 1);
  const whoOf = (list: readonly AiDefinition[]) => ({ key: list.map((a) => a.id).join() || 'main', name: nameOf(list), ais: list });
  const agentRows = kept.flatMap((chat): Row[] => {
    const said = words?.get(chat.id);
    const text = firstLine(said?.text);
    // One made but never written in is nothing to come back to.
    if (!chat.is_main && !text && !chat.title && chat.id !== openSessionId) return [];
    const withAis = agentsOfChat(chat, ais);
    const state = library.sessionStatus[chat.id];
    const name = names.get(chat.id)!;
    return [{
      key: `ai:${chat.id}`, name, topic: !chat.is_main && times.get(name)! > 1 ? chat.title : '',
      face: <AiFaces ais={withAis} size={32} />,
      last: state === 'waiting' ? t('Waiting for you') : state === 'working' ? t('Working')
        : text ? (said?.role === 'user' ? t('You: {text}', { text }) : text) : chat.title || withAis[0]?.role || '',
      // The first chat's row is made before anything is said in it: no time until then.
      at: text || chat.title ? chat.updated_at : null,
      active: chat.id === openSessionId, unread: said?.role === 'assistant' && !seen(chat) ? 1 : 0, state,
      pinned: !!chat.is_main, who: whoOf(withAis), title: chat.is_main ? t('Main chat') : chat.title || t('New chat'), work: workOfChat(chat),
      open: () => { void openSession(chat.id); onOpen(null); },
    }];
  });
  const main = mainAi(ais);
  if (main && !kept.some((s) => s.is_main)) {
    agentRows.unshift({
      key: 'ai:main', name: main.name, face: <AiFaces ais={[main]} size={32} />, last: main.role, at: null,
      active: false, unread: 0, pinned: true, who: whoOf([main]), title: t('Main chat'), open: () => { void openMain(); onOpen(null); },
    });
  }
  const drafted = draftAis.flatMap((id) => standingAiById(id, ais) ?? []);
  if (!threadId && !sessionId && drafted.length) {
    agentRows.push({
      key: 'ai:new', name: nameOf(drafted), face: <AiFaces ais={drafted} size={32} />, last: t('New chat'), at: NEWEST,
      active: true, unread: 0, who: whoOf(drafted), title: t('New chat'), work: openWork, open: () => undefined,
    });
  }
  const threadRows = threads.filter((x) => isListed(x, threadId)).map((x): Row => {
    const sender = x.last_sender === me ? t('You') : x.kind === 'group' ? x.members.find((m) => m.user_id === x.last_sender)?.name : null;
    const text = x.last_deleted ? t('Message deleted') : firstLine(x.last_body);
    return {
      key: x.id, name: threadName(x, me) ?? t('Someone'), face: <ThreadFace thread={x} me={me} size={32} />,
      last: text ? (sender ? t('{name}: {text}', { name: sender, text }) : text) : t('{count} people', { count: x.members.length }),
      at: x.last_at ?? (x.kind === 'group' ? x.created_at : null),
      active: threadId === x.id, unread: threadId === x.id ? 0 : x.unread,
      who: x.kind === 'group' ? { key: 'groups', name: t('Groups'), ais: [] } : { key: 'people', name: t('People in this Space'), ais: [] },
      open: () => onOpen(x.id),
    };
  });
  const rows = [...agentRows, ...threadRows].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)
    || Number(b.at === NEWEST) - Number(a.at === NEWEST)
    || (display.ordering === 'name' ? a.name.localeCompare(b.name) || (a.title ?? '').localeCompare(b.title ?? '') : 0)
    || (b.at ? new Date(b.at).getTime() : 0) - (a.at ? new Date(a.at).getTime() : 0));
  const shown = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
  const workKey = (r: Row) => (itemOf(r.work ?? null) ? `${r.work!.kind}:${r.work!.id}` : null);
  const groups = q || display.grouping === 'none' ? null : display.grouping === 'work' ? groupRows(shown, workKey)
    // The Agents first, then the people and the groups.
    : groupRows([...shown].sort((a, b) => Number(!a.who.ais.length) - Number(!b.who.ais.length)), (r) => r.who.key);
  const shownKeys = new Set(shown.map((r) => r.key));
  const earlier = q && found.q === q ? found.hits.filter((h) => !shownKeys.has(`ai:${h.id}`)) : [];
  const error = library.error ?? (threadsError ? formatError(threadsError) : null);

  return (
    // Action is the product's own name, never translated: t('Action') is an
    // Element's verb.
    <Panel label="Action">
      <PanelHeader title="Action" actions={<>
        <ChatDisplayMenu display={display} onChange={setDisplay} />
        <PanelGroupButton label={t('Search')} pressed={searching} onClick={() => { setSearching((v) => !v); setQuery(''); }}><Search size={15} /></PanelGroupButton>
        <PanelGroupButton label={t('New chat')} onClick={() => setAdding('chat')}><SquarePen size={15} /></PanelGroupButton>
      </>} />
      <PanelBody>
        {searching && <PanelSearch value={query} onChange={setQuery} placeholder={t('Search')} />}
        {!groups && (
          <div className="space-y-0.5">
            {shown.map((r) => <ChatRow key={r.key} row={r} display={display} />)}
          </div>
        )}
        {groups?.map((g) => {
          const byWho = display.grouping === 'who';
          const first = g.rows[0];
          const about = byWho ? null : itemOf(first.work ?? null);
          const withAis = byWho ? first.who.ais : [];
          const key = g.key ?? 'rest';
          const start = byWho && withAis.length ? () => newAiChat(withAis.map((a) => a.id))
            : about && main ? () => newAiChat([main.id], { kind: about.kind, id: about.id }) : null;
          return (
            <PanelGroup key={key} title={byWho ? first.who.name : about?.name ?? t('Other chats')}
              icon={withAis.length ? <AiFaces ais={withAis} size={18} /> : about?.icon(15)}
              open={!folded.has(key)} onToggle={() => setFolded((prev) => {
                const next = new Set(prev);
                if (!next.delete(key)) next.add(key);
                return next;
              })}
              actions={start && <PanelGroupButton label={t('New chat')} onClick={() => { start(); onOpen(null); }}><Plus size={14} /></PanelGroupButton>}>
              {g.rows.map((r) => <ChatRow key={r.key} row={r} display={display} titled={withAis.length > 0 ? 'alone' : about ? 'faced' : undefined} />)}
            </PanelGroup>
          );
        })}
        {earlier.length > 0 && (
          <div className="mt-3">
            <p className="px-2 pb-1 text-[12px] font-medium text-muted-foreground">{t('Said to an Agent')}</p>
            {earlier.map((h) => {
              const session = library.sessions.find((s) => s.id === h.id);
              const withAis = session ? agentsOfChat(session, ais) : [];
              return (
                <SidebarRow key={h.id} size="sm" active={openSessionId === h.id} icon={<AiFaces ais={withAis} size={18} />}
                  label={firstLine(h.snippet) || h.title} title={h.title} onClick={() => { void openSession(h.id); onOpen(null); }} />
              );
            })}
          </div>
        )}
        {q && found.q === q && shown.length === 0 && earlier.length === 0 && <PanelNote>{t('No results.')}</PanelNote>}
        {error && <p role="alert" className="px-2 pt-2 text-[12px] text-[var(--status-danger)]">{error}</p>}
        {!q && <AiWorkSidebar />}
      </PanelBody>
      {adding === 'chat' && (
        <PeoplePicker title={t('New chat')} onClose={() => setAdding(null)}
          onAgents={(ids) => { setAdding(null); newAiChat(ids); onOpen(null); }} onNewAgent={() => setAdding('agent')}
          onDone={async (people, name) => {
            const id = people.length === 1 ? await actions.openDirect(people[0].user_id) : await actions.createGroup(name, people.map((p) => p.user_id));
            setAdding(null);
            onOpen(id);
          }} />
      )}
      {adding === 'agent' && (
        <AiLookDialog ai={null} onClose={() => setAdding(null)} onSaved={(id) => { setAdding(null); newAiChat([id]); onOpen(null); }} />
      )}
    </Panel>
  );
}

/** `titled`: under a heading a chat goes by its title — alone under its
 *  Agents' own, beside their faces under a Portfolio's or an Object's. */
function ChatRow({ row, display, titled }: { row: Row; display: ChatDisplay; titled?: 'alone' | 'faced' }) {
  const alone = titled === 'alone';
  const { t } = useI18n();
  const strong = row.unread > 0;
  // What waits on the person is said whether or not last messages are shown.
  const second = display.preview || !!row.state;
  const dot = strong && (row.key.startsWith('ai:')
    ? <span role="img" aria-label={t('Unread')} className="size-2 shrink-0 rounded-full bg-[var(--accent-default)]" />
    : <span aria-label={t('{n} unread messages', { n: row.unread })} className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent-default)] px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">{row.unread > 99 ? '99+' : row.unread}</span>);
  return (
    <button type="button" onClick={row.open} aria-current={row.active ? 'page' : undefined}
      className={`flex ${second ? alone ? 'h-[46px]' : 'h-[52px]' : alone ? 'h-8' : 'h-10'} w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left transition-colors ${row.active ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent/60'}`}>
      {!alone && row.face}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`min-w-0 flex-1 truncate text-[13px] text-foreground ${strong ? 'font-semibold' : 'font-medium'}`}>{titled ? row.title : row.name}{!titled && row.topic && <span className="font-normal text-muted-foreground"> · {row.topic}</span>}</span>
          {display.time && row.at && row.at !== NEWEST && <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{formatAge(row.at)}</span>}
          {!second && dot}
        </span>
        {second && <span className="flex items-center gap-2">
          <span className={`min-w-0 flex-1 truncate text-[12px] ${row.state === 'waiting' ? 'text-[var(--element-status-review-text)]' : strong ? 'text-foreground' : 'text-muted-foreground'}`}>{row.last}</span>
          {dot}
        </span>}
      </span>
    </button>
  );
}
