'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, UserPlus, Users, X } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/popover';
import { ActionsButton } from '@/Function/shared/ActionMenus';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatCalendarDay, formatDateTime } from '@/Function/shared/dateUtils';
import { formatError } from '@/Function/shared/formatError';
import { InfoHint } from '@/Function/shared/InfoHint';
import { splitMentions } from '@/Function/shared/mentions';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useChatActions, useChatMessages, useChatThreads, type ChatMessage, type ChatThread } from '@/hooks/chatData';
import { useCurrentUserId } from '@/providers/authContext';
import { PeoplePicker } from './PeoplePicker';
import { ThreadFace } from './ThreadFace';
import { daysOf, splitLinks, threadName } from './chatModel';

const COLUMN = 'mx-auto w-full max-w-[760px]';

/** One conversation with a person or a group: who it is with, what was said,
 *  and the box to write in. */
export function ThreadView({ threadId, onLeft }: { threadId: string; onLeft: () => void }) {
  const { t } = useI18n();
  const { threads, loading } = useChatThreads();
  const thread = threads.find((x) => x.id === threadId);
  if (!thread) {
    return (
      <div className="flex flex-1 items-center justify-center bg-card text-[13px] text-muted-foreground">
        {loading ? t('Loading…') : t('This conversation is no longer here.')}
      </div>
    );
  }
  return <Thread thread={thread} onLeft={onLeft} />;
}

function Thread({ thread, onLeft }: { thread: ChatThread; onLeft: () => void }) {
  const { t } = useI18n();
  const me = useCurrentUserId();
  const { markRead } = useChatActions();
  const { messages, send, edit, remove, loading, error: readError, hasEarlier, loadingEarlier, loadEarlier } = useChatMessages(thread.id);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const atEnd = useRef(true);
  const heightBefore = useRef<number | null>(null);
  const name = threadName(thread, me) ?? t('Someone');

  // The end stays in view while one is reading there; earlier messages
  // arriving above do not move what is on screen.
  const lastId = messages[messages.length - 1]?.id;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (heightBefore.current !== null) { el.scrollTop += el.scrollHeight - heightBefore.current; heightBefore.current = null; }
    else if (atEnd.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastId]);

  // Read, while this is in front of the person.
  const newest = [...messages].reverse().find((m) => !m.sending)?.created_at;
  const unread = thread.unread > 0;
  useEffect(() => {
    if (!newest || !unread) return;
    const mark = () => { if (document.visibilityState === 'visible') void markRead(thread.id, newest); };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [newest, unread, thread.id, markRead]);

  useEffect(() => { boxRef.current?.focus(); }, [thread.id]);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, 192)}px`;
  }, [text]);

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    const was = editing;
    setError(null);
    setText('');
    setEditing(null);
    if (!was) atEnd.current = true;
    try {
      if (was) { if (body !== was.body) await edit(was.id, body); }
      else await send(body);
    } catch (e) {
      // Nothing written is lost: it goes back in the box.
      setText((now) => (now ? `${body}\n${now}` : body));
      if (was) setEditing(was);
      setError(formatError(e));
    }
  };
  const startEdit = (m: ChatMessage) => { setEditing(m); setText(m.body); setTimeout(() => boxRef.current?.focus(), 0); };
  const stopEdit = () => { setEditing(null); setText(''); };
  const erase = async (m: ChatMessage) => {
    if (!(await appDialog.confirm(t('Delete this message for everyone? This cannot be undone.')))) return;
    try { await remove(m.id); } catch (e) { setError(formatError(e)); }
  };
  const nameOf = (id: string | null) => thread.members.find((m) => m.user_id === id) ?? null;
  const mentions = new Set(thread.members.flatMap((m) => (m.name ? [m.name] : [])));

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-card">
      <header className="gloss-bar flex h-12 shrink-0 items-center gap-2 bg-card pl-4 pr-3">
        <ThreadFace thread={thread} me={me} size={26} />
        <h2 className="min-w-0 truncate text-[14px] font-semibold text-foreground">{name}</h2>
        {thread.kind === 'group' && <div className="ml-auto"><GroupPeople thread={thread} me={me} onLeft={onLeft} /></div>}
      </header>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-6 max-md:px-3"
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48; }}>
        <div role="log" aria-label={t('Conversation')} className={`${COLUMN} flex min-h-full flex-col justify-end py-4`}>
          {hasEarlier && (
            <Button type="button" size="sm" variant="ghost" className="mx-auto text-muted-foreground" disabled={loadingEarlier}
              onClick={() => { heightBefore.current = listRef.current?.scrollHeight ?? null; void loadEarlier(); }}>{t('Show earlier messages')}</Button>
          )}
          {readError && <p role="alert" className="text-center text-[13px] text-[var(--status-danger)]">{formatError(readError)}</p>}
          {!loading && !readError && messages.length === 0 && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3">
              <ThreadFace thread={thread} me={me} size={56} />
              <p className="text-[15px] font-medium text-foreground">{name}</p>
            </div>
          )}
          {daysOf(messages).map((d) => (
            <section key={d.day}>
              <p className="my-3 flex items-center gap-3 text-[11px] text-muted-foreground before:h-px before:flex-1 before:bg-[var(--border-subtle)] after:h-px after:flex-1 after:bg-[var(--border-subtle)]">
                {formatCalendarDay(d.day)}
              </p>
              {d.runs.map((run) => {
                const mine = run.sender !== null && run.sender === me;
                const sender = nameOf(run.sender);
                return (
                  <div key={run.messages[0].id} className={`mt-3 flex gap-2.5 ${mine ? 'justify-end' : ''}`}>
                    {!mine && <WorkerAvatar worker={sender ?? { name: null }} size={28} className="mt-0.5" />}
                    <div className={`flex min-w-0 max-w-[78%] flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
                      <p className="flex items-baseline gap-2 text-[11px] text-muted-foreground">
                        {!mine && <span className="text-[12px] font-medium text-foreground">{sender?.name ?? t('Someone who left')}</span>}
                        <time dateTime={run.messages[0].created_at} title={formatDateTime(run.messages[0].created_at) ?? undefined}>
                          {new Date(run.messages[0].created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                        </time>
                      </p>
                      {run.messages.map((m) => (
                        <div key={m.id} className={`group/srow flex max-w-full items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`}>
                          {m.deleted_at ? (
                            <p className="rounded-xl border border-[var(--border-subtle)] px-3 py-1.5 text-[13px] text-muted-foreground">{t('Message deleted')}</p>
                          ) : (
                            <div className={`min-w-0 whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-[13.5px] leading-[1.6] text-foreground [overflow-wrap:anywhere] ${mine ? 'bg-[var(--accent-subtle)]' : 'bg-[var(--surface-muted)]'} ${m.sending ? 'opacity-60' : ''} ${editing?.id === m.id ? 'outline outline-1 outline-[var(--accent-default)]' : ''}`}>
                              <Words text={m.body} names={mentions} />
                              {m.edited_at && <span className="ml-1.5 text-[11px] text-muted-foreground">{t('Edited')}</span>}
                            </div>
                          )}
                          {mine && !m.deleted_at && !m.sending && (
                            <ActionsButton onRow align="end" label={t('More options')} items={[
                              { key: 'edit', label: t('Edit'), icon: 'rename', onSelect: () => startEdit(m) },
                              { key: 'delete', label: t('Delete'), icon: 'delete', separatorBefore: true, onSelect: () => void erase(m) },
                            ]} />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>

      <form className="shrink-0 px-6 pb-5 pt-2 max-md:px-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className={COLUMN}>
          {error && <p role="alert" className="pb-1.5 text-[12px] text-[var(--status-danger)]">{error}</p>}
          <div className="rounded-[18px] border border-[var(--border-default)] bg-[var(--surface-muted)] dark:bg-[var(--surface-rail)]">
            {editing && (
              <div className="flex items-center gap-2 px-3.5 pt-2 text-[12px] text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">{t('Editing: {text}', { text: editing.body })}</span>
                <button type="button" onClick={stopEdit} aria-label={t('Cancel')} title={t('Cancel')} className="flex size-5 items-center justify-center rounded hover:text-foreground"><X size={12} /></button>
              </div>
            )}
            <div className="flex items-end gap-1 p-2">
              <textarea ref={boxRef} rows={1} value={text} maxLength={8000} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); }
                  else if (e.key === 'Escape' && editing) { e.preventDefault(); stopEdit(); }
                }}
                placeholder={t('Message {name}', { name })} aria-label={t('Message {name}', { name })}
                className="max-h-48 min-h-9 w-full flex-1 resize-none bg-transparent px-2 py-[7px] text-[14px] leading-[1.55] text-foreground placeholder:text-muted-foreground/60" />
              <button type="submit" disabled={!text.trim()} title={t('Send (Enter)')} aria-label={t('Send')}
                className={`flex size-9 shrink-0 items-center justify-center rounded-full ${text.trim() ? 'bg-[var(--accent-default)] text-primary-foreground hover:bg-[var(--accent-hover)]' : 'cursor-not-allowed bg-[var(--surface-strong)] text-muted-foreground/70'}`}>
                <ArrowUp size={17} />
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

/** A message as written: its line breaks, its links, and the names it calls. */
function Words({ text, names }: { text: string; names: ReadonlySet<string> }) {
  return splitLinks(text).map((part, i) => part.href
    ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-default)] underline underline-offset-2">{part.text}</a>
    : splitMentions(part.text, [...names]).map((w, k) => (w.mention && names.has(w.text.slice(1))
      ? <span key={`${i}:${k}`} className="font-medium text-[var(--accent-default)]">{w.text}</span> : w.text)));
}

/** A group's people: who is in it, and for its admins adding, taking out and
 *  renaming. Anyone may leave. */
function GroupPeople({ thread, me, onLeft }: { thread: ChatThread; me: string | null; onLeft: () => void }) {
  const { t } = useI18n();
  const actions = useChatActions();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runs = thread.members.some((m) => m.user_id === me && m.role === 'admin');
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); return true; } catch (e) { setError(formatError(e)); return false; }
  };
  const rename = async () => {
    const next = (await appDialog.prompt(t('Group name'), thread.name ?? ''))?.trim();
    if (next && next !== thread.name) await act(() => actions.rename(thread.id, next.slice(0, 80)));
  };
  const leave = async () => {
    const last = thread.members.length === 1;
    if (!(await appDialog.confirm(last ? t('Leave “{name}”? Nobody else is in it, so its messages are deleted.', { name: thread.name ?? '' })
      : t('Leave “{name}”? An admin has to add you again.', { name: thread.name ?? '' })))) return;
    if (await act(() => actions.removeMember(thread.id, me!))) onLeft();
  };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={t('{count} people', { count: thread.members.length })} title={t('{count} people', { count: thread.members.length })}
            className="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] tabular-nums text-muted-foreground hover:bg-[var(--surface-muted)] hover:text-foreground data-[state=open]:bg-[var(--surface-muted)]">
            <Users size={15} />{thread.members.length}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 p-1.5">
          <div className="max-h-72 overflow-y-auto">
            {thread.members.map((m) => (
              <div key={m.user_id} className="group/srow flex h-9 items-center gap-2 rounded-md px-2 text-[13px] text-foreground">
                <WorkerAvatar worker={m} size={22} />
                <span className="min-w-0 flex-1 truncate">{m.name ?? t('Someone')}</span>
                {m.role === 'admin' && <span className="text-[11px] text-muted-foreground">{t('Admin')}</span>}
                {runs && m.user_id !== me && (
                  <button type="button" onClick={() => void act(() => actions.removeMember(thread.id, m.user_id))}
                    aria-label={t('Remove {name}', { name: m.name ?? '' })} title={t('Remove {name}', { name: m.name ?? '' })}
                    className="flex size-6 items-center justify-center rounded text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/srow:opacity-100 pointer-coarse:opacity-100"><X size={13} /></button>
                )}
              </div>
            ))}
          </div>
          {error && <p role="alert" className="px-2 py-1 text-[12px] text-[var(--status-danger)]">{error}</p>}
          <div className="mt-1 flex items-center gap-1 border-t border-[var(--border-subtle)] pt-1.5">
            {runs && <Button type="button" size="xs" variant="ghost" onClick={() => { setOpen(false); setAdding(true); }}><UserPlus size={13} />{t('Add')}</Button>}
            {runs && <InfoHint>{t('People added here can read what was said before.')}</InfoHint>}
            {runs && <Button type="button" size="xs" variant="ghost" onClick={() => { setOpen(false); void rename(); }}>{t('Rename')}</Button>}
            <Button type="button" size="xs" variant="ghost" className="ml-auto text-[var(--status-danger)]" onClick={() => { setOpen(false); void leave(); }}>{t('Leave group')}</Button>
          </div>
        </PopoverContent>
      </Popover>
      {adding && (
        <PeoplePicker title={t('Add people')} adding exclude={thread.members.map((m) => m.user_id)} onClose={() => setAdding(false)}
          onDone={async (people) => { await actions.addMembers(thread.id, people.map((p) => p.user_id)); setAdding(false); }} />
      )}
    </>
  );
}
