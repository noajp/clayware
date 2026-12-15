'use client';

// Inline rename field used by Folder, Section and Page rows. Enter commits,
// Esc cancels, blur commits. Guards the IME-confirm Enter (isComposing) so a
// Japanese conversion-commit doesn't submit the rename early.
export function RenameInput({
  initial,
  onCommit,
  onCancel,
  className = '',
}: {
  initial: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
  className?: string;
}) {
  return (
    <input
      autoFocus
      defaultValue={initial}
      onClick={(e) => e.stopPropagation()}
      // Select it all with the caret at the start, so a long name shows from its first word.
      onFocus={(e) => { const el = e.currentTarget; el.setSelectionRange(0, el.value.length, 'backward'); el.scrollLeft = 0; }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onCommit(e.currentTarget.value.trim());
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
      }}
      onBlur={(e) => onCommit(e.currentTarget.value.trim())}
      className={`no-focus-ring outline-none border-0 p-0 ${className}`}
    />
  );
}
