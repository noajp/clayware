-- Note folders: one's own folders for arranging notebooks in Note's sidebar.
-- A folder holds notebooks (notes rows of type 'folder', the root of a
-- notebook) and nothing else; it has no parent, so a folder never sits inside
-- another. Like a person's notes, a folder is its creator's alone.
--
-- Guarded: preview branches replay this folder on an EMPTY database (the
-- base schema lives outside it), so bail out when `notes` doesn't exist.
do $$
begin
  if to_regclass('public.notes') is null then
    raise notice 'note_folders skipped: notes not present';
    return;
  end if;

  execute $ddl$
    create table if not exists public.note_folders (
      id uuid primary key default gen_random_uuid(),
      name text not null default '',
      order_index real not null default 0,
      created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $ddl$;
  execute 'create index if not exists note_folders_created_by_idx on public.note_folders (created_by)';
  execute 'alter table public.note_folders enable row level security';
  execute 'grant select, insert, update, delete on public.note_folders to authenticated';

  execute 'drop policy if exists note_folders_select on public.note_folders';
  execute 'create policy note_folders_select on public.note_folders for select using (created_by = (select auth.uid()))';
  execute 'drop policy if exists note_folders_insert on public.note_folders';
  execute 'create policy note_folders_insert on public.note_folders for insert with check (created_by = (select auth.uid()))';
  execute 'drop policy if exists note_folders_update on public.note_folders';
  execute 'create policy note_folders_update on public.note_folders for update using (created_by = (select auth.uid())) with check (created_by = (select auth.uid()))';
  execute 'drop policy if exists note_folders_delete on public.note_folders';
  execute 'create policy note_folders_delete on public.note_folders for delete using (created_by = (select auth.uid()))';

  -- The folder a notebook sits in. Only a notebook's root row carries one;
  -- deleting the folder leaves its notebooks loose.
  execute 'alter table public.notes add column if not exists note_folder_id uuid references public.note_folders(id) on delete set null';
  execute 'create index if not exists notes_note_folder_id_idx on public.notes (note_folder_id) where note_folder_id is not null';
  execute 'alter table public.notes drop constraint if exists notes_note_folder_only_notebooks';
  execute $ddl$
    alter table public.notes add constraint notes_note_folder_only_notebooks
      check (note_folder_id is null or (type = 'folder' and parent_id is null))
  $ddl$;
end $$;
