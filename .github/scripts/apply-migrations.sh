#!/usr/bin/env bash
# Applies to the production database every migration of the repository
# from a version on that its migration history does not have yet, in the
# order of their names, through the Supabase Management API.
# deploy-functions.yml runs it before any function is deployed. Because it
# compares the whole folder with the history (not one change's diff), a
# migration a skipped or failed run left out — or a file fixed after it
# failed — is applied by the next run.
#
# A file counts as applied when the history has its version, or has its
# name and no other file of the repository has that name: one applied by
# hand (MCP apply_migration records the name, with the day it was applied
# as the version) is not applied twice, and a name used again by a new
# file does not hide it. Each file and its line in the history go in one
# request, which the database runs as one transaction: a file that fails
# leaves nothing behind, and the files after it are not applied.
#
# usage: apply-migrations.sh [--dry-run] --since <14-digit version>
#        apply-migrations.sh [--dry-run] supabase/migrations/<file>.sql ...
# needs: SUPABASE_ACCESS_TOKEN, PROJECT_REF (not for --dry-run), curl, jq, sha256sum
set -euo pipefail

dry=false
if [ "${1:-}" = "--dry-run" ]; then dry=true; shift; fi
dir="supabase/migrations"
if [ "${1:-}" = "--since" ]; then
  since="${2:?--since needs a version}"
  [[ "$since" =~ ^[0-9]{14}$ ]] || { echo "::error::--since takes a 14-digit version"; exit 1; }
  files=$(find "$dir" -maxdepth 1 -name '*.sql' | sort | while read -r f; do
    v=$(basename "$f"); v=${v%%_*}; [[ ! "$v" < "$since" ]] && echo "$f"; done || true)
else
  files=$(printf '%s\n' "$@" | sed '/^$/d' | sort)
fi
[ -n "$files" ] || { echo "No migration to apply."; exit 0; }

api="https://api.supabase.com/v1/projects/${PROJECT_REF:-}/database/query"
query() {
  local out
  if ! out=$(jq -n --arg q "$1" '{query: $q}' | curl -sS --fail-with-body -X POST "$api" \
      -H "Authorization: Bearer ${SUPABASE_ACCESS_TOKEN:?SUPABASE_ACCESS_TOKEN is not set}" \
      -H 'Content-Type: application/json' --data-binary @-); then
    echo "$out" >&2
    return 1
  fi
  printf '%s' "$out"
}

for f in $files; do
  base=$(basename "$f" .sql)
  version=${base%%_*}
  name=${base#*_}
  # The name goes into SQL below: only the shape migrations are named in.
  if ! [[ "$version" =~ ^[0-9]{14}$ && "$name" =~ ^[a-z0-9_]+$ ]]; then
    echo "::error::$f: a migration is named <14 digits>_<lowercase_name>.sql"; exit 1
  fi
  # One request is one transaction: a file that ends it, or holds what cannot
  # run inside one, would be half applied.
  if grep -qiE '^[[:space:]]*(begin|commit|rollback|start transaction)[[:space:]]*;|index[[:space:]]+concurrently|view[[:space:]]+concurrently' "$f"; then
    echo "::error::$f: holds a transaction statement or CONCURRENTLY; apply it by hand (MCP apply_migration, named $name)"; exit 1
  fi
  shared=$(find "$dir" -maxdepth 1 -name "*_${name}.sql" | wc -l | tr -d ' ')
  if [ "$shared" = "1" ]; then match="version = '$version' or name = '$name'"; else match="version = '$version'"; fi
  if $dry; then echo "would apply $base unless the history has: $match"; continue; fi

  seen=$(query "select count(*)::int as n from supabase_migrations.schema_migrations where $match" | jq -r '.[0].n // empty')
  if ! [[ "$seen" =~ ^[0-9]+$ ]]; then
    echo "::error::could not read the migration history (unexpected answer); nothing more is applied"; exit 1
  fi
  if [ "$seen" != "0" ]; then echo "skip $base (in the migration history)"; continue; fi

  sql=$(cat "$f")
  # A dollar-quote tag the file cannot contain: its own hash.
  tag="m$(sha256sum "$f" | cut -c1-16)"
  echo "::group::apply $base"
  if ! query "$sql
;
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('$version', '$name', array[\$$tag\$$sql\$$tag\$]);" >/dev/null; then
    echo "::endgroup::"
    echo "::error::$base failed (its SQL error is above); it and the migrations after it are not applied, and no function is deployed"
    exit 1
  fi
  echo "::endgroup::"
  echo "applied $base"
done
