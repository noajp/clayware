-- The Agent everyone starts with is called "ヘキサゴン". Its preset, and any person's edited
-- copy that kept the preset's name, answer under that name. Only the name is
-- corrected in place: a new revision would change which one a run points at.
do $$
begin
  if to_regclass('public.ai_definitions') is null
    or to_regclass('public.ai_definition_revisions') is null then
    return;
  end if;
  execute $sql$
    update public.ai_definition_revisions r
       set name = 'ヘキサゴン'
      from public.ai_definitions d
     where d.id = r.definition_id
       and r.name = 'Clay'
       and (d.preset_key = 'clay' or d.based_on_preset_key = 'clay')
  $sql$;
end $$;
