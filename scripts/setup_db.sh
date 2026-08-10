#!/usr/bin/env bash
# Set up a local Postgres for Nahj development.
#
#   ./scripts/setup_db.sh            try Docker, fall back to a native install
#   ./scripts/setup_db.sh docker     force Docker
#   ./scripts/setup_db.sh native     force a locally installed Postgres
#
# For the real database, use a hosted one instead. See README: Neon's free
# tier suits this project because it scales to zero rather than pausing.

set -euo pipefail

DB_NAME="${DB_NAME:-nahj}"
DB_USER="${DB_USER:-nahj}"
DB_PASS="${DB_PASS:-nahj}"
DB_PORT="${DB_PORT:-5432}"
CONTAINER="nahj-db"
MODE="${1:-auto}"

url() { echo "postgresql://${DB_USER}:${DB_PASS}@localhost:${DB_PORT}/${DB_NAME}"; }

write_env() {
  local db_url
  db_url="$(url)"
  if [ ! -f .env ]; then
    cp .env.example .env
    echo "created .env from .env.example"
  fi
  if grep -q '^DATABASE_URL=' .env; then
    # Portable in-place edit: BSD sed on macOS needs an argument to -i.
    sed -i.bak "s|^DATABASE_URL=.*|DATABASE_URL=${db_url}|" .env && rm -f .env.bak
  else
    echo "DATABASE_URL=${db_url}" >> .env
  fi
  echo "wrote DATABASE_URL to .env"
}

wait_ready() {
  echo -n "waiting for postgres"
  for _ in $(seq 1 30); do
    if PGPASSWORD="$DB_PASS" psql -h localhost -p "$DB_PORT" -U "$DB_USER" \
         -d "$DB_NAME" -c 'SELECT 1' >/dev/null 2>&1; then
      echo " ready"
      return 0
    fi
    echo -n "."
    sleep 1
  done
  echo
  echo "postgres did not become ready in 30s" >&2
  return 1
}

setup_docker() {
  echo "==> Docker"
  if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER"; then
    echo "container ${CONTAINER} exists, starting it"
    docker start "$CONTAINER" >/dev/null
  else
    docker run -d --name "$CONTAINER" \
      -e POSTGRES_USER="$DB_USER" \
      -e POSTGRES_PASSWORD="$DB_PASS" \
      -e POSTGRES_DB="$DB_NAME" \
      -p "${DB_PORT}:5432" \
      postgres:16 >/dev/null
    echo "created container ${CONTAINER}"
  fi
}

setup_native() {
  echo "==> native Postgres"
  if ! command -v psql >/dev/null 2>&1; then
    echo "psql not found. Install Postgres 14 or newer first:" >&2
    echo "  macOS:   brew install postgresql@16 && brew services start postgresql@16" >&2
    echo "  Ubuntu:  sudo apt install postgresql postgresql-contrib" >&2
    echo "  Windows: use Docker, or WSL2 with the Ubuntu instructions" >&2
    exit 1
  fi

  # createuser/createdb are idempotent enough with the guards below.
  psql -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'" \
    | grep -q 1 || psql -d postgres -c \
      "CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}' SUPERUSER"
  psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'" \
    | grep -q 1 || psql -d postgres -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER}"
  echo "role and database ready"
}

case "$MODE" in
  docker) setup_docker ;;
  native) setup_native ;;
  auto)
    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
      setup_docker
    else
      echo "Docker unavailable, using a native Postgres"
      setup_native
    fi
    ;;
  *) echo "usage: $0 [auto|docker|native]" >&2; exit 2 ;;
esac

wait_ready
write_env

echo
echo "==> extensions"
# pg_trgm powers Arabic instructor matching; without it the fuzzy match
# operator in normalize/instructors.py fails at query time rather than here.
PGPASSWORD="$DB_PASS" psql -h localhost -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -q <<'SQL'
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
SQL
echo "pgcrypto, pg_trgm, unaccent available"

echo
echo "==> migrations"
if command -v nahj >/dev/null 2>&1; then
  nahj migrate
else
  DATABASE_URL="$(url)" python -m nahj.cli migrate
fi

echo
echo "done. DATABASE_URL=$(url)"
echo "next:  nahj status"
