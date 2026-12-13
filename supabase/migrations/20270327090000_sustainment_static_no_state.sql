-- Static means no saved input in the database too, not only in the builder
-- contract. The one state-write function now refuses static rows, whichever
-- screen, tool or generated code asks.
create or replace function public.merge_sustainment_app_state(
  p_sustainment_id uuid,
  p_set jsonb default '{}'::jsonb,
  p_unset text[] default '{}'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_state jsonb;
begin
  if jsonb_typeof(coalesce(p_set, '{}'::jsonb)) <> 'object' then
    raise exception 'A patch must be an object';
  end if;
  update public.sustainments s
     set app_state = (s.app_state - coalesce(p_unset, '{}')) || coalesce(p_set, '{}'::jsonb)
   where s.id = p_sustainment_id
     and s.app_kind = 'app'
     and s.app_source is not null
     and exists (select 1 from public.activity_space_members m
       where m.activity_space_id = s.activity_space_id
         and m.user_id = (select auth.uid()) and m.role <> 'viewer')
     and (s.app_writers = 'members'
       or s.created_by = (select auth.uid())
       or public.is_activity_space_owner(s.activity_space_id))
  returning s.app_state into v_state;
  if v_state is null then
    raise exception 'This app was not found, is static, or you may not write its data.';
  end if;
  return v_state;
end
$$;
