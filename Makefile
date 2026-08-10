.PHONY: help install dev db migrate reset test lint smoke scrape normalize banner status clean

help:
	@echo "Nahj"
	@echo ""
	@echo "  make install     install runtime dependencies"
	@echo "  make dev         install everything including Banner and transcript extras"
	@echo "  make db          set up a local Postgres, extensions, .env and schema"
	@echo "  make migrate     apply schema migrations"
	@echo "  make reset       drop and recreate the schema (local only)"
	@echo "  make test        unit tests"
	@echo "  make smoke       end-to-end test against the database"
	@echo "  make lint        ruff"
	@echo ""
	@echo "  make scrape      run the automated scrapers"
	@echo "  make normalize   fold raw snapshots into typed tables"
	@echo "  make banner      capture Banner sections (opens a browser, needs you)"
	@echo "  make status      pipeline health, storage and LLM spend"

install:
	pip install -e .

dev:
	pip install -e ".[dev,banner,transcript]"
	playwright install chromium

# Docker if it is running, otherwise a natively installed Postgres.
# Creates the role and database, enables pgcrypto/pg_trgm/unaccent,
# writes DATABASE_URL into .env, and applies the migrations.
db:
	./scripts/setup_db.sh

migrate:
	nahj migrate

reset:
	nahj migrate --reset

test:
	pytest -q

lint:
	ruff check nahj tests scripts

smoke:
	python scripts/smoke_test.py

scrape:
	nahj scrape all

normalize:
	nahj normalize ratings

banner:
	nahj banner capture

status:
	nahj status

clean:
	find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
	rm -rf .pytest_cache .ruff_cache *.egg-info
