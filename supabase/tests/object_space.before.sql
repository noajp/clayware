\ir fixtures/work.sql
-- Rows the backfill meets: a Domain without a Space, and an Object in no
-- Domain that is linked to one.
insert into public.domains (id, name, activity_space_id, user_id) values (t.id('d_nospace'), 'No Space', null, t.id('outsider'));
insert into public.domain_members (domain_id, user_id, role) values (t.id('d_nospace'), t.id('outsider'), 'owner');
insert into public.objects (id, name, domain_id, user_id) values
  (t.id('o_nospace'), 'No Space', t.id('d_nospace'), t.id('outsider')),
  (t.id('o_linked'), 'Linked', null, t.id('outsider')),
  (t.id('o_nowhere'), 'Nowhere', null, t.id('outsider'));
insert into public.object_domains (object_id, domain_id, is_primary) values (t.id('o_linked'), t.id('d_private'), false);
insert into t.names select t.id(n), n from unnest(array['d_nospace', 'o_nospace', 'o_linked', 'o_nowhere']) n;

\ir fixtures/oracle.sql
select t.capture('before');
create table t.object_rows as select id, md5((to_jsonb(o))::text) as hash from public.objects o;
