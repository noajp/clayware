'use client';

import { QuestionTicketCard } from '@/AIP/ai/QuestionTicketCard';

// Thin Inbox wrapper over the shared QuestionTicketCard (CUX-05 / B12).
export function QuestionTicketInboxCard({ ticketId, onAnswered, nextWaiting, onWork }: {
  ticketId: string;
  /** The Element this question rests, once the ticket is read (null when
   *  it rests none): the Inbox shows that work beside the question. */
  onWork?: (elementId: string | null) => void;
  /** The answer landed: the Inbox re-reads what still waits. */
  onAnswered?: () => void;
  /** The other questions still waiting, once this one is answered. */
  nextWaiting?: { count: number; open: () => void } | null;
}) {
  return (
    <QuestionTicketCard
      ticketId={ticketId}
      variant="inbox"
      onAnswered={onAnswered}
      nextWaiting={nextWaiting}
      onWork={onWork}
    />
  );
}
