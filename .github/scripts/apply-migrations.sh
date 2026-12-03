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
# A version belongs to one file. Two files of the repository with the same
# version, or a file whose version the history already has under another
# name, stop the run: the second would count as applied and never run.
#
# usage: apply-migrations.sh [--dry-run] --since <14-digit version> [--added <files the change added>...]
#        apply-migrations.sh [--dry-run] supabase/migrations/<file>.sql ...
# With --added, a file the change added below --since stops the run: it
# would never be applied (rename it to a version at or after --since).
# needs: SUPABASE_ACCESS_TOKEN, PROJECT_REF (not for --dry-run), curl, jq, sha256sum
set -euo pipefail

dry=false
if [ "${1:-}" = "--dry-run" ]; then dry=true; shift; fi
dir="supabase/migrations"
if [ "${1:-}" = "--since" ]; then
  since="${2:?--since needs a version}"
  [[ "$since" =~ ^[0-9]{14}$ ]] || { echo "::error::--since takes a 14-digit version"; exit 1; }
  shift 2
  if [ "${1:-}" = "--added" ]; then
    shift
    for a in "$@"; do
      v=$(basename "$a"); v=${v%%_*}
      if [[ "$v" < "$since" ]]; then
        echo "::error::$a was added with a version before $since, so it would never be applied: rename it to a version at or after $since"; exit 1
      fi
    done
  fi
  files=$(find "$dir" -maxdepth 1 -name '*.sql' | sort | while read -r f; do
    v=$(basename "$f"); v=${v%%_*}; [[ ! "$v" < "$since" ]] && echo "$f"; done || true)
else
  files=$(printf '%s\n' "$@" | sed '/^$/d' | sort)
fi
[ -n "$files" ] || { echo "No migration to apply."; exit 0; }

# Two branches can each take the same next number and both pass their own CI.
twice=$(find "$dir" -maxdepth 1 -name '*.sql' -exec basename {} .sql \; | sed -E 's/^([0-9]{14})_.*$/\1/' | sort | uniq -d)
if [ -n "$twice" ]; then
  echo "::error::more than one migration has the version $(echo $twice): rename all but one, or the others would never be applied"; exit 1
fi

api="https://api.supabase.com/v1/projects/${PROJECT_REF:-}/database/query"
# The SQL goes through pipes: as one argument of a command, it could be no
# longer than 128 KB on Linux (printf is the shell's own, and has no limit).
query() {
  local out
  if ! out=$(printf '%s' "$1" | jq -Rs '{query: .}' | curl -sS --fail-with-body -X POST "$api" \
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
  # How many files of the repository are named exactly <version>_<name>.
  shared=$(find "$dir" -maxdepth 1 -name '*.sql' -exec basename {} .sql \; | sed -E 's/^[0-9]{14}_//' | grep -cx "$name" || true)
  if [ "$shared" = "1" ]; then
    mine="name = '$name'"; match="version = '$version' or $mine"
  else
    mine="version = '$version' and name = '$name'"; match="version = '$version'"
  fi
  if $dry; then echo "would apply $base unless the history has: $match"; continue; fi

  seen=$(query "select count(*)::int as n from supabase_migrations.schema_migrations where $match" | jq -r '.[0].n // empty')
  if ! [[ "$seen" =~ ^[0-9]+$ ]]; then
    echo "::error::could not read the migration history (unexpected answer); nothing more is applied"; exit 1
  fi
  if [ "$seen" != "0" ]; then
    # Applied under this name, or is it another file that took the version?
    other=$(query "select coalesce((select string_agg(h.name, ', ') from supabase_migrations.schema_migrations h
      where h.version = '$version' and h.name <> '$name'
        and not exists (select 1 from supabase_migrations.schema_migrations m where $mine)), '') as other" | jq -r '.[0].other')
    if [ -n "$other" ] && [ "$other" != "null" ]; then
      echo "::error::$f: the migration history has version $version as $other, so $name would never be applied: rename the file to a version nothing has taken"; exit 1
    fi
    echo "skip $base (in the migration history)"; continue
  fi

  # One request is one transaction: a file that ends it, or holds what
  # cannot run inside one, would be half applied or always fail. Read
  # without its -- comments. Asked only of a file not applied yet, so one
  # applied by hand never stops a run.
  if sed -E 's/--.*$//' "$f" | grep -qiE '^[[:space:]]*((begin|start|commit|rollback)([[:space:]]+(transaction|work))?|end[[:space:]]+(transaction|work))[[:space:]]*;|(index|reindex|partition)[^;]*[[:space:]]concurrently|^[[:space:]]*(vacuum|alter[[:space:]]+system)[[:space:]]'; then
    echo "::error::$f holds a transaction statement, CONCURRENTLY, VACUUM or ALTER SYSTEM: apply it by hand (MCP apply_migration, named $name), and the next run skips it"; exit 1
  fi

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
