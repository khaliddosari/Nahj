"""Load hand-curated elective profiles into the database.

    python scripts/load_electives.py db/seed/electives.yaml

Idempotent: rerunning updates in place, so the file stays the source of truth
and a student group can keep editing it in a pull request.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

from nahj import db


def resolve_codes(codes: list[str] | None) -> list[int]:
    if not codes:
        return []
    rows = db.query("SELECT id FROM course WHERE code = ANY(%s)", (codes,))
    return [r["id"] for r in rows]


def load(path: Path) -> dict[str, int]:
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    program = data.get("program")
    admission_year = data.get("admission_year")

    catalog_id = None
    if program and admission_year:
        catalog_id = db.scalar(
            """
            SELECT c.id FROM catalog c
              JOIN program p ON p.id = c.program_id
             WHERE p.code = %s AND c.admission_year = %s
            """,
            (program, admission_year),
        )
        if catalog_id is None:
            print(
                f"warning: no catalog for {program}/{admission_year}. "
                f"Run `nahj normalize plans --admission-year {admission_year}` first "
                f"if you want pool membership recorded.",
                file=sys.stderr,
            )

    stats = {"profiles": 0, "unknown_courses": 0, "pooled": 0}
    pool_id = None
    if catalog_id:
        pool_id = db.scalar(
            """
            INSERT INTO elective_pool (catalog_id, code, name_ar, choose_count)
            VALUES (%s, 'CCIS_ELECTIVE', 'المقررات الاختيارية', 5)
            ON CONFLICT (catalog_id, code) DO UPDATE SET name_ar = EXCLUDED.name_ar
            RETURNING id
            """,
            (catalog_id,),
        )

    for entry in data.get("electives", []):
        code = entry.get("code")
        if not code:
            continue

        course_id = db.scalar("SELECT id FROM course WHERE code = %s", (code,))
        if course_id is None:
            print(f"warning: course {code} not in the catalog yet, skipping", file=sys.stderr)
            stats["unknown_courses"] += 1
            continue

        if entry.get("title_ar"):
            db.execute(
                "UPDATE course SET title_ar = COALESCE(title_ar, %s) WHERE id = %s",
                (entry["title_ar"], course_id),
            )

        db.execute(
            """
            INSERT INTO course_profile
                (course_id, summary_ar, topics, assessment, has_project, project_weight,
                 math_intensity, programming_intensity, theory_intensity,
                 estimated_weekly_hours, pairs_well_with, pairs_badly_with,
                 advice_ar, curated_by, curated_at, source_note)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now(), %s)
            ON CONFLICT (course_id) DO UPDATE SET
                summary_ar             = EXCLUDED.summary_ar,
                topics                 = EXCLUDED.topics,
                assessment             = EXCLUDED.assessment,
                has_project            = EXCLUDED.has_project,
                project_weight         = EXCLUDED.project_weight,
                math_intensity         = EXCLUDED.math_intensity,
                programming_intensity  = EXCLUDED.programming_intensity,
                theory_intensity       = EXCLUDED.theory_intensity,
                estimated_weekly_hours = EXCLUDED.estimated_weekly_hours,
                pairs_well_with        = EXCLUDED.pairs_well_with,
                pairs_badly_with       = EXCLUDED.pairs_badly_with,
                advice_ar              = EXCLUDED.advice_ar,
                curated_by             = EXCLUDED.curated_by,
                curated_at             = now(),
                source_note            = EXCLUDED.source_note
            """,
            (
                course_id,
                entry.get("summary_ar") or None,
                json.dumps(entry.get("topics") or [], ensure_ascii=False),
                json.dumps(entry.get("assessment") or {}, ensure_ascii=False),
                entry.get("has_project"),
                entry.get("project_weight"),
                entry.get("math_intensity"),
                entry.get("programming_intensity"),
                entry.get("theory_intensity"),
                entry.get("estimated_weekly_hours"),
                resolve_codes(entry.get("pairs_well_with")),
                resolve_codes(entry.get("pairs_badly_with")),
                entry.get("advice_ar") or None,
                entry.get("curated_by") or None,
                entry.get("source_note") or None,
            ),
        )
        stats["profiles"] += 1

        if pool_id:
            db.execute(
                """
                INSERT INTO elective_pool_course (pool_id, course_id)
                VALUES (%s, %s) ON CONFLICT DO NOTHING
                """,
                (pool_id, course_id),
            )
            stats["pooled"] += 1

    return stats


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    path = Path(sys.argv[1])
    if not path.exists():
        print(f"no such file: {path}", file=sys.stderr)
        return 1
    print(load(path))
    return 0


if __name__ == "__main__":
    sys.exit(main())
