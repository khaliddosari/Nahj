"""Shared scraping machinery.

Every source subclasses `Source` and implements `fetch()`, yielding
`Snapshot` objects. The base class handles run bookkeeping, content-hash
dedupe, polite rate limiting, and retries. A new scraper is then about
forty lines of parsing and nothing else.
"""

from __future__ import annotations

import abc
import hashlib
import json
import logging
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

import httpx

from nahj import db
from nahj.config import settings

log = logging.getLogger(__name__)


@dataclass(slots=True)
class Snapshot:
    """One observed thing, at one point in time."""

    key: str
    payload: dict[str, Any]
    url: str | None = None

    def content_hash(self) -> str:
        blob = json.dumps(self.payload, sort_keys=True, ensure_ascii=False)
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()


@dataclass
class RunResult:
    run_id: int
    fetched: int = 0
    changed: int = 0
    errors: list[str] = field(default_factory=list)

    @property
    def status(self) -> str:
        if self.errors and self.changed == 0 and self.fetched == 0:
            return "failed"
        if self.errors:
            return "partial"
        return "ok"


class Source(abc.ABC):
    """Base class for every scraper."""

    source: str
    #: Human label used in logs and the freshness view.
    label: str = ""

    def __init__(self, triggered_by: str = "cron") -> None:
        self.triggered_by = triggered_by
        self.cfg = settings()
        self._last_request = 0.0
        self._client: httpx.Client | None = None

    # -- HTTP ------------------------------------------------------------

    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client(
                headers={
                    "User-Agent": self.cfg.user_agent,
                    "Accept-Language": "ar,en;q=0.8",
                },
                timeout=self.cfg.request_timeout_seconds,
                follow_redirects=True,
            )
        return self._client

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request
        wait = self.cfg.request_delay_seconds - elapsed
        if wait > 0:
            time.sleep(wait)
        self._last_request = time.monotonic()

    def get(self, url: str, **kwargs: Any) -> httpx.Response:
        """GET with throttling and bounded retries on transient failures."""
        last: Exception | None = None
        for attempt in range(self.cfg.max_retries):
            self._throttle()
            try:
                resp = self.client.get(url, **kwargs)
                if resp.status_code in (429, 502, 503, 504):
                    backoff = 2**attempt
                    log.warning("%s returned %s, backing off %ss", url, resp.status_code, backoff)
                    time.sleep(backoff)
                    continue
                resp.raise_for_status()
                return resp
            except (httpx.TransportError, httpx.HTTPStatusError) as exc:
                last = exc
                if attempt == self.cfg.max_retries - 1:
                    break
                time.sleep(2**attempt)
        raise RuntimeError(f"GET {url} failed after {self.cfg.max_retries} attempts: {last}")

    # -- lifecycle -------------------------------------------------------

    @abc.abstractmethod
    def fetch(self) -> Iterator[Snapshot]:
        """Yield snapshots. Raise only on unrecoverable failure."""

    def run(self) -> RunResult:
        run_id = db.scalar(
            "INSERT INTO scrape_run (source, triggered_by) VALUES (%s, %s) RETURNING id",
            (self.source, self.triggered_by),
        )
        result = RunResult(run_id=run_id)
        log.info("[%s] run %s started", self.source, run_id)

        try:
            for snap in self.fetch():
                result.fetched += 1
                try:
                    if self._store(run_id, snap):
                        result.changed += 1
                except Exception as exc:  # one bad row must not kill the run
                    msg = f"{snap.key}: {exc}"
                    log.exception("[%s] failed to store %s", self.source, snap.key)
                    result.errors.append(msg)
        except Exception as exc:
            log.exception("[%s] run failed", self.source)
            result.errors.append(str(exc))
        finally:
            if self._client is not None:
                self._client.close()
                self._client = None

        db.execute(
            """
            UPDATE scrape_run
               SET status = %s, finished_at = now(), error = %s, stats = %s
             WHERE id = %s
            """,
            (
                result.status,
                "\n".join(result.errors[:20]) or None,
                json.dumps(
                    {
                        "fetched": result.fetched,
                        "changed": result.changed,
                        "errors": len(result.errors),
                    }
                ),
                run_id,
            ),
        )
        log.info(
            "[%s] run %s %s: %d fetched, %d changed, %d errors",
            self.source, run_id, result.status, result.fetched, result.changed, len(result.errors),
        )
        return result

    def _store(self, run_id: int, snap: Snapshot) -> bool:
        """Insert a snapshot. Returns True if the content was new."""
        if self.cfg.dry_run:
            log.info("[dry-run] %s %s", self.source, snap.key)
            return False

        rowcount = db.execute(
            """
            INSERT INTO raw_snapshot (run_id, source, key, url, content_hash, payload)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (source, key, content_hash) DO NOTHING
            """,
            (
                run_id,
                self.source,
                snap.key,
                snap.url,
                snap.content_hash(),
                json.dumps(snap.payload, ensure_ascii=False),
            ),
        )
        return rowcount > 0


def latest_payloads(source: str, key_prefix: str = "") -> list[dict]:
    """Read the current snapshot set for a source. Normalisers start here."""
    sql = "SELECT key, url, payload, fetched_at FROM raw_snapshot_current WHERE source = %s"
    params: list[Any] = [source]
    if key_prefix:
        sql += " AND key LIKE %s"
        params.append(f"{key_prefix}%")
    return db.query(sql, params)
