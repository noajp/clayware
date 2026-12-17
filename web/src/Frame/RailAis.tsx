'use client';

import { useState } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { useCopilotConversation } from '@/AIP/ai/CopilotProvider';
import { AiFace, AiMakeDialog } from '@/AIP/ai/AiCreator';
import { useAiDefinitions } from '@/AIP/ai/aiCreatorData';
import { aiIdForSession, chatsByAi } from '@/AIP/ai/aiCreatorModel';
import { RailPlus } from '@/ui/icons';
import { RailTip } from '@/Frame/RailTip';

// The AIs on the rail: a face each, and + to make one. Pressing a
// face enters Chat as that AI — its newest kept conversation, or a
// fresh one already picked as it (CopilotProvider.openAiChat holds
// the pick across the arrival, so the Main chat never overwrites
// it). Before the AI tables land there are no faces and no +, never
// a button that does nothing. A turn in flight is never cut.

export function RailAis({ onEnterChat, cell, cellTone, icon }: {
  onEnterChat: () => void;
  cell: string;
  cellTone: (on: boolean) => string;
  icon: number;
}) {
  const { t } = useI18n();
  const { ais } = useAiDefinitions();
  const { library, sessionId, draftAiId, streaming, stopping, pendingApproval, openAiChat } = useCopilotConversation();
  const [making, setMaking] = useState(false);
  if (!ais.length) return null;
  const busy = streaming || stopping || !!pendingApproval;
  const current = sessionId
    ? aiIdForSession(library.sessions.find((s) => s.id === sessionId)?.current_ai_definition_id, ais)
    : draftAiId;
  const chats = chatsByAi(library.sessions.filter((s) => !s.is_main), ais);
  const enter = (aiId: string, kept: string | null) => {
    openAiChat(aiId, kept);
    onEnterChat();
  };
  return (
    <>
      <div aria-hidden className="my-1.5 h-px w-6 shrink-0 bg-[var(--border-default)]" />
      {ais.map((ai) => (
        <RailTip key={ai.id} label={ai.role ? `${ai.name} — ${ai.role}` : ai.name}>
          <button type="button" disabled={busy}
            aria-label={ai.name} aria-current={current === ai.id ? 'page' : undefined}
            onClick={() => enter(ai.id, chats.get(ai.id)?.[0]?.id ?? null)}
            className={`relative ${cell} ${cellTone(current === ai.id)} disabled:opacity-60`}>
            <AiFace name={ai.name} avatarUrl={ai.avatarUrl} avatarColor={ai.avatarColor} size={26} />
          </button>
        </RailTip>
      ))}
      <RailTip label={t('Make an AI')}>
        <button type="button" disabled={busy} onClick={() => setMaking(true)}
          aria-label={t('Make an AI')}
          className={`${cell} ${cellTone(false)} disabled:opacity-60`}>
          <RailPlus size={icon} />
        </button>
      </RailTip>
      {making && (
        <AiMakeDialog onClose={() => setMaking(false)}
          onSaved={(id) => { setMaking(false); enter(id, null); }} />
      )}
    </>
  );
}
