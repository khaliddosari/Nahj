"""Professor ratings from unirate.xyz.

Server-rendered HTML, so this is plain HTTP and a parser. No browser, no LLM.
URL shapes confirmed 2026-08-10:
    /unis/imamu        university page, links to instructors
    /doctor/{id}       instructor profile with score and review count
    /doctors/{college} instructor listing by college group
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterator
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from nahj.ingest.base import Snapshot, Source

log = logging.getLogger(__name__)

DOCTOR_HREF_RE = re.compile(r"/doctor/([A-Za-z0-9_-]{4,})")
PERCENT_RE = re.compile(r"(\d{1,3}(?:\.\d+)?)\s*%")
COUNT_RE = re.compile(r"(\d[\d,]*)\s*(?:تقييم|مراجعة|review)")


def percent_to_five(value: float) -> float:
    """unirate reports a percentage. Normalise to the 0..5 scale used across
    sources, while `raw_score` keeps what the site actually said."""
    return round(max(0.0, min(100.0, value)) / 20.0, 2)


def _text(node) -> str:
    return node.get_text(" ", strip=True) if node else ""


def parse_instructor_page(html: str, external_id: str, url: str) -> dict:
    soup = BeautifulSoup(html, "lxml")

    name = None
    for selector in ("h1", "h2", ".doctor-name", "[class*=name]"):
        node = soup.select_one(selector)
        if node and _text(node):
            name = _text(node)
            break
    if not name and soup.title:
        name = soup.title.get_text(strip=True).split("|")[0].strip()

    page_text = soup.get_text(" ", strip=True)

    score_pct = None
    pct_match = PERCENT_RE.search(page_text)
    if pct_match:
        try:
            score_pct = float(pct_match.group(1))
        except ValueError:
            score_pct = None

    review_count = None
    count_match = COUNT_RE.search(page_text)
    if count_match:
        try:
            review_count = int(count_match.group(1).replace(",", ""))
        except ValueError:
            review_count = None

    department = None
    for label in ("التخصص", "القسم", "الكلية"):
        idx = page_text.find(label)
        if idx != -1:
            department = page_text[idx : idx + 80].replace(label, "").strip(" :،")
            break

    return {
        "external_id": external_id,
        "raw_name": name,
        "score_percent": score_pct,
        "score_five": percent_to_five(score_pct) if score_pct is not None else None,
        "review_count": review_count,
        "department": department,
        "url": url,
        # Deliberately NOT storing the full page HTML here.
        #
        # The plan pages keep their HTML because there are five of them and
        # the parsing is genuinely tricky. Instructor pages are the opposite:
        # hundreds of them, trivial parsing, and the review count ticks up
        # most weeks, so the content hash changes and a fresh snapshot is
        # written every run. At roughly 60 KB of HTML per instructor that is
        # tens of megabytes a week, which eats a 0.5 GB free-tier database
        # inside a year. The extracted fields are all we ever read.
    }


class UnirateRatings(Source):
    source = "unirate"
    label = "unirate.xyz professor ratings"

    def fetch(self) -> Iterator[Snapshot]:
        base = self.cfg.unirate_base
        uni_url = f"{base}/unis/{self.cfg.unirate_university_slug}"

        ids = self._collect_instructor_ids(uni_url, base)
        log.info("[unirate] discovered %d instructor ids", len(ids))

        yield Snapshot(
            key="unirate:index",
            url=uni_url,
            payload={"instructor_ids": sorted(ids), "count": len(ids)},
        )

        for ext_id in sorted(ids):
            url = f"{base}/doctor/{ext_id}"
            try:
                resp = self.get(url)
            except RuntimeError as exc:
                log.warning("[unirate] %s failed: %s", ext_id, exc)
                continue
            yield Snapshot(
                key=f"unirate:doctor:{ext_id}",
                url=url,
                payload=parse_instructor_page(resp.text, ext_id, url),
            )

    def _collect_instructor_ids(self, start_url: str, base: str) -> set[str]:
        """Walk the university page and any pagination, gathering /doctor/ ids."""
        seen_pages: set[str] = set()
        ids: set[str] = set()
        queue = [start_url]

        while queue:
            url = queue.pop(0)
            if url in seen_pages:
                continue
            seen_pages.add(url)

            try:
                resp = self.get(url)
            except RuntimeError as exc:
                log.warning("[unirate] page %s failed: %s", url, exc)
                continue

            soup = BeautifulSoup(resp.text, "lxml")
            for a in soup.find_all("a", href=True):
                href = a["href"]
                match = DOCTOR_HREF_RE.search(href)
                if match:
                    ids.add(match.group(1))
                    continue
                # Follow pagination and college groupings within this university.
                if "page=" in href or re.search(r"/doctors/\d", href):
                    nxt = urljoin(base, href)
                    if nxt.startswith(base) and nxt not in seen_pages:
                        queue.append(nxt)

            # Safety valve. If the site ever changes shape we stop rather than
            # crawling it endlessly.
            if len(seen_pages) > 60:
                log.warning("[unirate] page budget reached, stopping crawl")
                break

        return ids
