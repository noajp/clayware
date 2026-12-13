'use client';

import { useCallback, useRef, useState } from 'react';
import { mergeSpaceSetting, useSpaceSettings } from '@/hooks/spaceSettingsData';
import { getQueryClient } from '@/lib/queryClient';
import type { RiskThresholds } from '@/types/database';
import { RISK_THRESHOLD_DEFAULTS, RISK_THRESHOLD_MAX } from '@/Function/strategy/initiativeRiskModel';
import { SettingRow, SettingsIsland } from '@/Function/settings/SettingsControls';
import { SpaceSettingsState } from '@/Function/settings/SpaceSettingsState';
import { settingsErrorMessage } from '@/Function/settings/spaceCatalog';
import { useI18n } from '@/Function/i18n/I18nProvider';

// Settings > Portfolio — the SLA's one home (Elements points here). An SLA
// here is not another due date — it is the threshold policy the Portfolio
// cross-section (initiativeRiskModel) judges the Space's work by: how close a
// date has to be before unstarted work is "due soon", how long in-flight work
// may go without a progress comment before it is "stalled", how long an Object
// with open, unstarted work may sit before it is "idle". Blank = the model's
// default, shown as the placeholder.

type ThresholdKey = keyof RiskThresholds;

const FIELDS: { key: ThresholdKey; label: string; hint: string; unit: string }[] = [
  {
    key: 'due_soon_days',
    label: 'Due soon',
    hint: 'Days before a due date that unstarted work starts counting as due soon',
    unit: 'days',
  },
  {
    key: 'stall_minutes',
    label: 'Stalled after',
    hint: 'Minutes without a progress comment before in-progress work counts as stalled',
    unit: 'min',
  },
  {
    key: 'idle_hours',
    label: 'Idle after',
    hint: 'Hours of silence before an Object with open, unstarted work counts as idle',
    unit: 'hours',
  },
];

export function SlaSettings() {
  const { t } = useI18n();
  const { spaceId, settings, canEdit, loading, error: loadError } = useSpaceSettings();
  const stored = settings.risk_thresholds;

  // Optimistic values on top of the stored ones, keyed by field. When the
  // stored ones change (a refetch), the ones not mid-save are dropped
  // so a stale copy can't shadow a newer value — done during render, not in an
  // effect, per React's "adjust state when a prop changes" pattern.
  const [overrides, setOverrides] = useState<Partial<Record<ThresholdKey, number | null>>>({});
  // Keyed by field: a save in flight for one must not disable its siblings,
  // or Tab drops focus off the form (a browser can't land native Tab-focus on
  // an element that becomes `disabled` between blur and focus).
  const [pending, setPending] = useState<Set<ThresholdKey>>(new Set());
  const [seenStored, setSeenStored] = useState(stored);
  if (seenStored !== stored) {
    setSeenStored(stored);
    setOverrides((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([key]) => pending.has(key as ThresholdKey))));
  }
  const [error, setError] = useState<string | null>(null);
  // One write chain, so two saves of one field land in order.
  const chain = useRef<Promise<void>>(Promise.resolve());

  const valueOf = (key: ThresholdKey): number | undefined => {
    const override = overrides[key];
    return override === undefined ? stored[key] : override ?? undefined;
  };

  const save = useCallback((key: ThresholdKey, before: number | undefined, value: number | undefined) => {
    if (before === value) return;
    setOverrides((prev) => ({ ...prev, [key]: value ?? null }));
    setError(null);
    setPending((prev) => new Set(prev).add(key));
    chain.current = chain.current.then(async () => {
      let failed: unknown = null;
      try {
        if (spaceId) await mergeSpaceSetting(spaceId, 'risk_thresholds', value === undefined ? { remove: [key] } : { set: { [key]: value } });
      } catch (e) {
        failed = e;
      }
      // useInitiativeRisk's queryKey doesn't depend on risk_thresholds, so a
      // mounted InitiativeRiskWidget would otherwise not see the new ones.
      void getQueryClient().invalidateQueries({ queryKey: ['initiativeRisk'] });
      if (failed) {
        // A failed save must not keep the optimistic value: what is stored shows.
        setOverrides((prev) => { const next = { ...prev }; delete next[key]; return next; });
        setError(settingsErrorMessage(failed));
      }
      setPending((prev) => { const next = new Set(prev); next.delete(key); return next; });
    });
  }, [spaceId]);

  return (
    <div className="space-y-6">
      <p className="text-[12px] text-muted-foreground -mt-2">
        {t('How the Portfolio cross-section judges the work. Leave a field blank to use the default shown. Changes take effect the next time a Portfolio’s risk is computed.')}
      </p>
      <SpaceSettingsState loading={loading} error={loadError} canEdit={canEdit} />
      {!loading && !loadError && (
        <SettingsIsland>
          {FIELDS.map((f) => {
            const value = valueOf(f.key);
            return (
              <SettingRow key={f.key} label={t(f.label)} desc={t(f.hint)}>
                <ThresholdInput
                  label={`${t(f.label)}, ${t(f.unit)}`}
                  // Remount whenever the saved value changes (commit, rollback,
                  // refetch), so the draft is always seeded from the truth and
                  // never goes stale on a same-key prop change.
                  key={`${f.key}:${value ?? ''}`}
                  value={value}
                  placeholder={RISK_THRESHOLD_DEFAULTS[f.key]}
                  max={RISK_THRESHOLD_MAX[f.key]}
                  unit={t(f.unit)}
                  disabled={!canEdit || pending.has(f.key)}
                  onCommit={(v) => save(f.key, value, v)}
                />
              </SettingRow>
            );
          })}
          {error && <div role="alert" className="px-5 py-2 text-[11px] text-destructive">{error}</div>}
        </SettingsIsland>
      )}
    </div>
  );
}

// A number field that commits on blur / Enter and cancels on Escape. Empty
// commits `undefined` (= use the default). Anything that isn't a plain
// positive whole number — including scientific notation like "1e3", which
// `Number()` happily parses to 1000 — or that exceeds `max` is refused and
// the field snaps back to the saved value, so neither a typo nor an
// accidental extra zero can reach the model as a threshold.
const PLAIN_DIGITS = /^\d+$/;

function ThresholdInput({
  label, value, placeholder, max, unit, disabled, onCommit,
}: {
  label: string;
  value: number | undefined;
  placeholder: number;
  max: number;
  unit: string;
  disabled?: boolean;
  onCommit: (v: number | undefined) => void;
}) {
  const initial = value === undefined ? '' : String(value);
  const [draft, setDraft] = useState(initial);
  const cancelled = useRef(false);

  const commit = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    const trimmed = draft.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    if (!PLAIN_DIGITS.test(trimmed)) {
      setDraft(initial);
      return;
    }
    const n = Number(trimmed);
    if (n <= 0 || n > max) {
      setDraft(initial);
      return;
    }
    onCommit(n);
  };

  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        aria-label={label}
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        value={draft}
        placeholder={String(placeholder)}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            // Escape is cancel: restore the saved value and make the blur that
            // follows a no-op instead of a save.
            e.preventDefault();
            setDraft(initial);
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        className="w-20 px-2 py-1 rounded-md bg-muted/40 focus:bg-muted/70 text-[12px] text-foreground text-right tabular-nums placeholder:text-muted-foreground/70 outline-none transition-colors disabled:opacity-50"
      />
      <span className="text-[11px] text-muted-foreground w-10">{unit}</span>
    </div>
  );
}
