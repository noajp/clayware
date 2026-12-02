-- The built-in harnesses say Portfolio, the name the product gives it. Copies
-- Spaces took of the default one are renamed while they still carry that
-- exact name; a name a Space chose itself is left alone. Their text is updated
-- by whoever installed them: the entry's version goes up.
--
-- Guarded: preview branches replay this on an empty database.

do $$
begin
  if to_regclass('public.catalog_items') is not null then
    execute $sql$
      update public.catalog_items
      set name = replace(name, 'Strategy', 'Portfolio'),
          description = replace(description, 'Strategy', 'Portfolio'),
          body = replace(body, 'Strategy', 'Portfolio'),
          version = version + 1,
          updated_at = now()
      where id in ('def.strategy-default', 'def.collect-candidates', 'def.compare-report', 'def.competitor-research')
        and (name like '%Strategy%' or description like '%Strategy%' or body like '%Strategy%')
    $sql$;
  else
    raise notice 'catalog_items rename skipped: table not present';
  end if;

  if to_regclass('public.definitions') is not null then
    execute $sql$
      update public.definitions
      set name = 'Portfolio の進め方（Clayware の既定）'
      where name = 'Strategy の進め方（Clayware の既定）'
    $sql$;
  else
    raise notice 'definitions rename skipped: table not present';
  end if;
end $$;
