-- 013_elective_pool_kind.sql
-- elective_pool had no way to say what kind of requirement it satisfies, so
-- the one thing a student most needs to know about a pool was computed and
-- then dropped on the floor at import time.
--
-- The 1447 plan gives a CS student seven pools. Two of them are the ones that
-- matter (3 of 19 departmental electives, 3 of 13 college free electives) and
-- five are university requirements. Those are different decisions taken for
-- different reasons, and with no kind column the only way to tell them apart
-- on a page was the Arabic name, which is prose from a report rather than
-- something to branch on.
--
-- catalog_requirement.kind could not stand in for it. A pool's courses are
-- candidates, not requirements, so they deliberately have no row there; a
-- query that inferred a pool's kind by joining through that table returned
-- null for every pool, which is exactly what happened.
--
-- Nullable, with no default. `normalisePlan` returns null for a block whose
-- kind it could not establish, and that is a real answer rather than a
-- missing one: it means a human should look at the block. Defaulting it to
-- any of the five would fabricate the distinction this column exists to
-- record.
ALTER TABLE elective_pool ADD COLUMN kind requirement_kind;

COMMENT ON COLUMN elective_pool.kind IS
    'Which requirement this pool satisfies. NULL means the source did not say, which is a reviewable state rather than a default.';
