"""End-to-end smoke test against a live database.

Exercises the real code paths with synthetic data: raw snapshot dedupe,
plan normalisation, instructor matching across sources, rating history, and
database-backed eligibility. No network, no LLM calls, no cost.

    DATABASE_URL=postgresql://... python scripts/smoke_test.py
"""

from __future__ import annotations

import json
import logging
import sys

from nahj import db, migrate
from nahj.engine import eligibility
from nahj.ingest.base import Snapshot, Source
from nahj.normalize import plans, ratings

logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")

PASS, FAIL = "  ok  ", " FAIL "
failures: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> None:
    print(f"[{PASS if condition else FAIL}] {label}{(' - ' + detail) if detail else ''}")
    if not condition:
        failures.append(label)


# --- fixtures -----------------------------------------------------------

PLAN_HTML = """
<html><body>
<h3>المقررات الإجبارية</h3>
<table>
  <tr><th>رمز المقرر</th><th>اسم المقرر</th><th>الوحدات</th><th>المتطلب السابق</th></tr>
  <tr><td>عال 1110</td><td>مقدمة في علوم الحاسب</td><td>3</td><td>لا يوجد</td></tr>
  <tr><td>عال 1140</td><td>برمجة الحاسب 1</td><td>4</td><td>عال 1110</td></tr>
  <tr><td>عال 1141</td><td>برمجة الحاسب 2</td><td>4</td><td>عال 1140</td></tr>
  <tr><td>عال 2104</td><td>التراكيب المتقطعة</td><td>3</td><td>عال 1140 أو عال 1141</td></tr>
</table>
<h3>المقررات الاختيارية</h3>
<table>
  <tr><th>رمز المقرر</th><th>اسم المقرر</th><th>الوحدات</th><th>المتطلب السابق</th></tr>
  <tr><td>عال 4301</td><td>الذكاء الاصطناعي</td><td>3</td><td>عال 2104 + اجتياز 90 ساعة</td></tr>
  <tr><td>عال 4302</td><td>أمن المعلومات</td><td>3</td><td>عال 1141</td></tr>
  <tr><td>عال 4303</td><td>الرسوم الحاسوبية</td><td>3</td><td>موافقة القسم</td></tr>
</table>
</body></html>
"""


class FakePlanSource(Source):
    source = "sharepoint_plan"

    def fetch(self):
        from nahj.ingest.plans_sharepoint import parse_plan_tables

        yield Snapshot(
            key="sharepoint:department:CS",
            url="https://example.test/cs",
            payload={
                "program_code": "CS",
                "name_ar": "قسم علوم الحاسب",
                "name_en": "Computer Science",
                "html": PLAN_HTML,
                "tables": parse_plan_tables(PLAN_HTML),
            },
        )


class FakeUnirateSource(Source):
    source = "unirate"

    def fetch(self):
        people = [
            ("ZD9EQ6q6dI", "د. محمد بن عبد الله العتيبي", 88.0, 41),
            ("ymQpC8X3M6", "أ. سارة القحطاني", 72.5, 18),
            ("v0EjrVuaWw", "د. خالد الشمري", 91.0, 63),
        ]
        for ext_id, name, pct, count in people:
            yield Snapshot(
                key=f"unirate:doctor:{ext_id}",
                url=f"https://unirate.xyz/doctor/{ext_id}",
                payload={
                    "external_id": ext_id,
                    "raw_name": name,
                    "score_percent": pct,
                    "score_five": round(pct / 20, 2),
                    "review_count": count,
                    "department": "علوم الحاسب",
                    "url": f"https://unirate.xyz/doctor/{ext_id}",
                },
            )


class FakeQeeemSource(Source):
    source = "qeeem"

    def fetch(self):
        # Deliberately written differently from unirate: no titles, alef
        # variants, 'عبدالله' joined, 'بن' dropped. Same three people.
        people = [
            ("q-101", "محمد عبدالله العتيبي", 4.3, 22),
            ("q-102", "ساره القحطاني", 3.6, 9),
            ("q-103", "خالد الشمرى", 4.6, 31),
            ("q-104", "محمد الشمري", 3.1, 7),  # a genuinely different person
        ]
        for ext_id, name, score, count in people:
            yield Snapshot(
                key=f"qeeem:lecturer:{ext_id}",
                url=f"https://qeeem.com/imamu/{ext_id}",
                payload={
                    "external_id": ext_id,
                    "raw_name": name,
                    "score_raw": score,
                    "score_five": score,
                    "review_count": count,
                    "department": "علوم الحاسب",
                },
            )


# --- the run ------------------------------------------------------------

def main() -> int:
    print("\n=== schema ===")
    migrate.run()
    tables = db.scalar(
        "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
    )
    check("migrations applied", tables > 15, f"{tables} tables and views")

    print("\n=== raw layer ===")
    result = FakePlanSource(triggered_by="smoke").run()
    check("plan snapshot stored", result.changed == 1, f"changed={result.changed}")

    again = FakePlanSource(triggered_by="smoke").run()
    check(
        "identical content is deduped, not re-stored",
        again.changed == 0 and again.fetched == 1,
        f"fetched={again.fetched} changed={again.changed}",
    )

    print("\n=== plan normalisation ===")
    stats = plans.run(admission_year=1445)
    check("courses created", stats["courses"] >= 7, json.dumps(stats))
    check("prerequisite groups created", stats["prereq_groups"] >= 4)
    check("unparseable rule flagged, not dropped", stats["flagged"] == 1)

    cs4301 = db.query_one("SELECT id FROM course WHERE code = 'CS4301'")
    check("Arabic subject prefix mapped to CS", cs4301 is not None)

    elective_count = db.scalar(
        """
        SELECT count(*) FROM catalog_requirement cr
        WHERE cr.kind = 'program_elective'
        """
    )
    check("electives classified from table heading", elective_count == 3, f"{elective_count} found")

    or_group = db.query_one(
        """
        SELECT array_agg(rc.code ORDER BY rc.code) AS options
          FROM prerequisite_group pg
          JOIN course c  ON c.id = pg.course_id AND c.code = 'CS2104'
          JOIN prerequisite_option po ON po.group_id = pg.id
          JOIN course rc ON rc.id = po.requires_course_id
         GROUP BY pg.id
        """
    )
    check(
        "OR prerequisite kept both options",
        or_group and set(or_group["options"]) == {"CS1140", "CS1141"},
        str(or_group and or_group["options"]),
    )

    credit_rule = db.scalar(
        """
        SELECT min_completed_credits FROM prerequisite_group pg
          JOIN course c ON c.id = pg.course_id AND c.code = 'CS4301'
         WHERE min_completed_credits IS NOT NULL
        """
    )
    check("credit-hour threshold parsed", float(credit_rule or 0) == 90.0, str(credit_rule))

    print("\n=== instructor matching ===")
    FakeUnirateSource(triggered_by="smoke").run()
    FakeQeeemSource(triggered_by="smoke").run()
    ratings.run()

    total = db.scalar("SELECT count(*) FROM instructor")
    check(
        "same person across sources merged into one record",
        total == 4,
        f"{total} instructors from 3 unirate + 4 qeeem entries (expected 4)",
    )

    otaibi = db.query_one(
        """
        SELECT i.id, i.canonical_name_ar, count(DISTINCT a.source) AS sources
          FROM instructor i
          JOIN instructor_alias a ON a.instructor_id = i.id
         WHERE i.normalized_key LIKE '%العتيبي%'
         GROUP BY i.id, i.canonical_name_ar
        """
    )
    check(
        "titled and untitled forms unified",
        otaibi and otaibi["sources"] == 2,
        otaibi and f"{otaibi['canonical_name_ar']} has {otaibi['sources']} sources",
    )

    shamri = db.scalar(
        "SELECT count(*) FROM instructor WHERE normalized_key LIKE '%الشمري%'"
    )
    check(
        "different given names kept apart",
        shamri == 2,
        f"خالد الشمري and محمد الشمري -> {shamri} records (expected 2)",
    )

    both = db.scalar(
        """
        SELECT count(*) FROM (
            SELECT instructor_id FROM instructor_rating_current
            GROUP BY instructor_id HAVING count(DISTINCT source) = 2
        ) t
        """
    )
    check("ratings from both sources kept separately", both == 3, f"{both} instructors with 2 sources")

    print("\n=== rating history ===")
    before = db.scalar("SELECT count(*) FROM instructor_rating")
    ratings.run()
    after = db.scalar("SELECT count(*) FROM instructor_rating")
    check("unchanged ratings do not create duplicate rows", before == after, f"{before} -> {after}")

    print("\n=== eligibility, database-backed ===")
    catalog_id = db.scalar("SELECT id FROM catalog LIMIT 1")
    user_id = db.scalar(
        "INSERT INTO app_user (email) VALUES ('smoke@test.local') RETURNING id"
    )
    program_id = db.scalar("SELECT id FROM program WHERE code = 'CS'")
    db.execute(
        """
        INSERT INTO student (user_id, program_id, admission_year, catalog_id,
                             gpa, completed_credits, current_level)
        VALUES (%s, %s, 1445, %s, 4.2, 95, 7)
        """,
        (user_id, program_id, catalog_id),
    )
    for code, grade in [("CS1110", "A"), ("CS1140", "B+"), ("CS1141", "B"), ("CS2104", "C")]:
        db.execute(
            """
            INSERT INTO student_course (user_id, course_id, raw_course_code, grade, credits, status)
            VALUES (%s, (SELECT id FROM course WHERE code = %s), %s, %s, 3, 'completed')
            """,
            (user_id, code, code, grade),
        )

    results = eligibility.eligible_electives(str(user_id))
    by_code = {r["code"]: r for r in results}
    check("all three electives evaluated", len(results) == 3, str(sorted(by_code)))
    check(
        "CS4301 eligible: prereq met and 95 >= 90 hours",
        by_code["CS4301"]["eligible"],
        str(by_code["CS4301"]["satisfied"]),
    )
    check("CS4302 eligible: CS1141 passed", by_code["CS4302"]["eligible"])
    check(
        "CS4303 flagged uncertain, not silently allowed",
        not by_code["CS4303"]["trustworthy"],
        str(by_code["CS4303"]["uncertain"]),
    )

    print("\n=== failing grade handling ===")
    db.execute(
        "UPDATE student_course SET grade = 'F' WHERE user_id = %s AND raw_course_code = 'CS1141'",
        (user_id,),
    )
    results2 = {r["code"]: r for r in eligibility.eligible_electives(str(user_id))}
    check(
        "failed prerequisite blocks the elective",
        not results2["CS4302"]["eligible"],
        str(results2["CS4302"]["missing"]),
    )

    print("\n=== operational views ===")
    freshness = db.query("SELECT * FROM source_freshness")
    check("source_freshness reports every source run", len(freshness) == 3, f"{len(freshness)} sources")
    check("elective_overview queryable", isinstance(db.query("SELECT * FROM elective_overview"), list))
    check(
        "prerequisite_readable queryable",
        isinstance(db.query("SELECT * FROM prerequisite_readable"), list),
    )

    print("\n" + "=" * 60)
    if failures:
        print(f"{len(failures)} check(s) failed:")
        for name in failures:
            print(f"  - {name}")
        return 1
    print("all checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
