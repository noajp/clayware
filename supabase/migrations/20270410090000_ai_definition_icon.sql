-- An Agent's own icon: a character (web character.tsx), one of the drawings
-- every Portfolio and Object can carry, an emoji, or an uploaded shape
-- (itemIconValue.ts). Null is the face it came with. Part of the revision, as its name and colour are.
do $$
begin
  if to_regclass('public.ai_definition_revisions') is null then return; end if;
  execute 'alter table public.ai_definition_revisions add column if not exists avatar_icon text';
  execute 'alter table public.ai_definition_revisions drop constraint if exists ai_definition_revisions_avatar_icon_length';
  execute 'alter table public.ai_definition_revisions add constraint ai_definition_revisions_avatar_icon_length check (avatar_icon is null or char_length(avatar_icon) between 1 and 12000)';
end $$;

-- The ready-made Agents are drawn in one line each, so each has a colour that
-- tells it from the others. Corrected in place: a new revision would change
-- which one a run points at.
do $$
begin
  if to_regclass('public.ai_definitions') is null
    or to_regclass('public.ai_definition_revisions') is null then
    return;
  end if;
  execute $sql$
    update public.ai_definition_revisions r
       set avatar_color = v.color
      from public.ai_definitions d
      join (values ('researcher', '#3b82f6'), ('organizer', '#10b981'), ('listener', '#ec4899'),
                   ('writer', '#f97316'), ('analyst', '#8b5cf6')) as v(key, color) on v.key = d.preset_key
     where d.id = r.definition_id
  $sql$;
end $$;
