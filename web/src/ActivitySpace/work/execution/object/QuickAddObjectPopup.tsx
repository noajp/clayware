'use client';

import { QUICK_CREATE } from '@/shared/designTokens';
import { quickCreatePillClass as pillClass } from '@/Function/shared/QuickCreatePopup';
import { QuickCreateField, QuickCreateFrame } from '@/Function/shared/QuickCreateFrame';
import { ArtifactsPill, PortfoliosPill } from '@/ActivitySpace/work/strategy/createPills';

import { useEffect, useRef, useState } from 'react';
import { isCommitEnter, isSubmitChord, useEscapeLayer } from '@/Function/shared/keyboard';
import { CalendarIcon, ChevronDown, User as UserIcon } from '@/ui/icons';
import { WorkerAvatar, type WorkerAvatarSubject } from '@/Function/shared/WorkerAvatar';
import { ObjectIcon as BoxIcon } from '@/Function/shared/conceptIcons';
import { DatePopover } from '@/Function/shared/date';
import { useI18n } from '@/Function/i18n/I18nProvider';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  MenuCheck,
} from '@/ui/dropdown-menu';
import { ModelKeyRow } from '@/Function/team/ModelKeyRow';
import { MenuIcon } from '@/ui/icons/MenuIcon';

// One Object, with its initial fields.
export interface NewObjectInput {
  name: string;
  description?: string | null;
  type?: string | null;
  leadWorkerId?: string | null;
  dueDate?: string | null;       // 'YYYY-MM-DD'
  /** The Portfolios it goes in. */
  portfolioIds?: string[];
  /** The Artifacts placed on it, as `artifactKey`s. */
  artifactKeys?: string[];
}

interface QuickAddObjectPopupProps {
  open: boolean;
  contextLabel?: string;
  hint?: string;
  onClose: () => void;
  onSubmit: (input: NewObjectInput) => void | Promise<void>;
  /** Workers for the Lead pill picker. */
  workers?: (WorkerAvatarSubject & { id: string; name: string })[];
  /** Whether an AI Worker still needs its model's API key (useModelKeyCheck); such a
   *  Worker is listed but sends to the key's settings. Absent: none does. */
  keyMissing?: (worker: WorkerAvatarSubject) => boolean;
  /** Object-type catalog (the Space's) for the Type pill. */
  types?: string[];
  /** The Portfolio it was asked for from. */
  defaultPortfolioId?: string | null;
}

/**
 * A new Object's create card: one Object at a time (no multi-paste — an
 * Object's identity matters too much for batch creation).
 */
const NO_KEY_MISSING = () => false;

export function QuickAddObjectPopup({
  open,
  contextLabel,
  hint,
  onClose,
  onSubmit,
  workers = [],
  keyMissing = NO_KEY_MISSING,
  types = [],
  defaultPortfolioId = null,
}: QuickAddObjectPopupProps) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [leadId, setLeadId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [portfolioIds, setPortfolioIds] = useState<Set<string>>(new Set());
  const [artifactKeys, setArtifactKeys] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // Exclusive menu open state — opening one pill closes the others (matches
  // QuickAddElementPopup; Radix doesn't close adjacent dropdowns by default
  // when they're nested in the same popup container).
  type MenuId = 'type' | 'lead';
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const menuProps = (id: MenuId) => ({
    open: openMenu === id,
    onOpenChange: (next: boolean) => setOpenMenu(next ? id : null),
  });
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setDescription('');
    setType(null);
    setLeadId(null);
    setDueDate(null);
    setPortfolioIds(new Set(defaultPortfolioId ? [defaultPortfolioId] : []));
    setArtifactKeys(new Set());
    setError(null);
    const t = setTimeout(() => taRef.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open, defaultPortfolioId]);

  // Close on Esc — as a layer, so a picker opened from inside the popup takes
  // the key first and the popup gets the next one.
  useEscapeLayer(open, onClose);

  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0 && !busy;

  if (!open) return null;

  const handleSubmit = async () => {
    if (!canSubmit || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim() || null,
        type,
        leadWorkerId: leadId,
        dueDate,
        portfolioIds: [...portfolioIds],
        artifactKeys: [...artifactKeys],
      });
      onClose();
    } catch (e) {
      console.error('QuickAddObject submit failed:', e);
      setError(e instanceof Error ? e.message : t('Failed to create Object. Please try again.'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const leadWorker = leadId ? workers.find((w) => w.id === leadId) ?? null : null;

  return (
    <QuickCreateFrame ariaLabel={t('Quick add Object')} icon={<BoxIcon size={12} />} title={contextLabel ?? t('New Object')}
      error={error} footer={hint} submitLabel={busy ? t('Creating…') : t('Create')} submitDisabled={!canSubmit}
      onSubmit={() => void handleSubmit()} onClose={onClose}>
        <QuickCreateField kind="title" inputRef={taRef} value={name} onChange={setName}
          label={t('Object name')} placeholder={t('Object name…')}
          onKeyDown={(e) => {
            if (isCommitEnter(e) || isSubmitChord(e)) { e.preventDefault(); void handleSubmit(); }
          }} />
        <QuickCreateField kind="description" value={description} onChange={setDescription}
          label={t('Description')} placeholder={t('Add description…')}
          onKeyDown={(e) => {
            if (isSubmitChord(e)) { e.preventDefault(); void handleSubmit(); }
          }} />

        {/* Pill row — Type / Lead / Due date / Portfolios / Artifacts */}
        <div className={QUICK_CREATE.properties}>
          {/* Type — only when the Space has Object types.
              Iconless on purpose: Type is structural, not a label/tag, so the
              previous lucide Tag icon misread as "this is a Label". */}
          {types.length > 0 && (
            <DropdownMenu {...menuProps('type')}>
              <DropdownMenuTrigger asChild>
                <button type="button" className={pillClass(!!type)}>
                  <span>{type ?? t('Type')}</span>
                  <ChevronDown size={10} className="opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuLabel>{t('Type')}</DropdownMenuLabel>
                {types.map((t) => (
                  <DropdownMenuItem key={t} onSelect={() => setType(t)}>
                    <span className="flex-1 truncate">{t}</span>
                    {type === t && <MenuCheck />}
                  </DropdownMenuItem>
                ))}
                {type && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setType(null)}><MenuIcon name="clear" />{t('Clear')}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {/* Lead — single-select Worker */}
          {workers.length > 0 && (
            <DropdownMenu {...menuProps('lead')}>
              <DropdownMenuTrigger asChild>
                <button type="button" className={pillClass(!!leadWorker)}>
                  {leadWorker ? <WorkerAvatar worker={leadWorker} size={14} /> : <UserIcon size={12} className="text-muted-foreground" />}
                  <span>{leadWorker?.name ?? t('Object lead')}</span>
                  <ChevronDown size={10} className="opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-[260px] overflow-y-auto">
                <DropdownMenuLabel>{t('Object lead')}</DropdownMenuLabel>
                {workers.map((w) => leadId !== w.id && keyMissing(w) ? <ModelKeyRow key={w.id} worker={w} /> : (
                  <DropdownMenuItem key={w.id} onSelect={() => setLeadId(w.id)}>
                    <WorkerAvatar worker={w} size={16} />
                    <span className="flex-1 truncate">{w.name}</span>
                    {leadId === w.id && <MenuCheck />}
                  </DropdownMenuItem>
                ))}
                {leadWorker && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setLeadId(null)}><MenuIcon name="clear" />{t('Clear')}</DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {/* Due date — the app's calendar behind the same pill chip the Type
              and Lead pills use, so all three open the same kind of surface. */}
          <DatePopover value={dueDate} onChange={setDueDate}>
            <button type="button" className={pillClass(!!dueDate)} aria-label={t('Due date')}>
              <CalendarIcon size={12} className="text-muted-foreground" />
              <span>{dueDate ?? t('Due date')}</span>
              <ChevronDown size={10} className="opacity-60" />
            </button>
          </DatePopover>
          <PortfoliosPill selected={portfolioIds} onChange={setPortfolioIds} />
          <ArtifactsPill selected={artifactKeys} onChange={setArtifactKeys} />
        </div>
    </QuickCreateFrame>
  );
}
