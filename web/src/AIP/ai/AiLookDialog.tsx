'use client';

import { useState } from 'react';
import { Button } from '@/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/ui/dialog';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatError } from '@/Function/shared/formatError';
import { AiEditorDialog, newDraft } from './AiCreator';
import { AiLookPanel, DraftFace } from './AiLook';
import { draftOf, useSaveAi, type AiDraft } from './aiCreatorData';
import type { AiDefinition } from './aiCreatorModel';

/** Renames an Agent and changes its face in one sheet, and is where a new
 *  one begins (`ai` null): the Agent at the left,
 *  written in place, and the choices standing open beside it. How it thinks
 *  and what it may do are one press further, in the whole editor. */
export function AiLookDialog({ ai, onClose, onSaved }: {
  ai: AiDefinition | null; onClose: () => void; onSaved: (id: string) => void;
}) {
  const { t } = useI18n();
  const save = useSaveAi();
  const [draft, setDraft] = useState(() => (ai ? draftOf(ai) : newDraft()));
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (all) return <AiEditorDialog editing={ai} start={draft} onClose={onClose} onSaved={onSaved} />;

  const submit = async () => {
    if (!draft.name.trim() || save.isPending) return;
    // A new one still has to be told how to work.
    if (!ai) { setAll(true); return; }
    setError(null);
    try { onSaved(await save.mutateAsync({ editing: ai, draft })); }
    catch (e) { setError(formatError(e)); }
  };
  const change = (next: Partial<AiDraft>) => setDraft((d) => ({ ...d, ...next }));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[min(88vh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]" aria-describedby={undefined}>
        <DialogTitle className="sr-only">{ai ? t('Name and icon') : t('New Agent')}</DialogTitle>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            {/* The Agent as every screen will show it, written in place. */}
            <div className="flex shrink-0 flex-col items-center justify-center gap-1 bg-[var(--surface-muted)] px-5 py-5 sm:w-[260px] sm:py-8">
              <span className="sm:hidden"><DraftFace editing={ai} look={draft} size={72} /></span>
              <span className="hidden sm:block"><DraftFace editing={ai} look={draft} size={136} /></span>
              <input value={draft.name} maxLength={80} placeholder={t('Name')} aria-label={t('Name')} onChange={(e) => change({ name: e.target.value })}
                className="mt-3 h-10 w-full rounded-lg bg-transparent text-center text-[20px] font-semibold text-foreground outline-none transition-colors placeholder:text-muted-foreground hover:bg-foreground/5 focus:bg-foreground/8 sm:mt-5" />
              <textarea value={draft.role} maxLength={200} rows={2} placeholder={t('One line: what this AI is for')} aria-label={t('Role')} onChange={(e) => change({ role: e.target.value.replace(/\n/g, ' ') })}
                className="w-full resize-none rounded-lg bg-transparent px-2 py-1.5 text-center text-[13px] leading-snug text-muted-foreground outline-none transition-colors placeholder:text-muted-foreground hover:bg-foreground/5 focus:bg-foreground/8 focus:text-foreground" />
            </div>
            <div className="flex h-[380px] min-h-0 min-w-0 flex-col border-t border-[var(--border-subtle)] sm:h-[520px] sm:flex-1 sm:border-l sm:border-t-0">
              <AiLookPanel editing={ai} look={draft} onChange={change} tabsClassName="sm:pr-12 sm:pt-3" />
            </div>
          </div>
          {error && <p role="alert" className="px-5 pb-2 text-[12px] text-[var(--status-danger)]">{error}</p>}
          <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
            {ai && <Button type="button" variant="ghost" className="-ml-2 text-muted-foreground" onClick={() => setAll(true)}>{t('All settings')}</Button>}
            <Button type="button" variant="ghost" className="ml-auto" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" variant="primary" disabled={!draft.name.trim() || save.isPending}>{ai ? t('Save') : t('Next')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
