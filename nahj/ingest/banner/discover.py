"""Banner endpoint discovery.

Run this once, the first time, and again whenever the university upgrades
Banner and the capture script starts failing. It opens a browser, waits for
you to log in, then records every JSON request the Banner UI makes while you
click through the class search yourself. The result is written to
banner_endpoints.json, which the capture script reads.

This exists because we could not probe the endpoints from outside: the whole
host is behind SAML, and /StudentRegistrationSsb/ (the app whose endpoints are
publicly documented) is not deployed here. Rather than guess, we watch what
the real UI does.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from nahj.config import settings
from nahj.ingest.banner.capture import ENDPOINTS_FILE, BannerSession

log = logging.getLogger(__name__)

INTERESTING = ("json", "javascript")
IGNORE_SUBSTRINGS = ("/analytics", "/telemetry", "hotjar", "google", "/ping")


def run(headless: bool = False, output: Path = ENDPOINTS_FILE) -> dict[str, Any]:
    cfg = settings()
    recorded: list[dict[str, Any]] = []

    with BannerSession(cfg.banner_base, cfg.banner_profile_dir, headless) as session:

        def on_response(response) -> None:
            try:
                ctype = (response.headers or {}).get("content-type", "")
            except Exception:
                return
            if not any(t in ctype for t in INTERESTING):
                return
            url = response.url
            if any(s in url for s in IGNORE_SUBSTRINGS):
                return
            if "bstss.imamu.edu.sa" not in url:
                return

            entry: dict[str, Any] = {
                "method": response.request.method,
                "url": url,
                "path": urlparse(url).path,
                "query": urlparse(url).query,
                "status": response.status,
                "content_type": ctype,
            }
            try:
                body = response.text()
                entry["sample"] = body[:1200]
                entry["length"] = len(body)
            except Exception:
                entry["sample"] = None
            recorded.append(entry)
            log.info("recorded %s %s", response.status, entry["path"])

        session.page.on("response", on_response)
        session.wait_for_login()

        print()
        print("=" * 70)
        print("  Recording. In the browser, go to the class search / browse")
        print("  classes page, pick a term, and search for a subject such as")
        print("  CS. Open one section's details too, so the meeting-times")
        print("  call gets recorded.")
        print()
        print("  When you are done, come back here and press Enter.")
        print("=" * 70)
        input()

    endpoints = _summarise(recorded)
    payload = {
        "captured_at": __import__("datetime").datetime.now().isoformat(),
        "endpoints": endpoints,
        "raw": recorded,
    }
    output.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"\nWrote {len(recorded)} requests to {output}")
    print("Endpoints inferred:")
    for name, template in endpoints.items():
        print(f"  {name:16} {template}")
    if not endpoints:
        print("  (none matched the known patterns; inspect the 'raw' list by hand)")
    return payload


def _summarise(recorded: list[dict[str, Any]]) -> dict[str, str]:
    """Map recorded requests onto the endpoint names capture.py expects."""
    patterns = {
        "terms": ("getTerms", "/terms"),
        "subjects": ("get_subject", "/subjects"),
        "results": ("searchResults", "/courseSearchResults"),
        "meeting_times": ("MeetingTimes", "meetingTime"),
        "search_init": ("term/search", "/search?mode"),
    }
    out: dict[str, str] = {}
    for name, needles in patterns.items():
        for entry in recorded:
            url = entry["url"]
            if any(n.lower() in url.lower() for n in needles):
                path = entry["path"]
                query = entry["query"]
                template = _templatise(path, query)
                out.setdefault(name, template)
                break
    return out


def _templatise(path: str, query: str) -> str:
    """Replace concrete term/subject/CRN values with placeholders."""
    import re

    full = f"{path}?{query}" if query else path
    full = re.sub(r"(txt_term|term)=\d{6}", r"\1={term}", full)
    full = re.sub(r"(txt_subject|subject)=[A-Za-z]{2,4}", r"\1={subject}", full)
    full = re.sub(r"courseReferenceNumber=\d+", "courseReferenceNumber={crn}", full)
    full = re.sub(r"pageOffset=\d+", "pageOffset={offset}", full)
    return full
