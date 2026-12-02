'use client';

import { useRef, useState } from 'react';
import { MoreHorizontal, Plus, Tag } from '@/ui/icons';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { Popover, PopoverTrigger } from '@/ui/popover';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/ui/dialog';
import { MenuShell } from '@/Function/shared/menu';
import { LabelPaletteRows } from '@/Function/shared/LabelPaletteRows';
import { labelColor, paletteHex, useLabelColors } from '@/Function/shared/labelColor';
import { CONTROL } from '@/shared/designTokens';
import { SettingsIsland } from './SettingsControls';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { SpaceSettingsState } from './SpaceSettingsState';
import { useLabelCatalog } from './useLabelCatalog';
import {
  formatElementCount,
  formatLabelCount,
  newLabelProblem,
  normalizeLabelName,
  type SpaceLabelEntry,
} from './labelCatalog';

// Settings › Elements › Labels: one list for the Space. It is the union of
// what Elements carry and what the colour maps know, so a label created here
// ahead of use shows as "Unused" until the first Element picks it up — and an
// Element's free-text label with no colour shows up too, ready to be given one.

const DEFAULT_NEW_LABEL_COLOR = 'grey';

type PendingAction =
  | { kind: 'rename'; entry: SpaceLabelEntry; to: string; merges: boolean }
  | { kind: 'delete'; entry: SpaceLabelEntry };

export function LabelSettings() {
  const { t } = useI18n();
  const { entries, loaded, loading, empty, reach, loadError, error, busy, setColor, rename, remove } = useLabelCatalog();
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [creating, setCreating] = useState(false);
  useLabelColors();
  const canEdit = reach !== 'none';

  const confirmPending = () => {
    if (!pending) return;
    if (pending.kind === 'rename') void rename(pending.entry.name, pending.to);
    else void remove(pending.entry.name);
    setPending(null);
  };

  const unused = entries.filter((e) => e.count === 0).length;
  const description = !loaded
    ? t('Counting…')
    : entries.length === 0
      ? t('No labels yet')
      : entries.length === 1
        ? t('1 label · {unused} unused', { unused })
        : t('{n} labels · {unused} unused', { n: entries.length, unused });

  return (
    <div className="space-y-6">
      <p className="-mt-2 text-[12px] text-muted-foreground">
        {t('Renaming or deleting a label here changes every Element that carries it.')}
      </p>

      {error && (
        <div role="alert" className="text-[12px] text-destructive">{error}</div>
      )}
      <SpaceSettingsState loading={loading} error={loadError} empty={empty} reach={reach} />

      {!empty && (
        <SettingsIsland description={description}>
          <div className="px-5 py-2">
            {entries.map((entry) => (
              <LabelRow
                key={entry.name}
                entry={entry}
                loaded={loaded}
                busy={busy}
                canEdit={canEdit}
                onColor={(colorKey) => void setColor(entry.name, colorKey)}
                onRename={(to) => setPending({ kind: 'rename', entry, to, merges: entries.some((e) => e.name === to) })}
                onDelete={() => setPending({ kind: 'delete', entry })}
              />
            ))}
            {canEdit && (creating ? (
              <NewLabelRow
                entries={entries}
                onCreate={(name, colorKey) => {
                  void setColor(name, colorKey);
                  setCreating(false);
                }}
                onCancel={() => setCreating(false)}
              />
            ) : (
              <div className="flex h-10 items-center">
                <ButtonAppearanceProvider appearance="inline">
                  <Button variant="ghost" size="sm" onClick={() => setCreating(true)}>
                    <Plus size={CONTROL.icon.sm} />
                    {t('New label')}
                  </Button>
                </ButtonAppearanceProvider>
              </div>
            ))}
          </div>
        </SettingsIsland>
      )}

      {pending && (
        <ConfirmLabelDialog action={pending} onDismiss={() => setPending(null)} onConfirm={confirmPending} />
      )}
    </div>
  );
}

/** The colour a label is shown in: the picked one, else one made from its name. */
const entryHex = (entry: SpaceLabelEntry) => (entry.colorKey ? paletteHex(entry.colorKey) : labelColor(entry.name, ''));

function LabelRow({
  entry,
  loaded,
  busy,
  canEdit,
  onColor,
  onRename,
  onDelete,
}: {
  entry: SpaceLabelEntry;
  /** Usage has arrived. Until then counts are unknown and rename / delete wait. */
  loaded: boolean;
  busy: boolean;
  canEdit: boolean;
  onColor: (colorKey: string) => void;
  onRename: (to: string) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.name);
  // Radix hands focus back to the "…" trigger when the menu closes, which
  // would blur the rename field the instant it mounts. Skipped for that one
  // close only.
  const keepFocusOffTriggerRef = useRef(false);

  const submit = () => {
    const to = normalizeLabelName(draft);
    setEditing(false);
    if (to && to !== entry.name) onRename(to);
  };

  const cancel = () => {
    setDraft(entry.name);
    setEditing(false);
  };

  return (
    <div className="-mx-2 flex h-10 items-center gap-2 rounded-md px-2 transition-colors hover:bg-muted/40">
      <ColorSwatch
        label={entry.name}
        hex={entryHex(entry)}
        colorKey={entry.colorKey}
        onPick={canEdit ? onColor : undefined}
      />
      {editing ? (
        <input
          autoFocus
          value={draft}
          aria-label={t('New name for {name}', { name: entry.name })}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={cancel}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancel();
            }
          }}
          className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-2 text-[13px] text-foreground transition-[background-color] focus:bg-[var(--surface-strong)]"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate px-2 text-[13px] text-foreground">{entry.name}</span>
      )}
      <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
        {loaded ? formatLabelCount(entry.count) : '…'}
      </span>
      {/* A label used only where the viewer may not write has nothing for them to rename. */}
      {canEdit && entry.editable && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('Actions for {name}', { name: entry.name })}
              disabled={busy || !loaded}
            >
              <MoreHorizontal size={CONTROL.icon.xs} />
            </Button>
          </DropdownMenuTrigger>
          <MenuShell
            as="dropdown"
            align="end"
            onCloseAutoFocus={(e) => {
              if (keepFocusOffTriggerRef.current) {
                e.preventDefault();
                keepFocusOffTriggerRef.current = false;
              }
            }}
          >
            <DropdownMenuItem
              onSelect={() => {
                keepFocusOffTriggerRef.current = true;
                setDraft(entry.name);
                setEditing(true);
              }}
            >
              {t('Rename')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={onDelete}
              className="text-[var(--status-danger)] focus:text-[var(--status-danger)]"
            >
              {t('Delete')}
            </DropdownMenuItem>
          </MenuShell>
        </DropdownMenu>
      )}
    </div>
  );
}

function NewLabelRow({
  entries,
  onCreate,
  onCancel,
}: {
  entries: SpaceLabelEntry[];
  onCreate: (name: string, colorKey: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [colorKey, setColorKey] = useState(DEFAULT_NEW_LABEL_COLOR);
  const trimmed = normalizeLabelName(name);
  const problem = newLabelProblem(trimmed, entries);

  const submit = () => {
    if (problem) return;
    onCreate(trimmed, colorKey);
  };

  return (
    <div className="flex h-10 items-center gap-2">
      <ColorSwatch
        label={trimmed || t('the new label')}
        hex={paletteHex(colorKey)}
        colorKey={colorKey}
        onPick={setColorKey}
      />
      <input
        autoFocus
        value={name}
        placeholder={t('Label name…')}
        aria-label={t('New label name')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            // First Escape clears a draft, the second closes — typed text
            // never vanishes on a single key.
            if (name) setName('');
            else onCancel();
          }
        }}
        className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-2 text-[13px] text-foreground transition-[background-color] placeholder:text-muted-foreground focus:bg-[var(--surface-strong)]"
      />
      {trimmed && problem && (
        <span className="shrink-0 text-[12px] text-[var(--status-danger)]">{problem}</span>
      )}
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {t('Cancel')}
      </Button>
      <Button variant="secondary" size="sm" onClick={submit} disabled={problem !== null}>
        {t('Create')}
      </Button>
    </div>
  );
}

function ColorSwatch({
  label,
  hex,
  colorKey,
  onPick,
}: {
  label: string;
  hex: string;
  colorKey: string | null;
  /** Absent where the viewer may not change it: the mark alone. */
  onPick?: (colorKey: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const mark = <Tag aria-hidden size={12} className="shrink-0" style={{ color: hex }} />;
  if (!onPick) return <span className="flex size-7 shrink-0 items-center justify-center">{mark}</span>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t('Colour of {name}', { name: label })}>
          {mark}
        </Button>
      </PopoverTrigger>
      <MenuShell align="start">
        <LabelPaletteRows
          selected={colorKey}
          onPick={(key) => {
            onPick(key);
            setOpen(false);
          }}
        />
      </MenuShell>
    </Popover>
  );
}

function ConfirmLabelDialog({
  action,
  onDismiss,
  onConfirm,
}: {
  action: PendingAction;
  onDismiss: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const { name, reachable: n, stays } = action.entry;
  const count = formatElementCount(n);

  const title = action.kind === 'rename' ? t('Rename “{name}”', { name }) : t('Delete “{name}”', { name });
  const body = [
    action.kind === 'rename'
      ? n === 0
        ? t('Its colour is renamed to “{to}”. No Element is changed.', { to: action.to })
        : t('“{from}” becomes “{to}” on {count}.', { from: name, to: action.to, count })
      : n === 0
        ? t('Its colour is removed. No Element is changed.')
        : t('Removes it from {count} and drops its colour. This cannot be undone.', { count }),
    action.kind === 'rename' && action.merges
      ? t('“{name}” already exists. The two merge, and an Element carrying both keeps one.', { name: action.to })
      : null,
    stays ? t('“{name}” stays in the part of this Space you can’t change.', { name }) : null,
  ].filter(Boolean).join(' ');
  const confirmLabel =
    action.kind === 'rename'
      ? n === 0 ? t('Rename') : t('Rename {count}', { count })
      : n === 0 ? t('Delete') : t('Delete from {count}', { count });

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onDismiss(); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" size="md" onClick={onDismiss}>
            {t('Cancel')}
          </Button>
          <Button
            variant={action.kind === 'rename' ? 'primary' : 'danger'}
            size="md"
            onClick={onConfirm}
            autoFocus={action.kind === 'rename'}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
