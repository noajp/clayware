-- from: 20270219113741
-- to: 20270219113741
-- until: 20270219183026
-- An Element lives in an Object or with a person: no one sees, edits or
-- deletes one without a home, and none can be made. Run by run.sh.
set client_min_messages = warning;

-- None can be made, by anyone.
select t.equal(t.try('space_member', 'insert into public.elements (title) values (''Nowhere'')'), 'error 23514', 'insert without a home');
select t.equal(t.try('server', 'insert into public.elements (title) values (''Nowhere'')'), 'error 23514', 'insert without a home, by the server');
select t.equal(t.try('anon', 'insert into public.elements (title) values (''Nowhere'')'), 'error 42501', 'insert without a home, signed out');
select t.equal(t.try('space_member', format('insert into public.elements (title, owner_id) values (''Mine'', %L)', t.id('space_member'))), '1', 'a personal Element');
select t.equal(t.try('space_member', format('insert into public.elements (title, owner_id) values (''Theirs'', %L)', t.id('lead'))), 'error 42501', 'a personal Element of someone else');
select t.equal(t.try('space_member', format('insert into public.elements (title, object_id) values (''In it'', %L) returning id', t.id('o_open'))), '1', 'an Element in an Object, read back');

-- Nor left without one.
select t.equal(t.try('domain_member', format('update public.elements set object_id = null where id = %L', t.id('e_open'))), 'error 23514', 'the only home cleared');
select t.equal(t.try('server', format('update public.elements set object_id = null where id = %L', t.id('e_open'))), 'error 23514', 'the only home cleared, by the server');
select t.equal(t.try('space_member', format('update public.elements set owner_id = null where id = %L', t.id('e_personal'))), 'error 23514', 'a personal Element given up');
select t.equal(t.try('both_spaces', format('update public.elements set object_id = null where id = %L', t.id('e_owned'))), '1', 'out of the Object, still its owner''s');
select t.equal(t.try('both_spaces', format('update public.elements set owner_id = null where id = %L', t.id('e_owned'))), '1', 'no longer its owner''s, still in the Object');
select t.equal(t.try('domain_owner', format('update public.elements set object_id = null where id = %L', t.id('e_multi')),
                     format('select string_agg(t.n(object_id), '','') from public.element_objects where element_id = %L', t.id('e_multi'))),
               'o_open', 'one of two homes cleared: the other holds it');
select t.equal(t.try('domain_owner', format('delete from public.element_objects where element_id = %L and object_id = %L', t.id('e_multi'), t.id('o_open'))), '1', 'a second home removed');
select t.equal(t.try('object_owner', format('delete from public.element_objects where element_id = %L', t.id('e_linked'))), 'error 23514', 'the last link removed');
select t.equal(t.try('object_owner', format('update public.elements set title = ''Renamed'' where id = %L', t.id('e_linked'))), '1', 'an Element held by a link is edited');
select t.equal(t.try('outsider', format('update public.elements set title = ''Renamed'' where id = %L', t.id('e_linked'))), '0', 'not by someone outside');

-- Deleting the Object that alone holds it deletes the Element, and keeps it
-- to be restored, as with the Elements that have that object_id.
select t.equal(t.try('object_owner', format('delete from public.objects where id = %L', t.id('o_nolead')),
                     format('select (select count(*) from public.elements where id in (%1$L, %2$L)) || '' left, '' || (select count(*) from public.element_deletions where element_id in (%1$L, %2$L)) || '' kept''',
                            t.id('e_linked'), t.id('e_nolead'))),
               '0 left, 2 kept', 'the Object of a linked Element deleted');
select t.equal(t.try('domain_owner', format('delete from public.objects where id = %L', t.id('o_private')),
                     format('select count(*)::text from public.elements where id = %L', t.id('e_multi'))),
               '0', 'the home of an Element with a second one deleted (its object_id cascades)');

-- A deleted Element comes back, to its Object or to who restores it.
do $$
declare
  v_deletion uuid;
begin
  delete from public.elements where id = t.id('e_linked');
  update public.element_deletions set deleted_by = t.id('object_owner') where element_id = t.id('e_linked') returning id into v_deletion;
  perform t.equal(t.try('object_owner', format('select public.restore_element(%L)', v_deletion),
                        format('select t.n(owner_id) || '' '' || (select string_agg(t.n(object_id), '','') from public.element_objects where element_id = e.id) from public.elements e where id = %L', t.id('e_linked'))),
                  'object_owner o_nolead', 'an Element held by a link restored');
  delete from public.elements where id = t.id('e_open');
  update public.element_deletions set deleted_by = t.id('domain_member') where element_id = t.id('e_open') returning id into v_deletion;
  perform t.equal(t.try('domain_member', format('select public.restore_element(%L)', v_deletion),
                        format('select t.n(object_id) from public.elements where id = %L', t.id('e_open'))),
                  'o_open', 'an Element of an Object restored');
end $$;

select t.ok(not has_function_privilege('anon', 'alcon_internal.elements_keep_a_home()', 'execute'), 'the trigger function is nobody''s to call');
select t.ok((select count(*) = 4 from pg_policies where schemaname = 'public' and tablename = 'elements'), 'elements has its four policies');
