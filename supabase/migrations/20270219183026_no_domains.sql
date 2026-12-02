-- The Domains go; what was in them stays in its Space.
--
-- A Space holds its Objects directly (objects.activity_space_id), so a Domain
-- is a second home that nothing reads any more. Here the rows go and no new
-- one can be made. The tables, columns, functions and policies that name
-- Domains go in a migration of their own once this one stands.
--
-- 1. What a Domain's files held moves to the Space's files: folders under the
--    Space's root, Notes, decks, Tables and attachments in it. The Space's
--    root is made where there is none yet.
-- 2. Objects, Tables, runs, memories and published workflows lose their
--    Domain and keep their Space. An Object stays visible to its Space and to
--    its own members.
-- 3. The Domains are deleted, and with them what belongs to one alone: its
--    members, invitations, links to Objects and Portfolios, its overview board
--    with its widgets, templates, properties and reactions.
-- 4. A Phase is of a Space (there is none on a Domain).
-- 5. A Domain cannot be made.
--
-- A private Domain would open to its Space what it kept from it, and its
-- Objects would be seen by more people than before: then this stops, with
-- nothing done.
--
-- Guarded: preview branches replay this on an empty database. Running it again
-- finds no Domain.

do $mig$
declare
  v_private integer;
  v_homeless integer;
begin
  if to_regclass('public.domains') is null or to_regclass('public.domain_members') is null
     or to_regclass('public.object_domains') is null or to_regclass('public.strategy_domains') is null
     or to_regclass('public.objects') is null or to_regclass('public.folders') is null
     or to_regclass('public.tables') is null or to_regclass('public.agent_runs') is null
     or to_regclass('public.notes') is null or to_regclass('public.decks') is null
     or to_regclass('public.attachments') is null or to_regclass('public.memories') is null
     or to_regclass('public.workflow_deployments') is null or to_regclass('public.phases') is null
     or to_regclass('public.dev_control') is null or to_regclass('public.activity_spaces') is null
     or to_regprocedure('public.is_activity_space_member(uuid)') is null
     or to_regprocedure('alcon_internal.user_reads_space_settings(uuid)') is null then
    raise notice 'no_domains skipped: base schema not present'; return;
  end if;
  set local lock_timeout = '5s';
  lock table public.domains in share row exclusive mode;

  execute $q$select count(*) from public.domains where privacy is distinct from 'workspace'$q$ into v_private;
  if v_private > 0 then
    raise exception '% Domains are private: what they hold would open to their Space', v_private;
  end if;
  execute $q$
    select count(*) from public.objects o join public.domains d on d.id = o.domain_id
     where o.activity_space_id is distinct from d.activity_space_id or o.activity_space_id is null
  $q$ into v_homeless;
  if v_homeless > 0 then
    raise exception '% Objects do not hold the Space of their Domain', v_homeless;
  end if;
  -- A Phase of a Domain is deleted with it, and Elements may be planned in it.
  execute $q$select count(*) from public.phases where domain_id is not null$q$ into v_homeless;
  if v_homeless > 0 then
    raise exception '% Phases are on a Domain: move them to an Object first', v_homeless;
  end if;

  -- These count an Object's way in and out of a Domain, for a plan Domains no
  -- longer have; they refuse a change made by no one signed in.
  execute 'drop trigger if exists version_approach_object_membership on public.objects';
  execute 'drop trigger if exists version_approach_junction_membership on public.object_domains';

  -- 1.
  execute $sql$
    insert into public.folders (activity_space_id, name, position, app, scope, is_root)
    select distinct f.activity_space_id, 'root', 0, 'files', 'space', true
      from public.folders f
     where f.scope = 'domain' and f.app = 'files'
       and not exists (select 1 from public.folders r
                        where r.activity_space_id = f.activity_space_id and r.scope = 'space' and r.is_root and r.deleted_at is null)
       and (exists (select 1 from public.notes n where n.folder_id = f.id)
            or exists (select 1 from public.decks k where k.artifact_folder_id = f.id)
            or exists (select 1 from public.tables t where t.folder_id = f.id)
            or exists (select 1 from public.attachments a where a.folder_id = f.id)
            or not f.is_root)
  $sql$;
  execute $sql$
    create temp table domain_roots on commit drop as
    select f.id, (select r.id from public.folders r
                   where r.activity_space_id = f.activity_space_id and r.scope = 'space' and r.is_root and r.deleted_at is null) as space_root
      from public.folders f
     where f.scope = 'domain' and f.is_root
  $sql$;
  execute 'update public.notes x set folder_id = r.space_root from domain_roots r where x.folder_id = r.id';
  execute 'update public.decks x set artifact_folder_id = r.space_root from domain_roots r where x.artifact_folder_id = r.id';
  execute 'update public.tables x set folder_id = r.space_root from domain_roots r where x.folder_id = r.id';
  execute 'update public.attachments x set folder_id = r.space_root from domain_roots r where x.folder_id = r.id';
  execute 'update public.folders x set parent_id = r.space_root from domain_roots r where x.parent_id = r.id';
  execute $sql$
    update public.folders set scope = 'space', domain_id = null
     where domain_id is not null and not is_root
  $sql$;
  execute 'delete from public.folders where id in (select id from domain_roots)';
  execute 'drop table domain_roots';

  -- 2.
  execute 'update public.objects set domain_id = null where domain_id is not null';
  execute 'update public.tables set domain_id = null where domain_id is not null';
  execute 'update public.agent_runs set domain_id = null where domain_id is not null';
  execute 'update public.memories set domain_id = null where domain_id is not null';
  execute 'update public.workflow_deployments set domain_id = null where domain_id is not null';
  execute 'update public.dev_control set domain_id = null where domain_id is not null';

  -- 3.
  execute 'delete from public.domains';

  -- 4. Read by the Space's members and by its Objects' guests, changed by its
  -- members.
  execute 'alter table public.phases add column if not exists activity_space_id uuid references public.activity_spaces(id) on delete cascade';
  execute 'alter table public.phases alter column domain_id drop not null';
  execute 'alter policy "phases select visible" on public.phases to authenticated using (alcon_internal.user_reads_space_settings(activity_space_id))';
  execute 'alter policy "phases insert visible" on public.phases to authenticated with check (public.is_activity_space_member(activity_space_id))';
  execute 'alter policy "phases update visible" on public.phases to authenticated
    using (public.is_activity_space_member(activity_space_id)) with check (public.is_activity_space_member(activity_space_id))';
  execute 'alter policy "phases delete visible" on public.phases to authenticated using (public.is_activity_space_member(activity_space_id))';

  -- 5.
  execute $sql$
    create or replace function alcon_internal.no_domains() returns trigger
    language plpgsql security definer set search_path = '' as $fn$
    begin
      raise exception 'There are no Domains. An Object belongs to its Space.' using errcode = '0A000';
    end $fn$
  $sql$;
  execute 'revoke all on function alcon_internal.no_domains() from public, anon, authenticated';
  execute 'drop trigger if exists no_domains on public.domains';
  execute 'create trigger no_domains before insert on public.domains for each row execute function alcon_internal.no_domains()';
end
$mig$;
