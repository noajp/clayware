'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Textarea } from '@/ui/textarea';
import { Box, Check, Plus } from '@/ui/icons';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { IconPicker } from '@/Function/shared/itemIcon/IconPicker';
import { ItemIcon } from '@/Function/shared/itemIcon/ItemIcon';
import { TemplateRow } from '@/Function/sustainment/TemplateRow';
import {
  BUSINESS_TEMPLATES, definitionFromTemplate, say, type FunctionTemplate,
} from '@/Function/sustainment/businessTemplates';
import { definitionErrors, emptyDefinition, publishGaps, type DefinitionGap, type FunctionDefinition } from '@/Function/sustainment/definition';
import type { NewFunctionInput } from '@/hooks/useSustainments';
import type { Sustainment, SustainmentFunction } from '@/types/database';

// The console's two ways to make something (PRODUCT.md §9.8), each in the
// steps every console write takes: what you put in, then what the vessel's
// checks say about it, then create. A function is created as a draft:
// nothing runs on it, and what it still needs before it can be published
// is shown here, from the same checks the tools and publishing use
// (definition.ts, the pair of _shared/sustainment/sustainmentDefinition.ts).

type Step = 'input' | 'check';

/** What the vessel's checks say about a definition about to be made. */
function CheckResult({ def }: { def: FunctionDefinition }) {
  const { t } = useI18n();
  const errors = definitionErrors(def);
  const gaps = publishGaps(def).filter((g) => !errors.some((e) => e.message === g.message));
  const list = (items: DefinitionGap[]) => (
    <ul className="mt-1 list-disc pl-5">{items.map((g, i) => <li key={i}>{t(g.message, g.values)}</li>)}</ul>
  );
  const holds = [
    `${t('Types')} ${def.types.length}`, `${t('Rules')} ${def.norms.length}`,
    `${t('Intakes')} ${def.intakes.length}`, `${t('Approvals')} ${def.approvals.length}`,
  ].join(' · ');
  return (
    <div className="text-[13px]">
      <p className="mb-1.5 text-[12px] text-muted-foreground">{holds}</p>
      {errors.length > 0 ? (
        <div className="text-[var(--status-danger)]">
          <p className="font-medium">{t('The vessel cannot take this definition yet:')}</p>
          {list(errors)}
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-foreground"><Check size={14} />{t('The vessel can take this definition.')}</p>
      )}
      {gaps.length > 0 && (
        <div className="mt-2 text-muted-foreground">
          <p>{t('Created as a draft. Before it can be published it still needs:')}</p>
          {list(gaps)}
        </div>
      )}
    </div>
  );
}

function StepHead({ step, title }: { step: Step; title: string }) {
  const { t } = useI18n();
  // Each step is a new screen: focus lands on its heading, as a reader announces it.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [step]);
  return (
    <div className="mb-3">
      <p className="text-[12px] text-muted-foreground">{step === 'input' ? t('1 of 2 · What to make') : t('2 of 2 · Check and create')}</p>
      <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold text-foreground outline-none">{title}</h2>
    </div>
  );
}

/** What stops the first step moving on, said where the person looks. */
function inputProblem(template: unknown, name: string): string | null {
  if (template === undefined) return 'Pick a business template, or Blank.';
  if (!name.trim()) return 'A name is required.';
  return null;
}

/** Making a Sustainment is one request, the way conversation makes one:
 *  say what the work needs, and the builder writes the app. No template,
 *  no name to invent first, no check step — the app opens while it is
 *  being built and appears there. */
export function NewSustainmentFlow({ onCreate, onCreated, onCancel }: {
  onCreate: (request: string) => Promise<string>;
  onCreated: (id: string) => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const [request, setRequest] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const examples = [
    t('Make a CRM'),
    t('Track expenses and see the monthly total'),
    t('Manage stock, with what is running low first'),
  ];
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!request.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      onCreated(await onCreate(request.trim()));
    } catch (err) {
      const detail = err instanceof Error ? err.message : (err as { message?: string } | null)?.message;
      setError(detail ? `${t('Could not create the Sustainment.')} ${detail}` : t('Could not create the Sustainment.'));
      setSaving(false);
    }
  };
  return (
    <form aria-label={t('New Sustainment')} className="mx-auto max-w-xl pt-10" onSubmit={(e) => void create(e)}>
      <h2 className="text-[18px] font-semibold text-foreground">{t('What would you like to make?')}</h2>
      <p className="mt-1 text-[13px] text-muted-foreground">{t('Say the work in your own words. The app is built for exactly that, and everyone in this Space can use it.')}</p>
      <Textarea autoFocus value={request} rows={4} onChange={(e) => setRequest(e.target.value)}
        placeholder={t('e.g. Make a CRM')} className="mt-4" />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {examples.map((x) => (
          <button key={x} type="button" onClick={() => setRequest(x)}
            className="rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
            {x}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-[13px] text-[var(--status-danger)]">{error}</p>}
      <div className="mt-5 flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={saving || !request.trim()}>
          {saving ? t('Creating…') : t('Build it')}
        </Button>
        {onCancel && <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onCancel}>{t('Cancel')}</Button>}
      </div>
    </form>
  );
}

export function NewFunctionFlow({ sustainment, existing, onCreate, onCreated, onCancel }: {
  sustainment: Sustainment;
  existing: SustainmentFunction[];
  onCreate: (input: NewFunctionInput) => Promise<SustainmentFunction>;
  onCreated: (row: SustainmentFunction) => void;
  onCancel: () => void;
}) {
  const { t, locale } = useI18n();
  const [step, setStep] = useState<Step>('input');
  const [template, setTemplate] = useState<FunctionTemplate | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [intent, setIntent] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [differences, setDifferences] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const used = useMemo(() => new Set(existing.map((f) => f.template_key).filter(Boolean)), [existing]);
  const templates = useMemo(() => BUSINESS_TEMPLATES.flatMap((b) => b.functions.map((f) => ({ b, f }))).filter(({ f }) => !used.has(f.key)), [used]);
  const def: FunctionDefinition = { ...(template ? definitionFromTemplate(template, locale) : emptyDefinition()), intent: intent.trim() };

  const choose = (tpl: FunctionTemplate | null) => {
    setError(null);
    setTemplate(tpl);
    setIcon(tpl?.icon ?? null);
    // What differs is said against a template; blank has none to differ from.
    if (!tpl) setDifferences('');
    setName(tpl ? say(tpl.name, locale) : '');
    setIntent(tpl ? say(tpl.intent, locale) : '');
  };

  const create = async () => {
    setSaving(true);
    setError(null);
    try {
      const row = await onCreate({ name: name.trim(), icon, templateKey: template?.key ?? null, differences: template ? differences : '', definition: def });
      onCreated(row);
    } catch (e) {
      const detail = e instanceof Error ? e.message : (e as { message?: string } | null)?.message;
      setError(detail ? `${t('Could not add the function.')} ${detail}` : t('Could not add the function.'));
      setSaving(false);
    }
  };

  if (step === 'check') {
    return (
      <section aria-label={t('Add a function')} className="max-w-2xl">
        <StepHead step="check" title={`${name.trim()} · ${sustainment.name}`} />
        {intent.trim() && <p className="mb-3 text-[13px] text-muted-foreground">{intent.trim()}</p>}
        <CheckResult def={def} />
        {error && <p role="alert" className="mt-3 text-[13px] text-[var(--status-danger)]">{error}</p>}
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="primary" size="sm" disabled={saving || definitionErrors(def).length > 0} onClick={() => void create()}>
            {saving ? t('Creating…') : t('Add as draft')}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { setError(null); setStep('input'); }}>{t('Back')}</Button>
        </div>
      </section>
    );
  }

  const next = (e: FormEvent) => {
    e.preventDefault();
    const problem = inputProblem(template, name);
    setError(problem ? t(problem) : null);
    if (!problem) setStep('check');
  };

  return (
    <form aria-label={t('Add a function')} className="max-w-2xl" onSubmit={next} noValidate>
      <StepHead step="input" title={t('Add a function to {name}', { name: sustainment.name })} />
      <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">{t('Start from a business template, or blank')}</p>
      <ul className="-mx-2 flex max-h-[320px] flex-col gap-0.5 overflow-y-auto" aria-label={t('Business templates')}>
        {templates.map(({ b, f }) => (
          <li key={f.key}>
            <TemplateRow icon={<ItemIcon icon={f.icon} size={16} />} title={say(f.name, locale)}
              detail={`${say(b.name, locale)} · ${say(f.intent, locale)}`} selected={template?.key === f.key} onClick={() => choose(f)} />
          </li>
        ))}
        <li>
          <TemplateRow icon={<Plus size={16} />} title={t('Blank')} detail={t('Write the definition yourself')}
            selected={template === null} onClick={() => choose(null)} />
        </li>
      </ul>
      {template !== undefined && (
        <div className="mt-4 grid gap-3">
          <div className="flex items-end gap-2">
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-muted-foreground">{t('Icon')}</div>
              <IconPicker value={{ icon, color: null }} onChange={(next) => setIcon(next.icon)} defaultIcon={<Box size={16} />}>
                <button type="button" aria-label={t('Change icon')} title={t('Change icon')}
                  className="flex size-8 items-center justify-center rounded-md border border-[var(--border-subtle)] text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground">
                  <ItemIcon icon={icon} size={16} fallback={<Box size={16} />} />
                </button>
              </IconPicker>
            </div>
            <label className="min-w-0 flex-1">
              <span className="mb-1.5 block text-[12px] font-medium text-muted-foreground">{t('Function name')}</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Invoicing, Expenses')}
                className="h-8 text-[13px] md:text-[13px]" />
            </label>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-medium text-muted-foreground">{t('What it is for')}</span>
            <Textarea value={intent} rows={2} onChange={(e) => setIntent(e.target.value)} placeholder={t('Who uses it, and what must always be right')} />
          </label>
          {template && (
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-muted-foreground">{t('What differs for your company')}</span>
              <Textarea value={differences} rows={2} onChange={(e) => setDifferences(e.target.value)}
                placeholder={t('e.g. A different closing day, an extra approval step, other names for things')} />
            </label>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-[13px] text-[var(--status-danger)]">{error}</p>}
      <div className="mt-4 flex gap-2">
        <Button type="submit" variant="primary" size="sm">{t('Check')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}
