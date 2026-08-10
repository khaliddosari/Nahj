-- 001_extensions.sql
-- Base extensions. pg_trgm is what makes cross-source Arabic instructor
-- matching possible; unaccent helps with Latin-script name variants.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
