-- clay-instructions: Standing instructions for Clay at Space level (<= 4000 chars)
-- and personal level (<= 2000 chars), plus owner-only RPC for Space updates.

do $$
begin
  if to_regclass('public.activity_spaces') is not null then
    alter table public.activity_spaces
      add column if not exists clay_instructions text not null default '';

    if not exists (
      select 1 from pg_constraint
      where conname = 'activity_spaces_clay_instructions_len'
        and conrelid = 'public.activity_spaces'::regclass
    ) then
      alter table public.activity_spaces
        add constraint activity_spaces_clay_instructions_len
        check (char_length(clay_instructions) <= 4000);
    end if;

    execute $fn$
      create or replace function public.set_space_clay_instructions(
        p_space_id uuid,
        p_instructions text
      )
      returns void
      language plpgsql
      security definer
      set search_path = public
      as $body$
      declare
        v_text text := coalesce(p_instructions, '');
      begin
        if auth.uid() is null then
          raise exception 'authentication required';
        end if;
        if not exists (
          select 1
          from public.activity_space_members m
          where m.activity_space_id = p_space_id
            and m.user_id = auth.uid()
            and m.role = 'owner'
        ) then
          raise exception 'only space owners can update clay instructions';
        end if;
        if char_length(v_text) > 4000 then
          raise exception 'clay_instructions exceeds 4000 characters';
        end if;
        update public.activity_spaces
        set clay_instructions = v_text
        where id = p_space_id;
      end;
      $body$;
    $fn$;

    revoke all on function public.set_space_clay_instructions(uuid, text) from public, anon;
    grant execute on function public.set_space_clay_instructions(uuid, text) to authenticated, service_role;
  end if;

  if to_regclass('public.user_preferences') is not null then
    alter table public.user_preferences
      add column if not exists clay_instructions text not null default '';

    if not exists (
      select 1 from pg_constraint
      where conname = 'user_preferences_clay_instructions_len'
        and conrelid = 'public.user_preferences'::regclass
    ) then
      alter table public.user_preferences
        add constraint user_preferences_clay_instructions_len
        check (char_length(clay_instructions) <= 2000);
    end if;
  end if;
end
$$;
