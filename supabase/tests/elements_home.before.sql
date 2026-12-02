\ir fixtures/work.sql
\ir fixtures/oracle.sql

-- The branch the migration takes away: an Element with no home is anyone's.
select t.equal(t.try('space_member', 'insert into public.elements (title) values (''Nowhere'')'), '1', 'an Element without a home was accepted');
select t.equal(t.try('other_member', format('update public.elements set object_id = null where id = %L', t.id('e_other')),
                     format('select t.ask(''outsider'', %L)', format('select count(*)::text from public.elements where id = %L', t.id('e_other')))),
               '1', 'an Element without a home was shown to everyone');

select t.capture('before');
