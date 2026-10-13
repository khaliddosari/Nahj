-- 016_banner_prerequisites_source.sql
-- Banner's prerequisite table as a source of its own.
--
-- It is a different capture from the course listing that `banner_catalog`
-- names: another endpoint, taken on another day, and the one registration
-- checks. A group derived from it says so in `derived_from`, and its
-- freshness is tracked apart from the listing's, so a newer listing never
-- makes old prerequisite rules look current.
--
-- Postgres allows ADD VALUE inside the migration's transaction as long as
-- nothing in the same transaction uses the new value, and nothing here does.

ALTER TYPE source_kind ADD VALUE IF NOT EXISTS 'banner_prerequisites';
