"""Thin Postgres access layer.

Deliberately no ORM. The schema is the source of truth, the queries are
visible, and debugging a slow page means reading SQL rather than guessing what
a query builder emitted. psycopg3 gives us dict rows and real connection
pooling, which is all this project needs.
"""

from __future__ import annotations

import contextlib
from collections.abc import Iterator, Sequence
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from nahj.config import settings

_pool: ConnectionPool | None = None


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            settings().database_url,
            min_size=1,
            max_size=8,
            kwargs={"row_factory": dict_row},
            open=True,
        )
    return _pool


@contextlib.contextmanager
def connection() -> Iterator[psycopg.Connection]:
    with pool().connection() as conn:
        yield conn


@contextlib.contextmanager
def transaction() -> Iterator[psycopg.Connection]:
    """Explicit transaction. Rolls back on any exception."""
    with pool().connection() as conn, conn.transaction():
        yield conn


def query(sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> list[dict]:
    with connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchall()


def query_one(
    sql: str, params: Sequence[Any] | dict[str, Any] | None = None
) -> dict | None:
    with connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchone()


def execute(sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> int:
    with connection() as conn, conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.rowcount


def execute_many(sql: str, rows: Sequence[Sequence[Any]]) -> int:
    if not rows:
        return 0
    with connection() as conn, conn.cursor() as cur:
        cur.executemany(sql, rows)
        return cur.rowcount


def scalar(sql: str, params: Sequence[Any] | dict[str, Any] | None = None) -> Any:
    row = query_one(sql, params)
    if not row:
        return None
    return next(iter(row.values()))


def close() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None
