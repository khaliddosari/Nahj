"""Banner section capture, human-authenticated.

Why this file looks the way it does
-----------------------------------
bstss.imamu.edu.sa sits behind SAML SSO (auth.imamu.edu.sa) plus RSA two-step
verification. Verified 2026-08-10: every path 302s to the IdP, and the
/StudentRegistrationSsb/ app that many Banner deployments expose for
unauthenticated class search returns 404 here. There is no automated way in,
and the only alternative would be storing university credentials, which this
project does not do.

So a human authenticates. You. Once a semester. The script opens a real
browser, waits for you to finish logging in, then reuses that live session to
pull the section data over Banner's own JSON endpoints. Total human time is
about a minute, and no credential ever touches Nahj.

Two modes:

    nahj banner discover   Opens the browser, records every XHR the Banner UI
                           makes while you click around. Writes the endpoint
                           list to banner_endpoints.json. Run this once, the
                           first time, or whenever the university upgrades
                           Banner and things break.

    nahj banner capture    Opens the browser, waits for login, then replays
                           the discovered endpoints for the chosen term and
                           writes snapshots. This is the every-semester one.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from nahj.ingest.base import Snapshot, Source

log = logging.getLogger(__name__)

ENDPOINTS_FILE = Path("banner_endpoints.json")

# Banner 9 conventions. Discovery overrides these; they are a starting guess
# so the first capture has something to try.
DEFAULT_ENDPOINTS: dict[str, str] = {
    "terms": "/StudentSelfService/ssb/classSearch/getTerms?offset=1&max=100&searchTerm=",
    "subjects": "/StudentSelfService/ssb/classSearch/get_subject?term={term}&offset=1&max=200&searchTerm=",
    "search_init": "/StudentSelfService/ssb/term/search?mode=search",
    "results": (
        "/StudentSelfService/ssb/searchResults/searchResults"
        "?txt_subject={subject}&txt_term={term}&pageOffset={offset}&pageMaxSize=500"
    ),
    "meeting_times": (
        "/StudentSelfService/ssb/searchResults/getFacultyMeetingTimes"
        "?term={term}&courseReferenceNumber={crn}"
    ),
}

LOGIN_HOST_RE = re.compile(r"auth\.imamu\.edu\.sa")


def load_endpoints() -> dict[str, str]:
    if ENDPOINTS_FILE.exists():
        data = json.loads(ENDPOINTS_FILE.read_text(encoding="utf-8"))
        merged = dict(DEFAULT_ENDPOINTS)
        merged.update(data.get("endpoints", {}))
        return merged
    return dict(DEFAULT_ENDPOINTS)


class BannerSession:
    """Wraps a Playwright browser that a human has authenticated."""

    def __init__(self, base_url: str, profile_dir: str, headless: bool = False) -> None:
        self.base_url = base_url.rstrip("/")
        self.profile_dir = profile_dir
        self.headless = headless
        self._pw = None
        self._context = None
        self.page = None

    def __enter__(self) -> BannerSession:
        from playwright.sync_api import sync_playwright

        self._pw = sync_playwright().start()
        # Persistent profile so an unexpired session survives between runs and
        # you do not redo 2FA for a retry five minutes later.
        self._context = self._pw.chromium.launch_persistent_context(
            self.profile_dir,
            headless=self.headless,
            viewport={"width": 1440, "height": 900},
            locale="ar-SA",
        )
        self.page = self._context.pages[0] if self._context.pages else self._context.new_page()
        return self

    def __exit__(self, *exc: Any) -> None:
        if self._context:
            self._context.close()
        if self._pw:
            self._pw.stop()

    def wait_for_login(self, timeout_ms: int = 300_000) -> None:
        """Navigate to the dashboard and block until the user is through SSO."""
        target = f"{self.base_url}/StudentSelfService/ssb/studentCommonDashboard"
        self.page.goto(target, wait_until="domcontentloaded")

        if LOGIN_HOST_RE.search(self.page.url):
            print()
            print("=" * 70)
            print("  Log in to Banner in the browser window that just opened.")
            print("  Complete the RSA two-step verification as normal.")
            print("  This script never sees your password. It waits for the")
            print("  session you create, then reads the course catalogue.")
            print("=" * 70)
            print()
            self.page.wait_for_url(
                lambda url: "bstss.imamu.edu.sa" in url and "auth.imamu" not in url,
                timeout=timeout_ms,
            )

        self.page.wait_for_load_state("networkidle")
        log.info("authenticated session established at %s", self.page.url)

    def get_json(self, path: str) -> Any:
        """Fetch inside the page so cookies and headers come along for free."""
        url = path if path.startswith("http") else self.base_url + path
        result = self.page.evaluate(
            """async (url) => {
                const res = await fetch(url, {
                    credentials: 'include',
                    headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
                });
                const text = await res.text();
                return { status: res.status, contentType: res.headers.get('content-type'), body: text };
            }""",
            url,
        )
        if result["status"] != 200:
            raise RuntimeError(f"{url} returned {result['status']}")
        ctype = result.get("contentType") or ""
        if "json" not in ctype:
            raise RuntimeError(f"{url} returned {ctype}, not JSON (session may have expired)")
        return json.loads(result["body"])


class BannerSections(Source):
    """Pulls every section for a term. Run manually, once per semester."""

    source = "banner_sections"
    label = "Banner sections (human-authenticated)"

    def __init__(
        self,
        term: str | None = None,
        subjects: list[str] | None = None,
        headless: bool = False,
        triggered_by: str = "manual",
    ) -> None:
        super().__init__(triggered_by=triggered_by)
        self.term = term
        self.subjects = subjects
        self.headless = headless
        self.endpoints = load_endpoints()

    def fetch(self) -> Iterator[Snapshot]:
        with BannerSession(
            self.cfg.banner_base, self.cfg.banner_profile_dir, self.headless
        ) as session:
            session.wait_for_login()

            terms = session.get_json(self.endpoints["terms"])
            yield Snapshot(key="banner:terms", payload={"terms": terms})

            term = self.term or _pick_current_term(terms)
            if not term:
                raise RuntimeError("could not determine a term code")
            log.info("capturing term %s", term)

            # Banner requires a term to be selected server-side before the
            # search endpoints will answer for that term.
            try:
                session.get_json(self.endpoints["search_init"] + f"&term={term}")
            except Exception as exc:
                log.debug("search init returned non-JSON (usually fine): %s", exc)

            subjects = self.subjects
            if not subjects:
                subj_data = session.get_json(self.endpoints["subjects"].format(term=term))
                yield Snapshot(key=f"banner:subjects:{term}", payload={"subjects": subj_data})
                subjects = [
                    s.get("code") for s in subj_data if isinstance(s, dict) and s.get("code")
                ]
                # CCIS only for now. Widen when the project expands.
                subjects = [s for s in subjects if _is_ccis_subject(s)] or subjects

            for subject in subjects:
                offset = 0
                while True:
                    url = self.endpoints["results"].format(
                        subject=subject, term=term, offset=offset
                    )
                    try:
                        data = session.get_json(url)
                    except Exception as exc:
                        log.warning("subject %s offset %s failed: %s", subject, offset, exc)
                        break

                    rows = data.get("data") or []
                    total = data.get("totalCount", 0)
                    if not rows:
                        break

                    yield Snapshot(
                        key=f"banner:sections:{term}:{subject}:{offset}",
                        url=url,
                        payload={
                            "term": term,
                            "subject": subject,
                            "offset": offset,
                            "total_count": total,
                            "sections": rows,
                        },
                    )

                    offset += len(rows)
                    if offset >= total:
                        break


def _pick_current_term(terms: Any) -> str | None:
    """Banner returns terms newest first, with 'View Only' suffixes on closed ones."""
    if not isinstance(terms, list):
        return None
    for entry in terms:
        if not isinstance(entry, dict):
            continue
        desc = entry.get("description", "")
        if "View Only" in desc or "عرض فقط" in desc:
            continue
        code = entry.get("code")
        if code:
            return str(code)
    first = terms[0] if terms else None
    return str(first.get("code")) if isinstance(first, dict) else None


def _is_ccis_subject(code: str) -> bool:
    return code.upper() in {"CS", "IS", "IT", "IST", "CSC", "SWE", "CEN", "عال", "نظم", "تقن"}
