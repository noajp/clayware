#!/usr/bin/env bash
# Applies migration files to the production database, in the order of their
# names, through the Supabase Management API (deploy-functions.yml runs it
# for the files a change added to main, before any function is deployed).
#
# A file is skipped when the migration history already has its name or its
# version: one applied by hand (MCP apply_migration records the name with
# the day it was applied as the version) is not applied twice. Each file
# and its line in the history go in one request, which the database runs
# as one transaction: a file that fails leaves nothing behind, and the
# files after it are not applied.
#
# usage: apply-migrations.sh [--dry-run] supabase/migrations/<14 digits>_<name>.sql ...
# needs: SUPABASE_ACCESS_TOKEN, PROJECT_REF, curl, jq, sha256sum
set -euo pipefail

dry=false
if [ "${1:-}" = "--dry-run" ]; then dry=true; shift; fi
[ "$#" -gt 0 ] || { echo "No migration to apply."; exit 0; }

api="https://api.supabase.com/v1/projects/${PROJECT_REF:?PROJECT_REF is not set}/database/query"
query() {
  jq -n --arg q "$1" '{query: $q}' | curl -sS --fail-with-body -X POST "$api" \
    -H "Authorization: Bearer ${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is not set}" \
    -H 'Content-Type: application/json' --data-binary @-
}

for f in $(printf '%s\n' "$@" | sort); do
  base=$(basename "$f" .sql)
  version=${base%%_*}
  name=${base#*_}
  # The name goes into SQL below: only the shape migrations are named in.
  if ! [[ "$version" =~ ^[0-9]{14}$ && "$name" =~ ^[a-z0-9_]+$ ]]; then
    echo "::error::$f: a migration is named <14 digits>_<lowercase_name>.sql"; exit 1
  fi
  if $dry; then echo "would apply $base (if the history has neither $version nor $name)"; continue; fi

  seen=$(query "select count(*)::int as n from supabase_migrations.schema_migrations where name = '$name' or version = '$version'" | jq -r '.[0].n')
  if [ "$seen" != "0" ]; then echo "skip $base (already in the migration history)"; continue; fi

  sql=$(cat "$f")
  # A dollar-quote tag the file cannot contain: its own hash.
  tag="m$(sha256sum "$f" | cut -c1-16)"
  echo "::group::apply $base"
  query "$sql
;
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('$version', '$name', array[\$$tag\$$sql\$$tag\$]);" >/dev/null
  echo "::endgroup::"
  echo "applied $base"
done
