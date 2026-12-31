#!/bin/sh
# Runs inside the database container (npm run db:test). It uses a database of its own, made from the
# migrations and deleted at the end, so it never touches the local data.
set -eu
export PGUSER=daybook PGOPTIONS="--client-min-messages=notice"
name=daybook_test

dropdb --if-exists --force "$name" 2>/dev/null
createdb "$name"
trap 'dropdb --force "$name"' EXIT
export PGDATABASE="$name"

for file in /docker-entrypoint-initdb.d/*.sql; do
  psql --quiet --set ON_ERROR_STOP=1 --file "$file"
done
psql --quiet --file /test/rules.sql

# The race: 20 clients, 100 rounds, two mechanics. Every round must end with exactly two bookings.
psql --quiet --command "TRUNCATE appointments"
pgbench --no-vacuum --client 20 --jobs 4 --transactions 100 --define round=0 --file /test/race.sql >/tmp/race.log 2>&1 ||
  { cat /tmp/race.log; exit 1; }
result=$(psql --tuples-only --no-align --command "
  SELECT count(*) || ' days, ' || min(jobs) || ' to ' || max(jobs) || ' bookings a day'
  FROM (SELECT count(*) AS jobs FROM appointments GROUP BY starts_at) AS days")
[ "$result" = "100 days, 2 to 2 bookings a day" ] || { echo "the race ended with: $result"; exit 1; }
echo "ok: 20 clients asked for the same hour, 100 times: always 2 bookings, one for each mechanic"
