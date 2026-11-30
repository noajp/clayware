-- An automation runs with its owner's authority (automations/index.ts signs
-- in as owner_id), so who the owner is must follow who decided what it does:
--
--   * owner_id is never rewritten by a signed-in person. Before this, the
--     update policy checked only Space membership, so the maker of an
--     automation could hand it to anyone in the Space (a Space owner, say)
--     and have their own steps run as that person.
--   * a person other than the owner who changes what it does or what starts
--     it — its harness, its steps, where its work lands, its Element
--     templates, its kind, its webhook token, its Space — becomes its owner. A Space owner may still edit any automation, but the edit then
--     runs as themselves, never as the member who made it.
--
-- The service role (the automations function's own bookkeeping) is not a
-- signed-in person and passes through.

do $$
begin
  if to_regclass('public.automations') is null then
    raise notice 'automation owner guard skipped: automations not present';
    return;
  end if;
  execute 'create schema if not exists alcon_internal';

  execute $fn$
    create or replace function alcon_internal.automation_owner_guard() returns trigger
    language plpgsql security definer set search_path = public as $body$
    begin
      if auth.uid() is null then
        return new;
      end if;
      if new.owner_id is distinct from old.owner_id then
        raise exception 'automation owner cannot be changed' using errcode = '42501';
      end if;
      if auth.uid() <> old.owner_id and (
        new.definition_id is distinct from old.definition_id
        or new.workflow is distinct from old.workflow
        or new.workflow_graph is distinct from old.workflow_graph
        or new.object_id is distinct from old.object_id
        or new.title_template is distinct from old.title_template
        or new.description_template is distinct from old.description_template
        or new.kind is distinct from old.kind
        or new.token_hash is distinct from old.token_hash
        or new.activity_space_id is distinct from old.activity_space_id
      ) then
        new.owner_id := auth.uid();
      end if;
      return new;
    end;
    $body$
  $fn$;
  execute 'drop trigger if exists automations_owner_guard on public.automations';
  execute 'create trigger automations_owner_guard before update on public.automations for each row execute function alcon_internal.automation_owner_guard()';
end $$;
