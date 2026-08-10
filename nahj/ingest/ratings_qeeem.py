"""Professor ratings from qeeem.com.

qeeem is a single-page app, which means the data arrives over a JSON API that
the page calls on load. Hitting that API directly is far cheaper and more
stable than driving a browser, so this scraper works in two stages:

    1. Try a list of likely JSON endpoints. If one answers, use it forever.
       The winner is cached in the raw layer so later runs skip discovery.
    2. If none answer, fall back to Playwright, load the page once, and
       record which XHR calls it made. Then go back to stage 1 with the
       real endpoint.

URL shapes confirmed 2026-08-10: /{uni-code} and /{uni-code}/{instructor-id},
plus a public /analytics page.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator
from typing import Any

from nahj.ingest.base import Snapshot, Source, latest_payloads

log = logging.getLogger(__name__)

CANDIDATE_ENDPOINTS = [
    "/api/universities/{uni}/lecturers",
    "/api/university/{uni}",
    "/api/v1/universities/{uni}/lecturers",
    "/api/lecturers?university={uni}",
    "/_next/data/latest/{uni}.json",
]

PERCENT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)")


def to_five(value: Any, scale_hint: str | None = None) -> float | None:
    """qeeem has used both percentage and five-point displays. Infer and fold."""
    if value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        match = PERCENT_RE.search(str(value))
        if not match:
            return None
        num = float(match.group(1))

    if scale_hint == "five" or num <= 5.0:
        return round(num, 2)
    if num <= 10.0:
        return round(num / 2.0, 2)
    return round(num / 20.0, 2)


class QeeemRatings(Source):
    source = "qeeem"
    label = "qeeem.com professor ratings"

    def fetch(self) -> Iterator[Snapshot]:
        uni = self.cfg.qeeem_university_slug
        endpoint = self._known_endpoint() or self._discover_endpoint(uni)

        if not endpoint:
            log.error(
                "[qeeem] no JSON endpoint found. Run `nahj discover qeeem` to "
                "capture the real API from a browser session."
            )
            return

        yield Snapshot(
            key="qeeem:endpoint",
            payload={"endpoint": endpoint},
        )

        url = self.cfg.qeeem_base + endpoint.format(uni=uni)
        try:
            resp = self.get(url, headers={"Accept": "application/json"})
            data = resp.json()
        except Exception as exc:
            log.error("[qeeem] endpoint %s failed: %s", url, exc)
            return

        yield Snapshot(key=f"qeeem:index:{uni}", url=url, payload={"data": data})

        for record in _iter_lecturers(data):
            ext_id = str(record.get("id") or record.get("slug") or record.get("uuid") or "")
            if not ext_id:
                continue
            yield Snapshot(
                key=f"qeeem:lecturer:{ext_id}",
                url=f"{self.cfg.qeeem_base}/{uni}/{ext_id}",
                payload={
                    "external_id": ext_id,
                    "raw_name": record.get("name") or record.get("full_name"),
                    "score_raw": record.get("rating") or record.get("score") or record.get("average"),
                    "score_five": to_five(
                        record.get("rating") or record.get("score") or record.get("average")
                    ),
                    "review_count": record.get("ratings_count")
                    or record.get("reviews_count")
                    or record.get("count"),
                    "department": record.get("department") or record.get("college"),
                    "raw": record,
                },
            )

    # -- endpoint discovery ---------------------------------------------

    def _known_endpoint(self) -> str | None:
        rows = latest_payloads("qeeem", "qeeem:endpoint")
        if rows:
            return rows[0]["payload"].get("endpoint")
        return None

    def _discover_endpoint(self, uni: str) -> str | None:
        for template in CANDIDATE_ENDPOINTS:
            url = self.cfg.qeeem_base + template.format(uni=uni)
            try:
                resp = self.get(url, headers={"Accept": "application/json"})
            except RuntimeError:
                continue
            ctype = resp.headers.get("content-type", "")
            if "json" not in ctype:
                continue
            try:
                data = resp.json()
            except json.JSONDecodeError:
                continue
            if _iter_lecturers(data):
                log.info("[qeeem] discovered endpoint %s", template)
                return template
        return None


def _iter_lecturers(data: Any) -> list[dict]:
    """Find the lecturer array wherever the API happens to nest it."""
    if isinstance(data, list):
        return [d for d in data if isinstance(d, dict) and _looks_like_lecturer(d)]
    if not isinstance(data, dict):
        return []

    for key in ("lecturers", "doctors", "data", "results", "items", "teachers"):
        value = data.get(key)
        found = _iter_lecturers(value)
        if found:
            return found

    # One more level down for wrapped payloads like {"pageProps": {...}}.
    for value in data.values():
        if isinstance(value, (dict, list)):
            found = _iter_lecturers(value)
            if found:
                return found
    return []


def _looks_like_lecturer(record: dict) -> bool:
    has_name = any(k in record for k in ("name", "full_name"))
    has_id = any(k in record for k in ("id", "slug", "uuid"))
    return has_name and has_id
