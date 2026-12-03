'use client';

import { useMemo } from 'react';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { formatCalendarDay, formatDateTime } from '@/Function/shared/dateUtils';
import { readDefinition, type FunctionDefinition } from '@/Function/sustainment/definition';
import { claimViews } from '@/Function/sustainment/ledger';
import { recordName, screensOf, standingIndex, withRefs, type Screen, type ValueWords } from '@/Function/sustainment/screens';
import { useSustainmentRecords } from '@/hooks/useSustainmentRecords';
import type { SustainmentFunction } from '@/types/database';
import { awaitsJudgment, type RecordView } from '../FunctionRecords';

// One function as the screens read it: its definition, its records with
// their references named, and the screens the definition gives. Every page
// of the function takes this, so a record reads the same wherever it is.

/** A record of the ledger, its references pointing at the records now standing. */
export type AppView = RecordView & Pick<ReturnType<typeof claimViews>[number], 'restatedBy' | 'seq'>;

export interface FunctionApp {
  fn: SustainmentFunction;
  def: FunctionDefinition;
  screens: Screen[];
  /** Every claim, the replaced and cancelled ones too. */
  views: AppView[];
  /** What stands: one record for each thing. */
  records: AppView[];
  /** What waits for a person, proposed corrections among them. */
  waiting: AppView[];
  standing: (id: string) => AppView | null;
  words: ValueWords;
  nameOf: (record: Pick<AppView, 'type' | 'fields'>) => string;
  /** The ledger's last record, as a version of everything read from it. */
  version: number;
  ledger: ReturnType<typeof useSustainmentRecords>;
}

/** The app's locale as Intl names it. */
const intlLocale = (locale: string): string => ({ ja: 'ja-JP', ko: 'ko-KR', fr: 'fr-FR', es: 'es-ES' }[locale] ?? 'en-US');

export function useFunctionApp(fn: SustainmentFunction): FunctionApp {
  const { t, locale } = useI18n();
  const ledger = useSustainmentRecords(fn.id, fn.status === 'published');
  const def = useMemo(() => readDefinition(fn.definition), [fn.definition]);
  const read = useMemo(() => {
    const raw = claimViews(ledger.rows) as AppView[];
    const find = standingIndex(raw);
    const refs = new Map(def.types.map((type) => [type.key, type.fields.filter((f) => f.type === 'ref').map((f) => f.key)]));
    const views = raw.map((v) => {
      const keys = refs.get(v.type ?? '');
      if (!keys?.length) return v;
      const fields = { ...v.fields };
      for (const key of keys) {
        const id = fields[key];
        if (typeof id === 'string') fields[key] = find(id)?.id ?? id;
      }
      return { ...v, fields };
    });
    const standing = standingIndex(views);
    const words = withRefs(def, standing, {
      locale: intlLocale(locale), yes: t('Yes'), no: t('No'),
      day: (d) => formatCalendarDay(d) ?? d, time: (d) => formatDateTime(d) ?? d,
    });
    return {
      views, standing, words,
      records: views.filter((v) => v.current && v.stage !== 'reversed'),
      waiting: views.filter(awaitsJudgment),
    };
  }, [ledger.rows, def, locale, t]);
  const screens = useMemo(() => screensOf(def), [def]);
  return {
    fn, def, screens, ...read, ledger,
    nameOf: (r) => recordName(def, r, read.words),
    version: ledger.rows.length ? ledger.rows[ledger.rows.length - 1].seq : 0,
  };
}

/** Whether a record a person writes of this type is confirmed with it: no
 *  approval of the definition waits for someone else. */
export const confirmsItself = (def: FunctionDefinition, typeKey: string): boolean => !def.approvals.some((a) => a.type === typeKey && a.steps.length > 0);
