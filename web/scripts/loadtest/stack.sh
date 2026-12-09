#!/usr/bin/env bash
# A local Supabase for scripts/loadtest/run.mjs, with production's schema and
# none of its rows.
#
#   scripts/loadtest/stack.sh <dir>                start it in <dir> (made if missing)
#   scripts/loadtest/stack.sh <dir> <schema.sql>   also load a schema
#
# <schema.sql> is what supabase/tests/baseline/extract.sql returns when run
# read-only on production (the Supabase MCP's execute_sql): the catalog, never a
# row. Keep it out of the repository: it is the whole of the access rules.
# Needs Docker (Colima is enough) and the Supabase CLI.
set -euo pipefail

dir=${1:?usage: stack.sh <dir> [schema.sql]}
schema=${2:-}
mkdir -p "$dir"
cd "$dir"

[ -f supabase/config.toml ] || supabase init --yes >/dev/null
# Only what the load test touches: the database, Realtime, PostgREST and Auth.
supabase start -x studio,imgproxy,inbucket,edge-runtime,logflare,vector,supavisor,storage-api,postgres-meta

if [ -n "$schema" ]; then
  db=$(supabase status -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).DB_URL))')
  psql "$db" -q -v ON_ERROR_STOP=1 <<'SQL'
create schema if not exists alcon_internal;
create schema if not exists alcon_approach_internal;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'alcon_oauth_client') then create role alcon_oauth_client nologin noinherit; end if;
end $$;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pg_net;
SQL
  { echo 'set check_function_bodies = off;'; cat "$schema"; } | psql "$db" -q -v ON_ERROR_STOP=0 > schema.log 2>&1
  psql "$db" -q -c "notify pgrst, 'reload schema'"
  echo "schema loaded; errors, if any, are in $dir/schema.log"
fi
supabase status
