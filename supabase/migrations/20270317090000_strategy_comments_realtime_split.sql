-- Portfolio comments: the realtime notice fired on every insert, update and
-- delete read both transition tables in one statement. A statement-level
-- trigger only has the tables its event names (insert: new_rows, delete:
-- old_rows), and Postgres resolves every relation in a statement before it
-- picks a CASE branch — so each insert and delete failed, and with it adding a
-- comment and deleting a Portfolio (its comments are deleted with it). Each
-- event now reads only its own table.
--
-- Guarded: preview branches replay this folder on an EMPTY database.
do $$
begin
  if to_regclass('public.strategy_comments') is null
     or to_regprocedure('alcon_internal.rt_strategy_readers(uuid[])') is null then
    raise notice 'rt_strategy_comments_changed skipped: strategy_comments / rt_strategy_readers not present';
    return;
  end if;

  execute $f$
    create or replace function alcon_internal.rt_strategy_comments_changed()
    returns trigger language plpgsql security definer set search_path = '' as $body$
    declare
      v_strategies uuid[];
      v_ids uuid[];
      v_users uuid[];
    begin
      if tg_op = 'DELETE' then
        v_strategies := array(select distinct strategy_id from old_rows);
      else
        v_strategies := array(select distinct strategy_id from new_rows);
      end if;
      select array_agg(r.id), array_agg(r.user_id) into v_ids, v_users
        from alcon_internal.rt_strategy_readers(v_strategies) r;
      perform alcon_internal.rt_send('sc', 'U', v_ids, v_users);
      return null;
    end
    $body$
  $f$;
end $$;
