"""CCIS study plans from the university SharePoint.

The four department pages render their plans as HTML tables. We store the
raw HTML in the snapshot alongside a best-effort structured parse. That split
matters: when the parser turns out to be wrong about some edge case (and it
will), we re-parse from the stored HTML instead of re-scraping the university.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterator

from bs4 import BeautifulSoup

from nahj.ingest.base import Snapshot, Source

log = logging.getLogger(__name__)

# Department pages discovered from the CCIS academic departments index.
DEPARTMENT_PAGES: dict[str, dict[str, str]] = {
    "CS": {
        "name_ar": "قسم علوم الحاسب",
        "name_en": "Computer Science",
        "path": "/AcademicDepts/Pages/kesm Olom alhaseb.aspx",
    },
    "IS": {
        "name_ar": "قسم نظم المعلومات",
        "name_en": "Information Systems",
        "path": "/AcademicDepts/Pages/kesm Nozom almalomaT-22-10-1435-2.aspx",
    },
    "IST": {
        "name_ar": "قسم دراسات المعلومات",
        "name_en": "Information Studies",
        "path": "/AcademicDepts/Pages/alaksam-alakademeh--kesm-drasat-almalomat.aspx",
    },
    "IT": {
        "name_ar": "قسم تقنية المعلومات",
        "name_en": "Information Technology",
        "path": "/AcademicDepts/Pages/kesm-Taqaneet-almalomat-.aspx",
    },
}

# The bachelor programme page carries the level-by-level tables.
PROGRAM_PAGE = "/AcademicDepts/Pages/baklureus-program.aspx"

# Course codes appear as 'عال 1110', 'CS 140', 'حاسب 140' depending on the page.
COURSE_CODE_RE = re.compile(
    r"(?P<subject>[A-Za-z]{2,4}|[ء-ي]{2,6})\s*[-\s]?\s*(?P<number>\d{3,4})"
)

ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")

# Header keywords we use to work out which column is which, in either language.
HEADER_HINTS = {
    "code": ["رمز", "رقم المقرر", "الرمز", "code", "course code"],
    "title": ["اسم المقرر", "المقرر", "اسم", "title", "course"],
    "credits": ["الوحدات", "وحدات", "الساعات", "credit", "hours", "ساعة"],
    "prereq": ["المتطلب", "متطلب سابق", "المتطلبات", "prerequisite", "pre-req"],
    "level": ["المستوى", "level", "الفصل"],
}


def normalise_digits(text: str) -> str:
    return text.translate(ARABIC_DIGITS)


def classify_header(cell: str) -> str | None:
    low = normalise_digits(cell).strip().lower()
    for field, hints in HEADER_HINTS.items():
        if any(h in low for h in hints):
            return field
    return None


def _pick(cells: list[str], column_map: dict[str, int], field: str) -> str | None:
    """Read one mapped column out of a row, tolerating short rows."""
    index = column_map.get(field)
    if index is None or index >= len(cells):
        return None
    return cells[index] or None


def parse_plan_tables(html: str) -> list[dict]:
    """Best-effort extraction of course rows from every plausible plan table.

    Heuristic on purpose. SharePoint pages are inconsistent between
    departments and get edited by hand, so we look for tables that contain
    course-code-shaped text rather than assuming a fixed layout.
    """
    soup = BeautifulSoup(html, "lxml")
    tables: list[dict] = []

    for t_index, table in enumerate(soup.find_all("table")):
        rows = table.find_all("tr")
        if len(rows) < 2:
            continue

        header_cells = [c.get_text(" ", strip=True) for c in rows[0].find_all(["th", "td"])]
        column_map = {}
        for i, cell in enumerate(header_cells):
            field = classify_header(cell)
            if field and field not in column_map:
                column_map[field] = i

        # A plan table needs at minimum a code column or code-shaped content.
        body = rows[1:] if column_map else rows
        parsed_rows: list[dict] = []

        for row in body:
            cells = [c.get_text(" ", strip=True) for c in row.find_all(["td", "th"])]
            if not cells or all(not c for c in cells):
                continue

            joined = normalise_digits(" | ".join(cells))
            code_index = column_map.get("code")
            code_source = (
                normalise_digits(cells[code_index])
                if code_index is not None and code_index < len(cells)
                else joined
            )
            match = COURSE_CODE_RE.search(code_source)
            if not match:
                continue

            parsed_rows.append(
                {
                    "raw_cells": cells,
                    "subject_raw": match.group("subject"),
                    "number": match.group("number"),
                    "title": _pick(cells, column_map, "title"),
                    "credits_raw": normalise_digits(_pick(cells, column_map, "credits") or ""),
                    "prereq_raw": _pick(cells, column_map, "prereq"),
                    "level_raw": normalise_digits(_pick(cells, column_map, "level") or ""),
                }
            )

        if parsed_rows:
            caption = table.find("caption")
            heading = None
            prev = table.find_previous(["h1", "h2", "h3", "h4", "strong", "p"])
            if prev:
                heading = prev.get_text(" ", strip=True)[:200]
            tables.append(
                {
                    "table_index": t_index,
                    "caption": caption.get_text(" ", strip=True) if caption else None,
                    "heading": heading,
                    "headers": header_cells,
                    "column_map": column_map,
                    "rows": parsed_rows,
                }
            )

    return tables


class SharePointPlans(Source):
    source = "sharepoint_plan"
    label = "CCIS study plans"

    def fetch(self) -> Iterator[Snapshot]:
        base = self.cfg.ccis_base

        for code, meta in DEPARTMENT_PAGES.items():
            url = base + meta["path"]
            try:
                resp = self.get(url)
            except RuntimeError as exc:
                log.warning("department %s unreachable: %s", code, exc)
                continue

            html = resp.text
            yield Snapshot(
                key=f"sharepoint:department:{code}",
                url=url,
                payload={
                    "program_code": code,
                    "name_ar": meta["name_ar"],
                    "name_en": meta["name_en"],
                    "html": html,
                    "tables": parse_plan_tables(html),
                },
            )

        program_url = base + PROGRAM_PAGE
        try:
            resp = self.get(program_url)
        except RuntimeError as exc:
            log.warning("programme page unreachable: %s", exc)
            return

        html = resp.text
        yield Snapshot(
            key="sharepoint:program:bachelor",
            url=program_url,
            payload={
                "html": html,
                "tables": parse_plan_tables(html),
                "course_pdf_links": _extract_pdf_links(html, self.cfg.ccis_base),
            },
        )


def _extract_pdf_links(html: str, base: str) -> list[dict]:
    """Course description PDFs linked from the programme page.

    These are the legitimate substitute for scraping Blackboard: official
    course descriptions, published by the college, free to read.
    """
    soup = BeautifulSoup(html, "lxml")
    out = []
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if ".pdf" not in href.lower():
            continue
        if href.startswith("/"):
            href = "https://units.imamu.edu.sa" + href
        elif not href.startswith("http"):
            href = base + "/" + href.lstrip("./")
        out.append({"text": a.get_text(" ", strip=True), "url": href})
    return out
