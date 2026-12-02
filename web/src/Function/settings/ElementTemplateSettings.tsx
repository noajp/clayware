'use client';

import { appDialog } from '@/Function/shared/appDialogStore';

import { statusLabel } from '@/shared/designTokens';
import { useEffect, useMemo, useState } from 'react';
import { MoreHorizontal, Plus, Tag } from '@/ui/icons';
import { createElementTemplate, updateElementTemplate, deleteElementTemplate } from '@/hooks/useSupabase';
import { useSpaceElementTemplates } from '@/hooks/domainData';
import type { Domain, ElementTemplate, ElementStatus, ElementPriority } from '@/types/database';
import { PRIORITY_OPTIONS, STATUS_ORDER } from '@/shared/designTokens';
import { hydrateLabelColors, labelColor, paletteHex, useLabelColors } from '@/Function/shared/labelColor';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/ui/dialog';
import { MenuShell } from '@/Function/shared/menu';
import { InlineField, InlineInput, InlineSelect, InlineTextarea } from '@/Function/shared/InlineField';
import { SettingRow, SettingsIsland } from './SettingsControls';
import { SpaceSettingsState } from './SpaceSettingsState';
import { mergeLabelColors } from './labelCatalog';
import { mergeTemplates, mergeTypes, writeEach, writeProblem, type SpaceTemplate } from './spaceCatalog';
import { useSpaceSettingDomains } from './useSpaceSettingDomains';
import { useI18n } from '@/Function/i18n/I18nProvider';

// Settings > Elements > Templates (el_QLT-029). A saved Element shape of the
// Space, pickable from QuickAddElementPopup so a new Element can start from
// something other than "whatever the group I opened it from happened to have."

export function ElementTemplateSettings() {
  const { t } = useI18n();
  const { domains, ids, writable, reach, loading: domainsLoading, error: domainsError } = useSpaceSettingDomains();
  const { templates: rows, loading, error: rowsError } = useSpaceElementTemplates(ids);
  const templates = useMemo(() => mergeTemplates(rows, ids), [rows, ids]);
  const [editing, setEditing] = useState<SpaceTemplate | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canEdit = reach !== 'none';
  useLabelColors();
  // Chips drawn elsewhere read the same in-memory colours; a Domain not
  // touched yet this session would otherwise draw its labels uncoloured.
  useEffect(() => {
    for (const d of domains) hydrateLabelColors(d.id, d.label_colors ?? {});
  }, [domains]);

  const mayWrite = (row: ElementTemplate) => writable.some((d) => d.id === row.domain_id);

  const handleDelete = async (entry: SpaceTemplate) => {
    if (!await appDialog.confirm(t('Delete the "{name}" template? This cannot be undone.', { name: entry.template.name }))) return;
    setBusyId(entry.template.id);
    setError(null);
    const result = await writeEach(entry.rows.filter(mayWrite), (row) => deleteElementTemplate(row.id));
    setBusyId(null);
    setError(writeProblem(result));
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-[12px] text-muted-foreground -mt-2">
        {t('A saved Element shape, offered as a starting point from the “+” new-Element popup.')}
      </p>
      <SpaceSettingsState loading={domainsLoading} error={domainsError ?? rowsError} empty={domains.length === 0} reach={reach} />
      {domains.length > 0 && (
        <SettingsIsland
          description={loading ? t('Loading…') : templates.length === 0 ? t('No templates yet') : templates.length === 1 ? t('1 template') : t('{n} templates', { n: templates.length })}
        >
          {templates.map((entry) => {
            const tpl = entry.template;
            return (
              <SettingRow
                key={tpl.id}
                label={tpl.name}
                desc={[tpl.type, tpl.status ? t(statusLabel(tpl.status)) : null, tpl.priority ? t(PRIORITY_OPTIONS.find((p) => p.value === tpl.priority)?.label ?? tpl.priority) : null].filter(Boolean).join(' · ') || undefined}
              >
                {entry.rows.some(mayWrite) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={t('Actions for {name}', { name: tpl.name })} disabled={busyId === tpl.id}>
                        <MoreHorizontal size={14} />
                      </Button>
                    </DropdownMenuTrigger>
                    <MenuShell as="dropdown" align="end">
                      <DropdownMenuItem onSelect={() => setEditing(entry)}>{t('Edit')}</DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => void handleDelete(entry)}
                        className="text-[var(--status-danger)] focus:text-[var(--status-danger)]"
                      >
                        {t('Delete')}
                      </DropdownMenuItem>
                    </MenuShell>
                  </DropdownMenu>
                )}
              </SettingRow>
            );
          })}
          {canEdit && (
            <div className="flex h-10 items-center px-5">
              <ButtonAppearanceProvider appearance="inline">
                <Button variant="ghost" size="sm" onClick={() => setEditing('new')}>
                  <Plus size={14} />
                  {t('New template')}
                </Button>
              </ButtonAppearanceProvider>
            </div>
          )}
          {error && <div role="alert" className="px-5 py-2 text-[11px] text-destructive">{error}</div>}
        </SettingsIsland>
      )}
      {editing && (
        <TemplateDialog
          domains={domains}
          writable={writable}
          rows={rows}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(problem) => { setEditing(null); setError(problem); }}
        />
      )}
    </div>
  );
}

interface TemplateForm {
  name: string;
  type: string;
  status: ElementStatus | '';
  priority: ElementPriority | '';
  labels: Set<string>;
  description: string;
  estimatedHours: string;
}

function formOf(t: ElementTemplate | null): TemplateForm {
  return {
    name: t?.name ?? '',
    type: t?.type ?? '',
    status: t?.status ?? '',
    priority: t?.priority ?? '',
    labels: new Set(t?.labels ?? []),
    description: t?.description ?? '',
    estimatedHours: t?.estimated_hours != null ? String(t.estimated_hours) : '',
  };
}

function TemplateDialog({
  domains, writable, rows, entry, onClose, onSaved,
}: {
  domains: readonly Domain[];
  writable: readonly Domain[];
  rows: readonly ElementTemplate[];
  entry: SpaceTemplate | null;
  onClose: () => void;
  /** Saved, in full or (with what to say) in part. */
  onSaved: (problem: string | null) => void;
}) {
  const { t } = useI18n();
  const template = entry?.template ?? null;
  const [form, setForm] = useState<TemplateForm>(() => formOf(template));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const types = useMemo(() => mergeTypes(domains, 'element'), [domains]);
  const colors = useMemo(() => mergeLabelColors(domains.map((d) => d.label_colors ?? {})), [domains]);
  // The labels it already carries stay on offer, so they can be taken off.
  const labelOptions = useMemo(
    () => [...new Set([...Object.keys(colors), ...(template?.labels ?? [])])],
    [colors, template],
  );

  const toggleLabel = (name: string) => {
    setForm((f) => {
      const next = new Set(f.labels);
      if (next.has(name)) next.delete(name); else next.add(name);
      return { ...f, labels: next };
    });
  };

  const submit = async () => {
    const name = form.name.trim();
    if (!name) { setError(t('Give the template a name.')); return; }
    const hours = form.estimatedHours.trim();
    // Plain decimal digits only — `Number()` alone would also accept
    // scientific notation ("1e3") and other input that reads as a typo
    // rather than a considered estimate.
    if (hours !== '' && !/^\d+(\.\d+)?$/.test(hours)) {
      setError(t('Estimated hours must be a positive number.'));
      return;
    }
    const estimated_hours = hours === '' ? null : Number(hours);
    setSaving(true);
    setError(null);
    const payload = {
      name,
      type: form.type || null,
      status: form.status || null,
      priority: form.priority || null,
      labels: Array.from(form.labels),
      description: form.description.trim() || null,
      estimated_hours,
    };
    // Changed where it is stored, and added where the Space's other rows have
    // none of this name, so the template is the same everywhere.
    const name0 = (template?.name ?? name).trim().toLowerCase();
    const targets = writable.flatMap((d): { domainId: string; row: ElementTemplate | null }[] => {
      const mine = entry?.rows.filter((r) => r.domain_id === d.id) ?? [];
      if (mine.length > 0) return mine.map((row) => ({ domainId: d.id, row }));
      if (entry && rows.some((r) => r.domain_id === d.id && r.name.trim().toLowerCase() === name0)) return [];
      return [{ domainId: d.id, row: null }];
    });
    const result = await writeEach(targets, ({ domainId, row }) =>
      row ? updateElementTemplate(row.id, payload) : createElementTemplate({ domain_id: domainId, ...payload }));
    const problem = writeProblem(result);
    // Saved in part, the dialog would add a second copy on another try: it
    // closes and the page says what was left.
    if (problem && result.saved.length === 0) { setError(problem); setSaving(false); } else onSaved(problem);
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{template ? t('Edit template') : t('New template')}</DialogTitle>
          <DialogDescription>{t('Blank fields are left unset on the created Element.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <InlineField label={t('Name')}>
            <InlineInput
              autoFocus
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder={t('e.g. Bug report')}
            />
          </InlineField>

          <div className="grid grid-cols-3 gap-2">
            <InlineField label={t('Type')}>
              <InlineSelect
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}
              >
                <option value="">—</option>
                {types.map((type) => <option key={type.name} value={type.name}>{type.name}</option>)}
              </InlineSelect>
            </InlineField>
            <InlineField label={t('Status')}>
              <InlineSelect
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as ElementStatus | '' }))}
              >
                <option value="">—</option>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{t(statusLabel(s))}</option>)}
              </InlineSelect>
            </InlineField>
            <InlineField label={t('Priority')}>
              <InlineSelect
                value={form.priority}
                onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as ElementPriority | '' }))}
              >
                <option value="">—</option>
                {PRIORITY_OPTIONS.map((p) => <option key={p.value} value={p.value}>{t(p.label)}</option>)}
              </InlineSelect>
            </InlineField>
          </div>

          {labelOptions.length > 0 && (
            <InlineField label={t('Labels')}>
              <div className="flex flex-wrap gap-1.5">
                {labelOptions.map((name) => {
                  const on = form.labels.has(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleLabel(name)}
                      className={`inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-[12px] transition-colors ${
                        on ? 'bg-[var(--accent-subtle)] text-foreground' : 'bg-[var(--surface-muted)] text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Tag aria-hidden size={10} className="shrink-0" style={{ color: colors[name] ? paletteHex(colors[name]) : labelColor(name, '') }} />
                      {name}
                    </button>
                  );
                })}
              </div>
            </InlineField>
          )}

          <InlineField label={t('Description')}>
            <InlineTextarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              rows={3}
              placeholder={t('Prefilled into the Element on create')}
            />
          </InlineField>

          <InlineField label={t('Estimated hours')} hint={t('Applied to the Element directly after creation')}>
            <InlineInput
              type="number"
              inputMode="decimal"
              min={0}
              value={form.estimatedHours}
              onChange={(e) => setForm((f) => ({ ...f, estimatedHours: e.target.value }))}
              placeholder="—"
              className="w-24"
            />
          </InlineField>

          {error && <div className="text-[12px] text-[var(--status-danger)]">{error}</div>}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="md" onClick={onClose}>{t('Cancel')}</Button>
          <Button variant="primary" size="md" onClick={() => void submit()} disabled={saving}>
            {template ? t('Save') : t('Create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
