#!/usr/bin/env bash
set -euo pipefail

container=${1:?Pass the disposable Playwright PostgreSQL container ID}
source_db=getoffer_e2e
restore_db=getoffer_e2e_restore

docker exec "$container" createdb -U postgres "$restore_db"
trap 'docker exec "$container" dropdb -U postgres "$restore_db"' EXIT

docker exec "$container" pg_dump -U postgres -Fc "$source_db" |
  docker exec -i "$container" pg_restore -U postgres --exit-on-error -d "$restore_db"

check() {
  docker exec "$container" psql -XAt -v ON_ERROR_STOP=1 -U postgres -d "$1" \
    -c 'select count(*) from drizzle.__drizzle_migrations' \
    -c 'select count(*) from gfo_user'
}

source_counts=$(check "$source_db")
restore_counts=$(check "$restore_db")
diff -u <(printf '%s\n' "$source_counts") <(printf '%s\n' "$restore_counts")
docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d "$restore_db" \
  < scripts/e2e/check-hybrid-search.sql
