#!/usr/bin/env bash
# Tests de la base : Postgres jetable + émulation Supabase + migrations + tests.
# Usage : tests/db/run.sh   (PGPORT/PGHOST pour utiliser un serveur déjà lancé)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-5433} -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists vtc_test" -c "create database vtc_test" 2>/dev/null
$P -d vtc_test -f "$ROOT/tests/db/supabase_shim.sql" 2>/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do $P -d vtc_test -f "$f" 2>&1 | grep -v NOTICE || true; done
for f in "$ROOT"/tests/db/tests.sql "$ROOT"/tests/db/tests_*.sql; do $P -d vtc_test -t -A -o /dev/null -f "$f"; done
$P -d vtc_test -t -A -c "select 'ÉCHEC : ' || name || ' — ' || coalesce(info,'') from t.results where not ok"
$P -d vtc_test -t -A -c "select 'Tests base de données : ' || count(*) filter (where ok) || ' réussis, ' || count(*) filter (where not ok) || ' échec(s)' from t.results"
