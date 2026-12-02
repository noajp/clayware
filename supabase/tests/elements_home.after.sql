set client_min_messages = warning;

-- Everything is answered as before, for everyone, but for the Element held
-- by a link alone: whoever could not see the link took it for one without a
-- home, so it was shown to everyone, and its approval was anyone's.
select t.capture('after');
select t.ok((select count(*) > 5000 from t.answers where label = 'before'), 'the oracle asked');
select t.same('e_linked|^rows of elements$');
select t.ok(not exists (
  select 1 from t.answers b join t.answers a on a.who = b.who and a.question = b.question and a.label = 'after'
   where b.label = 'before' and b.question = 'rows of elements'
     and array_remove(string_to_array(b.answer, ', '), 'e_linked') is distinct from coalesce(array_remove(string_to_array(a.answer, ', '), 'e_linked'), case when b.answer = 'e_linked' then '{}'::text[] end)),
  'the other Elements are shown as before');
-- It is its Object's now: who reads the Object reads it, who sees the Object
-- edits it, who manages the Object manages its approval.
select t.equal((select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'rows of elements' and answer ~ 'e_linked' and who <> 'server'),
               (select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'public.user_can_read_object(''o_nolead'')' and answer = 'true'),
               'who is shown the Element held by a link');
select t.equal((select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'update element e_linked' and answer = '1' and who <> 'server'),
               (select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'public.user_can_see_object(''o_nolead'')' and answer = 'true'),
               'who edits it');
select t.equal((select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'public.user_can_manage_approval(''e_linked'')' and answer = 'true'),
               (select string_agg(who, ',' order by who) from t.answers where label = 'after' and question = 'public.user_can_manage_approval(''e_nolead'')' and answer = 'true'),
               'who manages its approval');
