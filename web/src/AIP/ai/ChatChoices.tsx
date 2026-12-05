'use client';

import { useState } from 'react';
import { ChoiceButtons } from '@/Function/shared/ChoiceButtons';
import type { ChoicesSpec } from './chartSpec';

/**
 * Lightweight inline choices card rendered from a ```choices fenced block
 * in an assistant reply (UND-14). Pressing an option sends its label as the
 * next chat message — no ticket is created and the transcript stays append-only.
 */
export function ChatChoices({
  spec,
  onPick,
}: {
  spec: ChoicesSpec;
  /** Absent while streaming or on historical messages that cannot send. */
  onPick?: (label: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="space-y-2 rounded-lg border border-border/60 bg-card px-3.5 py-2.5">
      {spec.question && (
        <p className="text-[13px] font-medium text-foreground">{spec.question}</p>
      )}
      <ChoiceButtons
        options={spec.options}
        disabled={!onPick || picked !== null}
        selectedLabel={picked}
        onSelect={(label) => {
          setPicked(label);
          onPick?.(label);
        }}
      />
    </div>
  );
}
