'use client';

import { useRef, useState } from 'react';
import { Button } from '@/ui/button';
import { Upload } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import type { IntakeDef } from '@/Function/sustainment/definition';

// Hands a file that arrived (a PDF, a picture) to one of the function's
// file intakes: the Sustainment's own AI reads it into one claim, on the
// server, as the tools and the CLI do (useSustainmentRecords.readFile).
// With several file intakes, the person picks which one reads it.

export function ReadFileControl({ intakes, reading, onRead }: {
  intakes: IntakeDef[];
  reading: boolean;
  onRead: (intake: string, file: File) => Promise<void>;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [intake, setIntake] = useState(intakes[0]?.key ?? '');
  const [failure, setFailure] = useState<string | null>(null);
  if (intakes.length === 0) return null;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setFailure(null);
    try { await onRead(intake, file); } catch (e) {
      setFailure(e instanceof Error ? t(e.message) : t("Couldn't save"));
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex items-center gap-2">
      {failure && <span role="alert" className="max-w-[360px] truncate text-[12px] text-[var(--status-danger)]" title={failure}>{failure}</span>}
      {intakes.length > 1 && (
        <select aria-label={t('Intake that reads it')} value={intake} onChange={(e) => setIntake(e.target.value)}
          className="h-7 rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-transparent px-2 text-[12px] text-foreground">
          {intakes.map((i) => <option key={i.key} value={i.key}>{i.label || i.key}</option>)}
        </select>
      )}
      <input ref={input} type="file" className="hidden" accept="application/pdf,image/*,.txt,.eml"
        aria-label={t('File to read')} onChange={(e) => void pick(e.target.files?.[0])} />
      <Button type="button" variant="secondary" size="sm" disabled={reading} onClick={() => input.current?.click()}>
        <Upload size={13} />{reading ? t('Reading…') : t('Read a file')}
      </Button>
    </div>
  );
}
