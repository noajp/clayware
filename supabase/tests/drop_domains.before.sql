-- The rows of fixtures/work.sql as they are once their Domains are gone.
alter table public.domains disable trigger no_domains;
\ir fixtures/work.sql
\ir fixtures/oracle.sql
update public.domains set privacy = 'workspace';
update public.objects set domain_id = null;
delete from public.domains;
alter table public.domains enable trigger no_domains;
select t.capture('before');
