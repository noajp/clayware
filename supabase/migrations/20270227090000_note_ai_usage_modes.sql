-- Widen note_ai_usage.mode check constraint so non-run structured AI calls
-- (summarize-note, draft-object, automations constraint paraphrase, etc.)
-- share the same monthly AI usage ledger as note-ai (UND-12).
-- Guarded for preview replay: note_ai_usage may be absent.
do $$
declare
  v_conname text;
begin
  if to_regclass('public.note_ai_usage') is null then
    raise notice 'note_ai_usage_modes skipped: note_ai_usage not present';
    return;
  end if;

  for v_conname in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.note_ai_usage'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%mode%'
  loop
    execute format('alter table public.note_ai_usage drop constraint if exists %I', v_conname);
  end loop;

  execute $ddl$
    alter table public.note_ai_usage
      add constraint note_ai_usage_mode_check
      check (mode in (
        'structure', 'complete', 'propose', 'edit',
        'summarize', 'draft_object', 'paraphrase',
        'strategy_gap', 'code_changes', 'generate_icon', 'generate_widget',
        'other'
      ))
  $ddl$;
end $$;
