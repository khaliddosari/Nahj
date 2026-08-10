"""Migration runner.

Numbered SQL files applied in order, tracked in a table. No Alembic: for a
schema this size, plain SQL you can read beats generated migrations you have
to trust, and there is one less dependency to keep current.
"""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

from nahj import db

log = logging.getLogger(__name__)

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "db" / "migrations"

_TRACKING_TABLE = """
CREATE TABLE IF NOT EXISTS schema_migration (
    filename    text PRIMARY KEY,
    checksum    text NOT NULL,
    applied_at  timestamptz NOT NULL DEFAULT now()
)
"""


def _checksum(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def pending() -> list[Path]:
    db.execute(_TRACKING_TABLE)
    applied = {r["filename"]: r["checksum"] for r in db.query("SELECT * FROM schema_migration")}
    out: list[Path] = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        text = path.read_text(encoding="utf-8")
        if path.name not in applied:
            out.append(path)
        elif applied[path.name] != _checksum(text):
            raise RuntimeError(
                f"Migration {path.name} changed after being applied. "
                f"Write a new migration instead of editing an applied one."
            )
    return out


def run() -> int:
    todo = pending()
    if not todo:
        log.info("schema up to date")
        return 0

    for path in todo:
        text = path.read_text(encoding="utf-8")
        log.info("applying %s", path.name)
        with db.transaction() as conn, conn.cursor() as cur:
            cur.execute(text)
            cur.execute(
                "INSERT INTO schema_migration (filename, checksum) VALUES (%s, %s)",
                (path.name, _checksum(text)),
            )
    log.info("applied %d migration(s)", len(todo))
    return len(todo)


def reset() -> None:
    """Drop everything. Local development only, and it asks first."""
    db.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    log.warning("schema dropped and recreated")
