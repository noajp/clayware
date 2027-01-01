'use client';

import { useState } from 'react';
import { FIELD } from '@/shared/designTokens';
import { formatError } from '@/Function/shared/formatError';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { SelectControl, SettingRow, SettingsIsland, ToggleRow } from './SettingsControls';
import { saveSpaceAiBudget, saveSpaceLogSettings, useSpaceAiUsage } from '@/hooks/aiUsageData';
import {
  computeAiBudgetMeter,
  LOG_RETENTION_OPTIONS,
  LOG_VERBOSITY_OPTIONS,
  parseBudgetInput,
  type LogRetentionDays,
  type LogVerbosity,
} from './aiUsageModel';

/**
 * Settings › Space › AI usage & logs (EVO-12).
 *
 * Displays this month's Space-wide AI spend (`agent_runs.cost_usd`),
 * lets Space owners edit the Space monthly AI budget (`set_space_ai_budget`),
 * and exposes the existing run-event log controls (`set_space_log_settings`).
 * Clearly distinguishes Heartbeat's monthly cap as a sub-cap within this total.
 */
export function AiUsageSettings({ spaceId, isOwner }: { spaceId: string; isOwner: boolean }) {
  const { t } = useI18n();
  const { settings, monthSpent, loading, error, refetch } = useSpaceAiUsage(spaceId);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (loading || !settings) {
    return (
      <SettingsIsland title={t('AI usage & logs')}>
        <p className="px-5 py-3.5 text-[12px] text-muted-foreground">
          {error ? t("Couldn't load AI usage settings: {error}", { error: error.message }) : t('Loading…')}
        </p>
      </SettingsIsland>
    );
  }

  const meter = computeAiBudgetMeter(monthSpent, settings.monthlyBudgetUsd);
  const inputCls = `w-24 px-2 py-1 text-[13px] disabled:opacity-50 ${FIELD.base} bg-transparent text-foreground`;

  const saveBudget = async (raw: string) => {
    if (!isOwner || saving) return;
    const parsed = parseBudgetInput(raw);
    if (parsed === null || parsed === settings.monthlyBudgetUsd) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveSpaceAiBudget(spaceId, parsed);
      await refetch();
    } catch (e) {
      setSaveError(formatError(e));
    } finally {
      setSaving(false);
    }
  };

  const saveLogs = async (next: { verbosity: LogVerbosity; retentionDays: LogRetentionDays; summaryNotify: boolean }) => {
    if (!isOwner || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveSpaceLogSettings(spaceId, next);
      await refetch();
    } catch (e) {
      setSaveError(formatError(e));
    } finally {
      setSaving(false);
    }
  };

  const verbosityLabel = (v: LogVerbosity) => (v === 'detailed' ? t('Detailed') : t('Standard'));
  const retentionLabel = (d: LogRetentionDays) => {
    if (d === 30) return t('30 days');
    if (d === 90) return t('90 days');
    if (d === 180) return t('180 days');
    return t('365 days');
  };

  const barColorClass = meter.exceeded
    ? 'bg-[var(--status-danger)]'
    : meter.warning
      ? 'bg-[var(--status-warning)]'
      : 'bg-primary';

  const spendCaption = [
    t('{spent} of {budget} ({percent}%)', {
      spent: meter.spentLabel,
      budget: meter.budgetLabel,
      percent: meter.percent,
    }),
    meter.exceeded
      ? t('Monthly AI budget reached. New runs may pause until the next month or until the budget is raised.')
      : meter.warning
        ? t('Approaching this Space’s monthly AI budget.')
        : null,
  ].filter(Boolean).join(' ');

  return (
    <SettingsIsland
      title={t('AI usage & logs')}
      description={t('Space-wide monthly AI budget and audit log settings. Heartbeat’s monthly cap is a sub-cap inside this Space budget.')}
    >
      {saveError && (
        <p role="alert" className="px-5 py-3 text-[12px] text-[var(--status-danger)]">
          {t("Couldn't save AI usage settings: {error}", { error: saveError })}
        </p>
      )}

      <SettingRow
        label={t('Spent this month')}
        desc={t('Total agent run cost recorded in this Space since the start of the month.')}
        caption={spendCaption}
      >
        <div className="flex w-36 flex-col items-end gap-1.5">
          <span className="text-[13px] font-medium tabular-nums text-foreground">{meter.spentLabel}</span>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-strong)]" role="progressbar" aria-valuenow={meter.barPercent} aria-valuemin={0} aria-valuemax={100}>
            <div className={`h-full rounded-full transition-all ${barColorClass}`} style={{ width: `${meter.barPercent}%` }} />
          </div>
        </div>
      </SettingRow>

      <SettingRow
        label={t('Monthly AI budget (USD)')}
        desc={t('Ceiling for all AI runs in this Space. Heartbeat’s monthly cap ({cap}) is counted inside this total.', { cap: `$${settings.heartbeatBudgetUsd.toFixed(2)}` })}
        caption={!isOwner
          ? t('Only Space owners can change AI usage and log settings.')
          : undefined}
        saving={saving}
      >
        <input
          key={settings.monthlyBudgetUsd}
          type="number"
          min={0}
          step="1"
          defaultValue={settings.monthlyBudgetUsd}
          disabled={!isOwner || saving}
          aria-label={t('Monthly AI budget (USD)')}
          className={inputCls}
          onBlur={(e) => void saveBudget(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </SettingRow>

      <SettingRow
        label={t('Log verbosity')}
        desc={t('Controls how much detail the Agent records in run events.')}
      >
        <SelectControl
          value={verbosityLabel(settings.logVerbosity)}
          options={LOG_VERBOSITY_OPTIONS.map(verbosityLabel)}
          disabled={!isOwner || saving}
          onChange={(label) => {
            const next = LOG_VERBOSITY_OPTIONS.find((v) => verbosityLabel(v) === label);
            if (next && next !== settings.logVerbosity) {
              void saveLogs({ verbosity: next, retentionDays: settings.logRetentionDays, summaryNotify: settings.logSummaryNotify });
            }
          }}
        />
      </SettingRow>

      <SettingRow
        label={t('Log retention')}
        desc={t('How long run event logs are kept for this Space.')}
      >
        <SelectControl
          value={retentionLabel(settings.logRetentionDays)}
          options={LOG_RETENTION_OPTIONS.map(retentionLabel)}
          disabled={!isOwner || saving}
          onChange={(label) => {
            const next = LOG_RETENTION_OPTIONS.find((d) => retentionLabel(d) === label);
            if (next && next !== settings.logRetentionDays) {
              void saveLogs({ verbosity: settings.logVerbosity, retentionDays: next, summaryNotify: settings.logSummaryNotify });
            }
          }}
        />
      </SettingRow>

      <ToggleRow
        label={t('Run summary notifications')}
        desc={t('Notify when a run finishes with a short summary.')}
        value={settings.logSummaryNotify}
        disabled={!isOwner || saving}
        onChange={(v) => void saveLogs({ verbosity: settings.logVerbosity, retentionDays: settings.logRetentionDays, summaryNotify: v })}
      />
    </SettingsIsland>
  );
}
