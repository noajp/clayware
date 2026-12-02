#!/usr/bin/env bash
# Runs the SQL tests against a PostgreSQL that exists only for them.
#
# baseline/schema.sql is not in the repository: it is the whole of production's
# access rules. Take it with baseline/extract.sql, keep it on your machine.
#
#   supabase/tests/run.sh                 every suite
#   supabase/tests/run.sh object_space    the suites named
#   supabase/tests/run.sh --keep ...      leaves the local server running and
#                                         says how to connect to it
#
# It starts a temporary server of its own (initdb; PostgreSQL 14 or later)
# that listens on a socket in a temporary folder and nothing else, and
# removes it at the end. With TEST_PGHOST it uses that server instead, only at
# localhost and only when it holds no database but the ones made here.
#
# A suite is supabase/tests/<name>.sql with the lines
#   -- from: <14-digit version of the first migration it is about>
#   -- to: <of the last one>
# It runs in a database of its own that has production's schema
# (baseline/schema.sql, no rows) and, on top, with each migration in one
# transaction as the deploy applies them:
#   1. the migrations after the baseline's version and before `from`
#   2. <name>.before.sql, if any: the rows, and what the database answered
#      before the change
#   3. the migrations from `from` to `to`
#   4. <name>.after.sql, if any: what it answers right after the change, next
#      to before
#   5. the rest of the migrations; with a line -- until: <version>, those
#      before it: what the suite says of holds no longer from there on
#   6. <name>.sql: what holds from then on
#   7. <name>.sessions.sh, if any: what two sessions at once leave (`together`)
# A file that finds something otherwise raises.
# empty_database applies the migrations after the baseline to a database
# without the product's tables, as a preview branch replays them. The three
# suites with a schema of their own (coordination_core, domain_approaches,
# import_existing_work) follow.
#
# To take the baseline again, see baseline/extract.sql; the suites whose
# `from` is not after the new baseline have done their work and go with it.
set -euo pipefail
export LC_ALL=C # versions are compared as text

here=$(cd "$(dirname "$0")" && pwd)
migrations=$(cd "$here/../migrations" && pwd)
baseline_sql="$here/baseline/schema.sql"
export PGOPTIONS="-c client_min_messages=warning"
unset PGDATABASE PGPASSFILE PGSERVICE PGURL || true

keep=false
if [ "${1:-}" = "--keep" ]; then keep=true; shift; fi
wanted=("$@")

dir=""
stop() {
  local status=$?
  if [ -n "$dir" ]; then
    if $keep; then
      echo "Server left running: PGHOST=$dir PGUSER=postgres psql -l   (stop: pg_ctl -D $dir/data stop -m immediate; rm -rf $dir)"
    else
      pg_ctl -D "$dir/data" stop -m immediate >/dev/null 2>&1 || true
      rm -rf "$dir"
    fi
  fi
  exit $status
}
trap stop EXIT

if [ -n "${TEST_PGHOST:-}" ]; then
  case "$TEST_PGHOST" in
    localhost | 127.0.0.1) ;;
    *) echo "TEST_PGHOST must be localhost: these tests create and drop databases"; exit 1 ;;
  esac
  export PGHOST="$TEST_PGHOST" PGPORT="${TEST_PGPORT:-5432}" PGUSER="${TEST_PGUSER:-postgres}"
  if [ -n "${TEST_PGPASSWORD:-}" ]; then export PGPASSWORD="$TEST_PGPASSWORD"; fi
  others=$(psql -qXAt -d postgres -c "select string_agg(datname, ' ') from pg_database
    where not datistemplate and datname <> 'postgres' and datname !~ '^(clayware_test_|alcon_(coordination|approach|import)_test$)'")
  if [ -n "$others" ]; then echo "The server at $PGHOST holds other databases ($others): not a disposable one"; exit 1; fi
else
  for c in initdb pg_ctl psql; do command -v $c >/dev/null || { echo "$c not found: install PostgreSQL 14 or later"; exit 1; }; done
  # Directly under /tmp: the path of a socket holds about 100 characters.
  dir=$(mktemp -d /tmp/clayware-test.XXXXXX)
  unset PGPORT PGPASSWORD
  export PGHOST="$dir" PGUSER=postgres
  initdb -D "$dir/data" -U postgres -A trust --encoding=UTF8 --locale=C >/dev/null
  pg_ctl -D "$dir/data" -l "$dir/log" -w -o "-k $dir -c listen_addresses='' -c fsync=off -c wal_level=logical" start >/dev/null \
    || { cat "$dir/log"; exit 1; }
fi
echo "PostgreSQL $(psql -qXAt -d postgres -c 'show server_version')"

run() { psql -qX -v ON_ERROR_STOP=1 -d "$1" "${@:2}" >/dev/null; }
# A new database, from a template (and what goes with it).
fresh() { psql -qX -d postgres -c "drop database if exists $1" >/dev/null; psql -qX -d postgres -c "create database $1 ${2:+template $2}" >/dev/null; }

# Production's schema, once; every suite copies it.
[ -f "$baseline_sql" ] || { echo "No baseline/schema.sql: take it with baseline/extract.sql (it is not in the repository)"; exit 1; }
since=$(sed -nE 's/^-- baseline-version: ([0-9]{14})$/\1/p' "$baseline_sql" | head -1)
[ -n "$since" ] || { echo "baseline/schema.sql does not say its version"; exit 1; }
# The same order of text on every server.
fresh clayware_test_platform "template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C'"
run clayware_test_platform -f "$here/baseline/platform.sql"
fresh clayware_test_baseline clayware_test_platform
PGOPTIONS="$PGOPTIONS -c check_function_bodies=off -c search_path=public,extensions" \
  run clayware_test_baseline -1 -f "$baseline_sql"
echo "baseline $since loaded"

after=$(find "$migrations" -maxdepth 1 -name '*.sql' -exec basename {} \; | sort | while read -r f; do
  if [[ "${f%%_*}" > "$since" ]]; then echo "$f"; fi; done)

apply() { # database, from version (inclusive), to version (exclusive; "<version>." is right after it)
  local f v
  for f in $after; do
    v=${f%%_*}
    if [[ ! "$v" < "$2" && "$v" < "$3" ]]; then
      run "$1" -1 -f "$migrations/$f" || { echo "FAILED applying $f to $1"; return 1; }
    fi
  done
}

# Two sessions at once: the first writes and holds its transaction open until
# the second waits for it, then commits. Both must succeed, and the second must
# have waited.
together() { # database, the first session's SQL, the second's
  local pid status=0
  run "$1" <<SQL &
begin;
$2;
select pg_advisory_xact_lock(20270219);
do \$\$
begin
  for i in 1..400 loop
    exit when exists (select 1 from pg_locks l where not l.granted and pg_backend_pid() = any (pg_blocking_pids(l.pid)));
    if i = 400 then raise exception 'the second session did not wait for the first'; end if;
    perform pg_sleep(0.05);
  end loop;
end \$\$;
commit;
SQL
  pid=$!
  run "$1" <<SQL || status=1
do \$\$
begin
  for i in 1..400 loop
    exit when exists (select 1 from pg_locks where locktype = 'advisory' and objid = 20270219 and granted
                       and database = (select oid from pg_database where datname = current_database()));
    if i = 400 then raise exception 'the first session did not write'; end if;
    perform pg_sleep(0.05);
  end loop;
end \$\$;
$3;
SQL
  wait "$pid" || status=1
  return $status
}

failed=()
passed=0
check() { # name, command...
  local name=$1; shift
  if "$@"; then echo "ok      $name"; passed=$((passed + 1)); else echo "FAILED  $name"; failed+=("$name"); fi
}
is_wanted() {
  [ ${#wanted[@]} -eq 0 ] && return 0
  local w; for w in "${wanted[@]}"; do [ "$w" = "$1" ] && return 0; done
  return 1
}

suite() {
  local name=$1 from to until db="clayware_test_$1"
  from=$(sed -nE 's/^-- from: ([0-9]{14})$/\1/p' "$here/$name.sql" | head -1)
  to=$(sed -nE 's/^-- to: ([0-9]{14})$/\1/p' "$here/$name.sql" | head -1)
  until=$(sed -nE 's/^-- until: ([0-9]{14})$/\1/p' "$here/$name.sql" | head -1)
  [ -n "$to" ] || { echo "$name.sql does not say -- to:"; return 1; }
  fresh "$db" clayware_test_baseline || return 1
  apply "$db" 00000000000000 "$from" || return 1
  if [ -f "$here/$name.before.sql" ]; then run "$db" -f "$here/$name.before.sql" || return 1; fi
  apply "$db" "$from" "$to" || return 1
  apply "$db" "$to" "$to." || return 1
  if [ -f "$here/$name.after.sql" ]; then run "$db" -f "$here/$name.after.sql" || return 1; fi
  apply "$db" "$to." "${until:-99999999999999}" || return 1
  run "$db" -f "$here/$name.sql" || return 1
  if [ -f "$here/$name.sessions.sh" ]; then . "$here/$name.sessions.sh" || return 1; fi
}
empty_database() {
  fresh clayware_test_empty clayware_test_platform && apply clayware_test_empty 00000000000000 99999999999999
}
own_schema() { # database, files...
  local db=$1 f; shift
  fresh "$db" || return 1
  for f in "$@"; do run "$db" -f "$f" || return 1; done
}

if is_wanted empty_database; then check empty_database empty_database; fi
for f in "$here"/*.sql; do
  name=$(basename "$f" .sql)
  if grep -qE '^-- from: [0-9]{14}$' "$f" && is_wanted "$name"; then check "$name" suite "$name"; fi
done
if is_wanted coordination_core; then
  check coordination_core own_schema alcon_coordination_test "$here/coordination_core_fixture.sql" \
    "$migrations"/20260906155350_coordination_core.sql "$migrations"/20260906164631_check_in_http_conflict.sql "$here/coordination_core.sql"
fi
if is_wanted domain_approaches; then check domain_approaches own_schema alcon_approach_test "$here/domain_approaches.sql"; fi
if is_wanted import_existing_work; then check import_existing_work own_schema alcon_import_test "$here/import_existing_work.sql"; fi

echo
if [ ${#failed[@]} -gt 0 ]; then echo "$passed passed, ${#failed[@]} failed: ${failed[*]}"; exit 1; fi
[ "$passed" -gt 0 ] || { echo "No suite is named ${wanted[*]}"; exit 1; }
echo "$passed passed"
