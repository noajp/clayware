-- CM-06: Allow 'system' as a connection_asks.entry value so scheduled retests
-- can raise a Space-visible reauth ask when an OAuth/secret connection expires.

do $$
declare
  v_con text;
begin
  if to_regclass('public.connection_asks') is not null then
    for v_con in
      select c.conname
      from pg_constraint c
      where c.conrelid = 'public.connection_asks'::regclass
        and c.contype = 'c'
        and pg_get_constraintdef(c.oid) like '%entry%'
    loop
      execute format('alter table public.connection_asks drop constraint %I', v_con);
    end loop;

    alter table public.connection_asks
      add constraint connection_asks_entry_check
      check (entry in ('external', 'panel', 'conversation', 'system'));
  end if;
end
$$;
