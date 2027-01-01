'use client';

import { useState, type ReactNode } from 'react';
import { Check, Pencil, Plus, Search, X } from '@/ui/icons';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/dialog';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatError } from '@/Function/shared/formatError';
import { WorkerAvatar } from '@/Function/shared/WorkerAvatar';
import { useChatPeople, type ChatPerson } from '@/hooks/chatData';
import { AiFace, faceOf } from '@/AIP/ai/AiFace';
import { AiLookDialog } from '@/AIP/ai/AiLookDialog';
import { useAiDefinitions } from '@/AIP/ai/aiCreatorData';
import { MAX_CHAT_AGENTS, standingAiById, type AiDefinition } from '@/AIP/ai/aiCreatorModel';
import { useCurrentUserId } from '@/providers/authContext';

/**
 * Who to talk to. Agents stand as cards with their face and job, the people
 * of the Space as round faces under them; whoever is picked goes into the
 * line being written to, at the top. One person is a conversation with them,
 * two or more a group, which takes a name. One Agent starts a new chat with
 * it, several work together in one, and the number on a card is its place:
 * the first leads. A chat is with people or with Agents, so picking one kind
 * dims the other, where it stands. Adding people to a group uses the same sheet
 * (`adding`, without the name and the Agents).
 */
export function PeoplePicker({ title, exclude = [], adding = false, onClose, onDone, onAgents, onNewAgent }: {
  title: string;
  /** Already there. */
  exclude?: readonly string[];
  adding?: boolean;
  onClose: () => void;
  onDone: (people: ChatPerson[], name: string) => Promise<void>;
  /** Present where a chat with Agents can start: the one who leads first. */
  onAgents?: (ids: string[]) => void;
  /** Makes a new Agent instead. */
  onNewAgent?: () => void;
}) {
  const { t } = useI18n();
  const me = useCurrentUserId();
  const { people, loading, error: readError } = useChatPeople(true);
  const { ais } = useAiDefinitions();
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<ChatPerson[]>([]);
  const [aiIds, setAiIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<AiDefinition | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  // Editing a preset puts the person's own version in its place.
  const pickedAis = aiIds.flatMap((id) => standingAiById(id, ais) ?? []);
  const others = people.filter((p) => p.user_id !== me && !exclude.includes(p.user_id));
  const shownAis = onAgents ? ais.filter((a) => !q || a.name.toLowerCase().includes(q) || a.role.toLowerCase().includes(q)) : [];
  const shownPeople = others.filter((p) => !q || (p.name ?? '').toLowerCase().includes(q));
  const full = pickedAis.length >= MAX_CHAT_AGENTS;
  const count = picked.length + pickedAis.length;
  const isGroup = !adding && picked.length > 1;
  const named = picked.map((p) => p.name ?? t('Someone')).join(', ');
  const placeOf = (a: AiDefinition) => pickedAis.findIndex((x) => x.id === a.id);
  const has = (p: ChatPerson) => picked.some((x) => x.user_id === p.user_id);
  const toggleAi = (a: AiDefinition) => {
    setAiIds((prev) => {
      const ids = prev.flatMap((id) => standingAiById(id, ais)?.id ?? []);
      return ids.includes(a.id) ? ids.filter((id) => id !== a.id) : ids.length >= MAX_CHAT_AGENTS ? ids : [...ids, a.id];
    });
  };
  const toggle = (p: ChatPerson) => setPicked((prev) => (prev.some((x) => x.user_id === p.user_id) ? prev.filter((x) => x.user_id !== p.user_id) : [...prev, p]));

  const submit = async () => {
    if (busy || !count) return;
    if (pickedAis.length) { onAgents?.(pickedAis.map((a) => a.id)); return; }
    setBusy(true);
    setError(null);
    try { await onDone(picked, (name.trim() || named).slice(0, 80)); }
    catch (e) { setError(formatError(e)); setBusy(false); }
  };
  // Enter takes the first found; with nothing typed it opens the chat.
  const enter = () => {
    if (!q) { void submit(); return; }
    const ai = picked.length ? undefined : shownAis[0];
    const person = pickedAis.length ? undefined : shownPeople[0];
    if (ai) { if (placeOf(ai) < 0) toggleAi(ai); } else if (person) { if (!has(person)) toggle(person); } else return;
    setQuery('');
  };
  const back = () => { if (pickedAis.length) setAiIds(pickedAis.slice(0, -1).map((a) => a.id)); else setPicked((prev) => prev.slice(0, -1)); };
  const finder = onAgents ? t('Find a person or an Agent') : t('Find a person');

  // One sheet at a time: the Agent's own takes this one's place, and gives it back.
  if (editing) return <AiLookDialog ai={editing} onClose={() => setEditing(null)} onSaved={() => setEditing(null)} />;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[min(86vh,720px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[640px]" aria-describedby={undefined}>
        <DialogHeader className="px-5 pb-3 pt-5 text-left"><DialogTitle>{title}</DialogTitle></DialogHeader>
        <label className="mx-5 flex min-h-11 cursor-text flex-wrap items-center gap-1.5 rounded-xl bg-[var(--surface-muted)] px-3 py-1.5 ring-1 ring-transparent transition-shadow focus-within:ring-[var(--accent-default)]">
          {count === 0 && <Search size={15} className="text-muted-foreground" />}
          {pickedAis.map((a) => <Chip key={a.id} name={a.name} face={<AiFace {...faceOf(a)} size={20} />} onRemove={() => toggleAi(a)} />)}
          {picked.map((p) => <Chip key={p.user_id} name={p.name ?? t('Someone')} face={<WorkerAvatar worker={p} size={20} />} onRemove={() => toggle(p)} />)}
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={count ? '' : finder} aria-label={finder}
            className="h-7 min-w-24 flex-1 bg-transparent px-1 text-[14px] text-foreground outline-none placeholder:text-muted-foreground"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') { e.preventDefault(); enter(); }
              else if (e.key === 'Backspace' && !query) back();
            }} />
        </label>

        <div className="min-h-40 flex-1 overflow-y-auto px-5 pb-5 pt-4">
          {(shownAis.length > 0 || (onNewAgent && !q)) && (
            <section aria-label={t('Agents')}>
              <h3 className="pb-2 text-[12px] font-medium text-muted-foreground">{t('Agents')}</h3>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {shownAis.map((a) => (
                  <AgentCard key={a.id} ai={a} place={placeOf(a)} many={pickedAis.length > 1} disabled={picked.length > 0 || (full && placeOf(a) < 0)}
                    onToggle={() => toggleAi(a)} onEdit={() => setEditing(a)} />
                ))}
                {onNewAgent && !q && (
                  <button type="button" disabled={count > 0} onClick={onNewAgent}
                    className="flex h-[100px] flex-col sm:h-[132px] items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-default)] text-[13px] text-muted-foreground transition-colors enabled:hover:bg-[var(--surface-muted)] enabled:hover:text-foreground disabled:opacity-40">
                    <Plus size={20} />{t('New Agent')}
                  </button>
                )}
              </div>
            </section>
          )}
          {shownPeople.length > 0 && (
            <section aria-label={t('People in this Space')} className={shownAis.length ? 'pt-5' : ''}>
              {onAgents && <h3 className="pb-2 text-[12px] font-medium text-muted-foreground">{t('People in this Space')}</h3>}
              <div className="grid grid-cols-4 gap-1 sm:grid-cols-6">
                {shownPeople.map((p) => (
                  <button key={p.user_id} type="button" role="checkbox" aria-checked={has(p)} disabled={pickedAis.length > 0} onClick={() => toggle(p)}
                    className="flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2.5 text-[12px] text-foreground transition-colors enabled:hover:bg-[var(--surface-muted)] disabled:opacity-40">
                    <span className={`relative rounded-full ring-2 ring-offset-2 ring-offset-[var(--surface-raised)] ${has(p) ? 'ring-[var(--accent-default)]' : 'ring-transparent'}`}>
                      <WorkerAvatar worker={p} size={48} />
                      {has(p) && <Badge className="-bottom-1 -right-1"><Check size={11} /></Badge>}
                    </span>
                    <span className="w-full truncate text-center">{p.name ?? t('Someone')}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {!loading && !readError && !shownPeople.length && !(q && shownAis.length) && (
            <p className="pt-4 text-[13px] text-muted-foreground">
              {q ? t('No results.') : adding ? t('Everyone in this Space is already here.') : t('Nobody else is in this Space yet. Invite people in Settings.')}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          {isGroup ? (
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t('Group name')} aria-label={t('Group name')} className="min-w-0 flex-1 sm:max-w-64" />
          ) : null}
          {(error || readError) && <p role="alert" className="min-w-0 flex-1 text-[12px] text-[var(--status-danger)]">{error ?? formatError(readError)}</p>}
          <Button type="button" variant="ghost" className="ml-auto" onClick={onClose}>{t('Cancel')}</Button>
          <Button type="button" variant="primary" disabled={!count || busy} onClick={() => void submit()}>
            {adding ? t('Add') : isGroup ? t('Make a group') : t('Open chat')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Badge({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span aria-hidden="true" className={`absolute flex size-5 items-center justify-center rounded-full bg-[var(--accent-default)] text-[11px] font-semibold tabular-nums text-white ${className}`}>{children}</span>
  );
}

/** One already picked, in the line being written to. */
function Chip({ name, face, onRemove }: { name: string; face: ReactNode; onRemove: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onRemove} aria-label={t('Remove {name}', { name })}
      className="flex h-7 items-center gap-1.5 rounded-full bg-[var(--surface-strong)] pl-1 pr-2 text-[12px] text-foreground hover:bg-[var(--surface-overlay)]">
      {face}
      <span className="max-w-40 truncate">{name}</span>
      <X size={11} className="text-muted-foreground" />
    </button>
  );
}

/** One Agent: its face large over its name and job. */
function AgentCard({ ai, place, many, disabled, onToggle, onEdit }: {
  ai: AiDefinition; place: number; many: boolean; disabled: boolean; onToggle: () => void; onEdit: () => void;
}) {
  const { t } = useI18n();
  const on = place >= 0;
  const face = faceOf(ai);
  return (
    <div className="group/card relative">
      <button type="button" role="checkbox" aria-checked={on} aria-label={ai.name} disabled={disabled} onClick={onToggle}
        className={`flex h-[100px] w-full flex-col sm:h-[132px] items-center gap-1 rounded-xl px-2.5 pb-2 pt-4 text-center ring-1 ring-inset transition-[background-color,box-shadow] disabled:opacity-40 ${on
          ? 'bg-[var(--accent-subtle)] ring-2 ring-[var(--accent-default)]'
          : 'bg-[var(--surface-muted)] ring-[var(--border-subtle)] hover:bg-[var(--surface-strong)]'}`}>
        <AiFace {...face} size={46} />
        <span className="w-full truncate pt-1 text-[13px] font-medium leading-tight text-foreground">{ai.name}</span>
        <span className="hidden w-full text-[11px] sm:line-clamp-2 leading-[1.35] text-muted-foreground" title={ai.role}>{ai.role}</span>
      </button>
      {on && <Badge className="left-2 top-2">{many ? place + 1 : <Check size={11} />}</Badge>}
      <button type="button" onClick={onEdit} aria-label={t('Change the name and icon of {name}', { name: ai.name })} title={t('Name and icon')}
        className="absolute right-1.5 top-1.5 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-[var(--surface-overlay)] hover:text-foreground focus-visible:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100">
        <Pencil size={13} />
      </button>
    </div>
  );
}
