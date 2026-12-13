'use client';

/**
 * RailRow — the right-rail property row used inside RailCard.
 *
 * Single source of truth so the Element, Object and Portfolio "Properties"
 * islands stay visually identical. Layout:
 *
 *   [ icon  name (12px muted) ][ value (13px, text, truncates) ]
 *
 * The icon names the property, not its value: it sits with the name, and
 * the value is words. The icon slot is 16px and draws its glyph an eighth
 * larger, as the sidebar's does. A row continuing the one above passes
 * `name=""` and keeps the name column empty.
 *
 * A set value is foreground and an unset one is muted, so the rail can be
 * read for what is filled in without reading the words.
 *
 * Used as a wrapper inside <RailCard>'s body, where each row is either
 * a plain display row or a `<button>` that opens an inline picker — the
 * caller decides; this component only renders the row chrome.
 */
export function RailRow({
  icon,
  name,
  label,
  placeholder = false,
  dense = false,
}: {
  /** The property's mark, drawn before its name. */
  icon?: React.ReactNode;
  name?: string;
  label: React.ReactNode;
  /** Render the label in the muted "click to fill" colour. */
  placeholder?: boolean;
  /** Tighter vertical padding — used to pack the built-in property rows so a
   *  section divider below them gets more breathing room. */
  dense?: boolean;
}) {
  const hasName = name !== undefined;
  return (
    <div
      className={`grid items-center gap-2 px-2 ${hasName ? 'grid-cols-[112px_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'} ${dense ? 'h-[30px]' : 'min-h-[30px] py-1'} rounded-[5px] transition-colors hover:bg-[var(--surface-strong)]/60 text-[13px] font-normal leading-5 ${
        placeholder ? 'text-muted-foreground' : 'text-foreground'
      }`}
    >
      {hasName && (
        <span className="flex min-w-0 items-center gap-1.5 text-left text-[12px] text-[var(--text-tertiary)]">
          {name && icon && (
            <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
          )}
          <span className="truncate">{name}</span>
        </span>
      )}
      <span className="min-w-0 truncate text-left">{label}</span>
    </div>
  );
}
