'use client';

import { formatError } from '@/Function/shared/formatError';
import { useMemo } from 'react';
import { FolderInput, Plus } from '@/ui/icons';
import { Button } from '@/ui/button';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { appDialog } from '@/Function/shared/appDialogStore';
import { formatAge } from '@/Function/shared/dateUtils';
import { DropdownMenu, DropdownMenuTrigger } from '@/ui/dropdown-menu';
import { MenuShell } from '@/Function/shared/menu';
import { FolderList, MoveToFolderItems, NewFolderButton } from '@/Function/shared/folders/FolderList';
import { IslandColumns, MainIsland, type IslandCrumb } from '@/Function/shared/MainIsland';
import { NavTableIcon } from '@/Frame/sidebar/NavIcons';
import { useFolders } from '@/hooks/folderData';
import { updateDataTable, type DataTableWithRowCount } from '@/hooks/tableData';
import type { NavigationState } from '@/types/navigation';

type Browse = NonNullable<NavigationState['tableBrowse']>;

/**
 * Table, while no Table is open: one list — the Space's Table folders, each
 * opening onto its Tables, then every Table, the last touched first. A row
 * opens its Table; its menu moves it into a folder or out.
 */
export function TableBrowser({ tables, browse, onBrowse, onOpenTable, onRefresh, onCreateTable }: {
  tables: DataTableWithRowCount[];
  browse: Browse;
  onBrowse: (next: Browse) => void;
  onOpenTable: (id: string) => void;
  onRefresh: () => void;
  onCreateTable?: () => void;
}) {
  const { t } = useI18n();
  const folders = useFolders('tables').data;
  const folder = folders.find((f) => f.id === browse.folderId) ?? null;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const tb of tables) if (tb.folder_id) m.set(tb.folder_id, (m.get(tb.folder_id) ?? 0) + 1);
    return m;
  }, [tables]);
  const recent = useMemo(() => [...tables].sort((a, b) => b.updated_at.localeCompare(a.updated_at)), [tables]);
  const openFolder = (id: string) => onBrowse({ folderId: id });
  const newTable = onCreateTable ? (
    <Button variant="primary" size="sm" type="button" onClick={onCreateTable}>
      <Plus size={14} />{t('New Table')}
    </Button>
  ) : null;

  const rows = (list: DataTableWithRowCount[]) => list.map((tb) => (
    <div key={tb.id} className="group/table flex h-9 items-center gap-3 rounded-md px-[18px] hover:bg-foreground/[0.05]">
      <button type="button" onClick={() => onOpenTable(tb.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        <NavTableIcon size={15} />
        <span className="truncate text-[13.5px] text-foreground">{tb.name}</span>
      </button>
      <span className="w-20 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{t('{n} rows', { n: tb.rowCount })}</span>
      <span className="w-20 shrink-0 text-right text-[12px] tabular-nums text-muted-foreground">{formatAge(tb.updated_at, true)}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t('Move to')} title={t('Move to')} className="opacity-0 focus-visible:opacity-100 group-hover/table:opacity-100 data-[state=open]:opacity-100"><FolderInput size={13} /></Button>
        </DropdownMenuTrigger>
        <MenuShell as="dropdown" align="end">
          <MoveToFolderItems app="tables" domainId={null} current={tb.folder_id} allowNone onMove={(id) => {
            void updateDataTable(tb.id, { folder_id: id }).then(onRefresh).catch((e) => void appDialog.alert(formatError(e)));
          }} />
        </MenuShell>
      </DropdownMenu>
    </div>
  ));
  const listPage = (crumbs: IslandCrumb[], list: DataTableWithRowCount[], empty: string, actions?: React.ReactNode, above?: React.ReactNode) => (
    <MainIsland crumbs={crumbs} actions={actions}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {above}
        <div className="sticky top-0 z-10 bg-card">
          <IslandColumns>
            <span className="min-w-0 flex-1">{t('Name')}</span>
            <span className="w-20 shrink-0 text-right">{t('Rows')}</span>
            <span className="w-20 shrink-0 text-right">{t('Updated')}</span>
            <span className="w-6 shrink-0" />
          </IslandColumns>
        </div>
        <div className="px-3 py-1">
          {list.length ? rows(list) : (
            <div className="flex flex-col items-start gap-3 px-[18px] py-6">
              <p className="text-[13px] text-muted-foreground">{empty}</p>
              {newTable}
            </div>
          )}
        </div>
      </div>
    </MainIsland>
  );

  if (folder) {
    return listPage(
      [{ id: 'all', label: t('All Tables'), onClick: () => onBrowse({}) }, { id: 'folder', label: folder.name }],
      recent.filter((tb) => tb.folder_id === folder.id), t('No Tables in this folder. Move one here from its menu.'), newTable,
    );
  }
  return listPage(
    [{ id: 'all', label: t('All Tables') }], recent, t('No Tables yet.'),
    <div className="flex items-center gap-1.5"><NewFolderButton app="tables" domainId={null} onOpen={openFolder} />{newTable}</div>,
    folders.length > 0 && (
      <div className="px-3 pt-2.5">
        <p className="px-[18px] py-1 text-[13px] text-muted-foreground">{t('Folders')}</p>
        <FolderList app="tables" domainId={null} counts={counts} onOpen={openFolder} compact />
      </div>
    ),
  );
}
