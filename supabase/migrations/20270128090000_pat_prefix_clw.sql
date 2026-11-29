-- Personal access tokens are issued as clw_pat_… (Clayware) instead of
-- alc_pat_… (the product's former name). Tokens already issued keep
-- working: they are looked up by their hash, and the Edge Functions accept
-- both prefixes. The functions that refuse to store a Clayware token as a
-- connector or site secret now catch both prefixes.
--
-- Each function is rewritten from its live definition (pg_get_functiondef),
-- changing only that one expression, so nothing else in it can drift from
-- what is deployed. A function whose expression is not found stops the
-- migration. Run twice, it changes nothing: a function already carrying
-- clw_pat_ is skipped. On an empty database (preview branches) none of the
-- functions exist and nothing runs.

do $$
declare
  r record;
  def text;
  changed text;
begin
  for r in
    select p.oid, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('create_personal_access_token', 'set_integration_oauth_client_secret',
                         'set_integration_secret', 'set_site_credential_by_origin', 'stash_credential_once')
       and p.prosrc like '%alc_pat_%'
       and p.prosrc not like '%clw_pat_%'
  loop
    def := pg_get_functiondef(r.oid);
    if r.proname = 'create_personal_access_token' then
      changed := replace(def, $q$v_token := 'alc_pat_' ||$q$, $q$v_token := 'clw_pat_' ||$q$);
    else
      changed := regexp_replace(def,
        $q$position\('alc_pat_' in (p_[a-z_]+)\) > 0$q$,
        $q$(position('alc_pat_' in \1) > 0 or position('clw_pat_' in \1) > 0)$q$, 'g');
    end if;
    if changed = def then
      raise exception 'pat prefix: % was not rewritten; its definition no longer has the expected expression', r.proname;
    end if;
    execute changed;
  end loop;
end $$;
