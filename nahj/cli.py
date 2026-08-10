"""Nahj command line.

    nahj migrate                      apply schema migrations
    nahj scrape <source>              run one scraper (or 'all' for the automated ones)
    nahj normalize <what>             fold raw snapshots into typed tables
    nahj banner discover              record Banner's real endpoints (once)
    nahj banner capture --term 202610 pull sections, human-authenticated
    nahj review instructors           list fuzzy instructor matches to confirm
    nahj review prereqs               list prerequisite rules that failed to parse
    nahj status                       source freshness and LLM spend
    nahj recommend <user-id>          run a recommendation
"""

from __future__ import annotations

import argparse
import json
import logging
import sys

from nahj.config import settings


def _setup_logging() -> None:
    logging.basicConfig(
        level=getattr(logging, settings().log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )


SCRAPERS = {
    "plans": ("nahj.ingest.plans_sharepoint", "SharePointPlans"),
    "unirate": ("nahj.ingest.ratings_unirate", "UnirateRatings"),
    "qeeem": ("nahj.ingest.ratings_qeeem", "QeeemRatings"),
    "box": ("nahj.ingest.materials_box", "BoxMaterials"),
}
# Everything that can run unattended on a cron. Banner is excluded by design:
# it needs a human at the 2FA prompt.
AUTOMATED = ["plans", "unirate", "qeeem"]


def _load_scraper(name: str):
    import importlib

    module_name, class_name = SCRAPERS[name]
    return getattr(importlib.import_module(module_name), class_name)


def cmd_migrate(args: argparse.Namespace) -> int:
    from nahj import migrate

    if args.reset:
        confirm = input("This drops every table. Type 'yes' to continue: ")
        if confirm.strip().lower() != "yes":
            print("aborted")
            return 1
        migrate.reset()
    count = migrate.run()
    print(f"applied {count} migration(s)")
    return 0


def cmd_scrape(args: argparse.Namespace) -> int:
    names = AUTOMATED if args.source == "all" else [args.source]
    failed = False

    for name in names:
        if name not in SCRAPERS:
            print(f"unknown source: {name}", file=sys.stderr)
            return 2
        scraper = _load_scraper(name)(triggered_by=args.triggered_by)
        result = scraper.run()
        print(
            f"{name:10} {result.status:8} fetched={result.fetched} "
            f"changed={result.changed} errors={len(result.errors)}"
        )
        if result.status == "failed":
            failed = True
    return 1 if failed else 0


def cmd_normalize(args: argparse.Namespace) -> int:
    if args.what in ("plans", "all"):
        from nahj.normalize import plans

        if not args.admission_year and args.what == "plans":
            print("--admission-year is required for plans", file=sys.stderr)
            return 2
        if args.admission_year:
            print("plans:", plans.run(args.admission_year))

    if args.what in ("ratings", "all"):
        from nahj.normalize import ratings

        print("ratings:", ratings.run())

    if args.what in ("sections", "all"):
        from nahj.normalize import sections

        print("sections:", sections.run(args.term))

    return 0


def cmd_banner(args: argparse.Namespace) -> int:
    if args.action == "discover":
        from nahj.ingest.banner import discover

        discover.run(headless=False)
        return 0

    from nahj.ingest.banner.capture import BannerSections

    scraper = BannerSections(
        term=args.term,
        subjects=args.subjects.split(",") if args.subjects else None,
        headless=False,
        triggered_by="manual",
    )
    result = scraper.run()
    print(f"banner {result.status}: fetched={result.fetched} changed={result.changed}")

    if result.status != "failed" and not args.no_normalize:
        from nahj.normalize import sections

        print("sections:", sections.run(args.term))
    return 0 if result.status != "failed" else 1


def cmd_review(args: argparse.Namespace) -> int:
    if args.what == "instructors":
        from nahj.normalize import instructors

        rows = instructors.pending_review()
        if not rows:
            print("nothing pending")
            return 0
        for row in rows:
            print(
                f"#{row['id']:<6} {row['confidence']:.2f}  "
                f"{row['raw_name'][:40]:<42} -> {row['matched_to'][:40]} "
                f"(instructor #{row['instructor_id']}, via {row['source']})"
            )
        print(f"\n{len(rows)} pending. Confirm with: nahj review confirm <alias-id>")
        return 0

    if args.what == "prereqs":
        from nahj.normalize import plans

        rows = plans.needs_review()
        if not rows:
            print("nothing pending")
            return 0
        for row in rows:
            print(f"#{row['id']:<6} {row['program']}/{row['admission_year']} "
                  f"{row['code']:<10} {row['note_ar']}")
        return 0

    if args.what == "confirm":
        from nahj.normalize import instructors

        instructors.confirm(args.alias_id, args.instructor_id)
        print(f"confirmed alias #{args.alias_id}")
        return 0

    return 2


def cmd_status(_: argparse.Namespace) -> int:
    from nahj import db

    print("SOURCE FRESHNESS")
    for row in db.query("SELECT * FROM source_freshness ORDER BY source"):
        staleness = row["staleness"]
        age = f"{staleness.days}d" if staleness else "never"
        print(f"  {str(row['source']):24} {str(row['last_status'] or '-'):8} last ok {age} ago")

    print("\nTABLE COUNTS")
    for table in ("course", "catalog", "prerequisite_group", "instructor",
                  "instructor_rating", "section", "course_review", "student"):
        count = db.scalar(f"SELECT count(*) FROM {table}")
        print(f"  {table:24} {count}")

    # Free-tier databases are small (Neon gives 0.5 GB). raw_snapshot is
    # append-only and will always be the largest table, so it is worth
    # watching before it becomes a surprise.
    print("\nSTORAGE")
    total = db.scalar("SELECT pg_size_pretty(pg_database_size(current_database()))")
    print(f"  database total           {total}")
    for row in db.query(
        """
        SELECT relname AS table_name,
               pg_size_pretty(pg_total_relation_size(c.oid)) AS size,
               pg_total_relation_size(c.oid) AS bytes
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
         ORDER BY bytes DESC LIMIT 5
        """
    ):
        print(f"  {row['table_name']:24} {row['size']}")

    snapshots = db.query_one(
        """
        SELECT count(*) AS rows, count(DISTINCT key) AS keys
          FROM raw_snapshot
        """
    )
    if snapshots and snapshots["keys"]:
        ratio = snapshots["rows"] / snapshots["keys"]
        print(f"  raw_snapshot versions/key {ratio:.1f} "
              f"({snapshots['rows']} rows over {snapshots['keys']} keys)")

    print("\nLLM SPEND")
    rows = db.query("SELECT * FROM llm_spend_by_day LIMIT 10")
    if not rows:
        print("  no calls yet")
    for row in rows:
        print(f"  {row['day']}  {row['model']:32} {row['calls']:4} calls  ${row['cost_usd']}")

    from nahj.llm.client import month_to_date_spend

    print(f"\n  month to date: ${month_to_date_spend():.4f} "
          f"of ${settings().llm_monthly_budget_usd:.2f} cap")

    pending = db.scalar(
        "SELECT count(*) FROM instructor_alias WHERE confirmed = false AND confidence < 1.0"
    )
    flagged = db.scalar("SELECT count(*) FROM prerequisite_group WHERE needs_review")
    print(f"\nNEEDS REVIEW\n  instructor matches: {pending}\n  prerequisite rules: {flagged}")
    return 0


def cmd_recommend(args: argparse.Namespace) -> int:
    from nahj.engine import recommend

    result = recommend.recommend(args.user_id, term_code=args.term, how_many=args.count)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="nahj", description="Nahj data pipeline")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("migrate", help="apply schema migrations")
    p.add_argument("--reset", action="store_true", help="drop everything first (local only)")
    p.set_defaults(func=cmd_migrate)

    p = sub.add_parser("scrape", help="run a scraper")
    p.add_argument("source", choices=[*SCRAPERS, "all"])
    p.add_argument("--triggered-by", default="manual")
    p.set_defaults(func=cmd_scrape)

    p = sub.add_parser("normalize", help="fold raw snapshots into typed tables")
    p.add_argument("what", choices=["plans", "ratings", "sections", "all"])
    p.add_argument("--admission-year", type=int, help="Hijri year, required for plans")
    p.add_argument("--term", help="Banner term code, for sections")
    p.set_defaults(func=cmd_normalize)

    p = sub.add_parser("banner", help="human-authenticated Banner pull")
    p.add_argument("action", choices=["discover", "capture"])
    p.add_argument("--term", help="Banner term code, e.g. 202610")
    p.add_argument("--subjects", help="comma-separated subject codes")
    p.add_argument("--no-normalize", action="store_true")
    p.set_defaults(func=cmd_banner)

    p = sub.add_parser("review", help="human review queues")
    p.add_argument("what", choices=["instructors", "prereqs", "confirm"])
    p.add_argument("alias_id", nargs="?", type=int)
    p.add_argument("--instructor-id", type=int, help="reassign to this instructor")
    p.set_defaults(func=cmd_review)

    p = sub.add_parser("status", help="pipeline health and spend")
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("recommend", help="run a recommendation")
    p.add_argument("user_id")
    p.add_argument("--term")
    p.add_argument("--count", type=int, default=5)
    p.set_defaults(func=cmd_recommend)

    args = parser.parse_args(argv)
    _setup_logging()
    try:
        return args.func(args)
    except KeyboardInterrupt:
        print("\ninterrupted")
        return 130


if __name__ == "__main__":
    sys.exit(main())
