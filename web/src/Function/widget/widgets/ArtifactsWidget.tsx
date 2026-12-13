'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Loader2, Settings2 } from '@/ui/icons';
import { Button, ButtonAppearanceProvider } from '@/ui/button';
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger, MenuCheck } from '@/ui/dropdown-menu';
import { MenuShell, MenuSectionLabel, MENU_SEPARATOR } from '@/Function/shared/menu';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { FilePreview, readStoredFile } from '@/Function/office/FilePreview';
import { FileTypeIcon } from '@/Function/office/fileTypeIcon';
import SheetChartView from '@/Function/office/SheetChart';
import type { ChartData } from '@/Function/office/chartLayout';
import { attachmentOwnerOf, attachmentSource, useAttachment, useAttachments, useAttachmentsOf, type Attachment } from '@/hooks/attachmentData';
import { AttachmentList } from '@/Function/shared/attachments/AttachmentList';
import { AttachButton } from '@/Function/shared/attachments/AttachButton';
import { FileImportActions, canImport } from '@/ActivitySpace/work/execution/element/FileImportActions';
import { WidgetHeaderAction, useWidgetMeta } from '../WidgetFrame';
import type { WidgetProps } from '../types';
import { MenuIcon } from '@/ui/icons/MenuIcon';

/** What the widget shows of its file. */
export type FileWidgetShow = 'file' | 'chart' | 'value';

/**
 * The board subject's artifacts — an Object's or a Portfolio's own
 * evidence: the proposal, the analysis, the minutes. By default every one,
 * each previewed in place (Word and Excel editable, saved as versions) and
 * able to become a Note, a Table or a deck; the paperclip attaches more.
 *
 * Or one of them pinned (its own or its Elements'): the whole file (slides,
 * pages, sheets — a deck plays full screen), one of its charts, or one cell
 * of a workbook as a key number. Which file and what of it are the
 * placement's params; the bytes stay where they are attached, so whoever
 * cannot see that sees nothing here either.
 */
export function ArtifactsWidget({ params, setParams, host }: WidgetProps) {
  const { t } = useI18n();
  const fileId = typeof params.fileId === 'string' ? params.fileId : null;
  const owner = attachmentOwnerOf(host.subject);
  const show: FileWidgetShow = params.show === 'chart' || params.show === 'value' ? params.show : 'file';
  const file = useAttachment(fileId);
  // What can be pinned: the subject's own files, then its Elements'.
  const own = useAttachments(owner);
  const ofElements = useAttachmentsOf('element', host.elements.map((e) => e.id));
  const candidates = useMemo(() => ({ data: [...own.data, ...ofElements.data], loading: own.loading || ofElements.loading }), [own.data, own.loading, ofElements.data, ofElements.loading]);
  const editable = !host.readOnly;
  useWidgetMeta(fileId ? file.data?.name ?? t('Artifacts') : own.data.length ? String(own.data.length) : null);

  // Every artifact, with the paperclip and a way to pin one.
  if (!fileId && owner) {
    return <>
      {editable && (
        <WidgetHeaderAction>
          <AttachButton owner={owner} size={14}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-[var(--surface-strong)] hover:text-foreground disabled:opacity-50" />
          {candidates.data.length > 0 && <PinMenu files={candidates.data} onPick={(f) => setParams({ fileId: f.id, show: 'file' })} />}
        </WidgetHeaderAction>
      )}
      <AttachmentList owner={owner} actions={(f) => (canImport(f.name) ? <FileImportActions file={f} /> : undefined)}
        empty={<p className="py-1 text-[13px] leading-5 text-muted-foreground">{t('No artifacts yet. Attach a proposal, an analysis or minutes with the paperclip.')}</p>} />
    </>;
  }
  if (!fileId) {
    return <FilePicker files={candidates.data} loading={candidates.loading} disabled={!editable} onPick={(f) => setParams({ fileId: f.id, show: 'file' })} />;
  }
  if (file.isPending) return <Spinner />;
  if (!file.data) return <p className="py-1 text-[13px] leading-5 text-muted-foreground">{t('This file was removed, or you cannot see what it is attached to.')}</p>;

  return (
    <>
      {editable && (
        <WidgetHeaderAction>
          <FileWidgetMenu file={file.data} show={show} params={params} candidates={candidates.data} listsAll={!!owner}
            onChange={(next) => setParams({ ...params, ...next })} />
        </WidgetHeaderAction>
      )}
      {show === 'file' ? <FilePreview file={file.data} source={attachmentSource} height={420} />
        : show === 'chart' ? <FileChart file={file.data} index={Number(params.chart ?? 0)} />
        : <FileValue file={file.data} sheet={typeof params.sheet === 'string' ? params.sheet : null} cell={typeof params.cell === 'string' ? params.cell : 'A1'}
            label={typeof params.label === 'string' ? params.label : null} />}
    </>
  );
}

function Spinner() {
  return <div className="flex h-24 items-center justify-center text-muted-foreground"><Loader2 size={16} className="animate-spin" /></div>;
}

/** Reads the file once per session (shared with the Element's preview). */
function useRead(file: Attachment) {
  return useQuery({ queryKey: ['stored-file', file.id], queryFn: () => readStoredFile(file, attachmentSource), staleTime: Infinity });
}

/** Every chart a workbook or deck holds, with where it is. */
function chartsOf(read: Awaited<ReturnType<typeof readStoredFile>> | undefined): { label: string; chart: ChartData }[] {
  if (!read) return [];
  if (read.workbook) return read.workbook.flatMap((s) => s.charts.map((c, i) => ({ label: `${s.name} · ${c.title ?? `#${i + 1}`}`, chart: c })));
  if (read.deck) return read.deck.slides.flatMap((s, n) => s.items.flatMap((it) => (it.kind === 'chart' ? [{ label: `${n + 1} · ${it.chart.title ?? ''}`.trim(), chart: it.chart }] : [])));
  return [];
}

function FileChart({ file, index }: { file: Attachment; index: number }) {
  const { t } = useI18n();
  const read = useRead(file);
  const charts = useMemo(() => chartsOf(read.data), [read.data]);
  if (read.isPending) return <Spinner />;
  const chart = charts[index] ?? charts[0];
  if (!chart) return <p className="py-1 text-[13px] leading-5 text-muted-foreground">{t('This file has no chart.')}</p>;
  return <div className="h-72"><SheetChartView chart={chart.chart} framed={false} /></div>;
}

/** Pure. "B3" → [row 2, col 1]; null when not a cell reference. */
function cellAt(ref: string): [number, number] | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(ref.trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return [Number(m[2]) - 1, col - 1];
}

function FileValue({ file, sheet, cell, label }: { file: Attachment; sheet: string | null; cell: string; label: string | null }) {
  const { t } = useI18n();
  const read = useRead(file);
  if (read.isPending) return <Spinner />;
  const ws = read.data?.workbook?.find((s) => s.name === sheet) ?? read.data?.workbook?.[0];
  const at = cellAt(cell);
  const value = ws && at ? ws.rows[at[0]]?.cells[at[1]] : null;
  if (!ws) return <p className="py-1 text-[13px] leading-5 text-muted-foreground">{t('Only a workbook has cells to show.')}</p>;
  return (
    <div className="py-1">
      <div className="text-[12px] text-muted-foreground">{label || `${ws.name}!${cell.toUpperCase()}`}</div>
      <div className="text-[28px] font-semibold tabular-nums leading-tight text-foreground">{value?.text || '—'}</div>
      <div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground"><FileTypeIcon name={file.name} mime={file.mime_type} size={12} />{file.name}</div>
    </div>
  );
}

function FilePicker({ files, loading, disabled, onPick }: { files: Attachment[]; loading: boolean; disabled: boolean; onPick: (f: Attachment) => void }) {
  const { t } = useI18n();
  if (loading) return <Spinner />;
  if (!files.length) return <p className="py-1 text-[13px] leading-5 text-muted-foreground">{t('No artifacts here yet.')}</p>;
  return (
    <div className="space-y-0.5">
      <p className="pb-1 text-[12px] text-muted-foreground">{t('Choose a file to show')}</p>
      <ButtonAppearanceProvider appearance="inline">
        {files.slice(0, 30).map((f) => (
          <Button key={f.id} type="button" variant="ghost" align="start" disabled={disabled} onClick={() => onPick(f)} className="w-full">
            <FileTypeIcon name={f.name} mime={f.mime_type} size={14} /><span className="truncate">{f.name}</span>
          </Button>
        ))}
      </ButtonAppearanceProvider>
    </div>
  );
}

/** The header menu: what to show, which chart, which cell, another file. */
function FileWidgetMenu({ file, show, params, candidates, listsAll, onChange }: {
  file: Attachment; show: FileWidgetShow; params: Record<string, unknown>; candidates: Attachment[];
  /** The subject has artifacts of its own: leaving the pinned file shows them all. */
  listsAll: boolean;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const { t } = useI18n();
  const read = useRead(file);
  const charts = useMemo(() => chartsOf(read.data), [read.data]);
  const sheets = read.data?.workbook?.map((s) => s.name) ?? [];
  const [cell, setCell] = useState(typeof params.cell === 'string' ? params.cell : 'A1');
  const [label, setLabel] = useState(typeof params.label === 'string' ? params.label : '');
  const item = (active: boolean, text: string, onSelect: () => void, key?: string) => (
    <DropdownMenuItem key={key ?? text} onSelect={onSelect}><span className="flex-1 truncate">{text}</span>{active && <MenuCheck />}</DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Artifacts settings')} title={t('Artifacts settings')}><Settings2 size={14} /></Button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="end" width="wide">
        <MenuSectionLabel>{t('Show')}</MenuSectionLabel>
        {item(show === 'file', t('The whole file'), () => onChange({ show: 'file' }))}
        {charts.length > 0 && item(show === 'chart', t('A chart'), () => onChange({ show: 'chart', chart: 0 }))}
        {sheets.length > 0 && item(show === 'value', t('A value'), () => onChange({ show: 'value', sheet: sheets[0], cell }))}
        {show === 'chart' && charts.length > 1 && <>
          <div className={MENU_SEPARATOR} />
          <MenuSectionLabel>{t('Chart')}</MenuSectionLabel>
          {charts.map((c, i) => item(Number(params.chart ?? 0) === i, c.label, () => onChange({ chart: i }), String(i)))}
        </>}
        {show === 'value' && <>
          <div className={MENU_SEPARATOR} />
          <MenuSectionLabel>{t('Sheet')}</MenuSectionLabel>
          {sheets.map((s) => item((params.sheet ?? sheets[0]) === s, s, () => onChange({ sheet: s }), s))}
          <div className="flex gap-1.5 px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <input aria-label={t('Cell')} value={cell} onChange={(e) => setCell(e.target.value)} onBlur={() => cellAt(cell) && onChange({ cell: cell.toUpperCase() })}
              className="h-7 w-16 rounded-md bg-muted/50 px-2 text-[13px] outline-none focus:bg-muted" placeholder="B3" />
            <input aria-label={t('Label')} value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => onChange({ label: label.trim() || null })}
              className="h-7 min-w-0 flex-1 rounded-md bg-muted/50 px-2 text-[13px] outline-none focus:bg-muted" placeholder={t('Label')} />
          </div>
        </>}
        {candidates.length > 1 && <>
          <div className={MENU_SEPARATOR} />
          <MenuSectionLabel>{t('File')}</MenuSectionLabel>
          {candidates.slice(0, 20).map((f) => item(f.id === file.id, f.name, () => onChange({ fileId: f.id, show: 'file' }), f.id))}
        </>}
        <div className={MENU_SEPARATOR} />
        <DropdownMenuItem onSelect={() => onChange({ fileId: null })}>
          <MenuIcon name={listsAll ? 'show' : 'import'} />
          {t(listsAll ? 'Show every artifact' : 'Choose another file')}
        </DropdownMenuItem>
      </MenuShell>
    </DropdownMenu>
  );
}

/** From every artifact to one of them on the board — its whole file, a chart or a value. */
function PinMenu({ files, onPick }: { files: Attachment[]; onPick: (f: Attachment) => void }) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Show one artifact')} title={t('Show one artifact')}><Settings2 size={14} /></Button>
      </DropdownMenuTrigger>
      <MenuShell as="dropdown" align="end" width="wide">
        <MenuSectionLabel>{t('Show one artifact')}</MenuSectionLabel>
        {files.slice(0, 20).map((f) => (
          <DropdownMenuItem key={f.id} onSelect={() => onPick(f)}>
            <FileTypeIcon name={f.name} mime={f.mime_type} size={14} /><span className="flex-1 truncate">{f.name}</span>
          </DropdownMenuItem>
        ))}
      </MenuShell>
    </DropdownMenu>
  );
}

