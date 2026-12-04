-- set_integration_secret: the clear path learns the OAuth guard the
-- set path already has (benchmark F4 / FM-06).
--
-- The set path refuses a typed credential for an OAuth connection —
-- its credential comes only from the sign-in. The clear path (a null
-- or empty p_secret) had no such guard: it deletes the Vault secret
-- named for the row and nulls secret_id / external_account, whatever
-- the row's auth_type. For an OAuth row that secret is the sign-in's
-- token set, so a generic "clear the credential" call — the typed-
-- credential door — silently destroyed the sign-in, with the row left
-- claiming a preset whose credential no flow would restore short of
-- signing in again.
--
-- An OAuth connection's credential is removed by its own machinery:
-- store_integration_oauth_token (service role) clears the tokens on
-- revoke, and deleting the row drops the secret by trigger. Nothing
-- legitimate clears an OAuth secret through this RPC, so the clear
-- path now refuses OAuth rows with the same 22023 the set path uses,
-- and says where the removal lives instead.
--
-- The body is the function's current definition, unchanged but for
-- the guard in the clear branch.

create or replace function public.set_integration_secret(p_integration_id uuid, p_secret text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $function$
    declare
      v_space uuid;
      v_auth text;
      v_secret_id uuid;
      v_name text := 'integration:' || p_integration_id::text;
    begin
      select activity_space_id, auth_type into v_space, v_auth from public.integrations where id = p_integration_id;
      if v_space is null or not public.is_activity_space_owner(v_space) then
        raise exception 'not allowed' using errcode = '42501';
      end if;
      if p_secret is not null and (position('alc_pat_' in p_secret) > 0 or position('clw_pat_' in p_secret) > 0) then
        raise exception 'An Alcon personal access token cannot be used as an integration credential.' using errcode = '22023';
      end if;
      if v_auth = 'oauth' and p_secret is not null and length(p_secret) > 0 then
        raise exception 'This connection signs in with OAuth; its credential cannot be entered.' using errcode = '22023';
      end if;
      select id into v_secret_id from vault.secrets where name = v_name;
      if p_secret is null or length(p_secret) = 0 then
        -- An OAuth row's secret is its token set, held by the sign-in
        -- flow (store_integration_oauth_token); clearing it here would
        -- delete the tokens through the typed-credential door.
        if v_auth = 'oauth' then
          raise exception 'This connection signs in with OAuth; disconnect it to remove its credential.' using errcode = '22023';
        end if;
        if v_secret_id is not null then delete from vault.secrets where id = v_secret_id; end if;
        update public.integrations set secret_id = null, external_account = null, updated_at = now() where id = p_integration_id;
        return;
      end if;
      if v_secret_id is null then
        v_secret_id := vault.create_secret(p_secret, v_name, 'Alcon integration credential');
      else
        perform vault.update_secret(v_secret_id, p_secret);
      end if;
      update public.integrations set secret_id = v_secret_id, updated_at = now() where id = p_integration_id;
    end
$function$;

revoke all on function public.set_integration_secret(uuid, text) from public, anon;
grant execute on function public.set_integration_secret(uuid, text) to authenticated;
