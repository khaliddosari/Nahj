"""Cross-source instructor identity.

The same professor is written three different ways across Banner, qeeem and
unirate: with and without titles, with and without بن, with different alef
and ya forms, sometimes transliterated. Getting these to line up is what makes
"who teaches this and are they any good" answerable at all, so it is worth
doing properly rather than with a LIKE query.

Strategy, in order:
    1. Normalise aggressively into a comparison key.
    2. Exact key match.
    3. Fuzzy match against existing keys, with a guard: the first and last
       name tokens must also agree. Token-set similarity alone happily
       matches "محمد العتيبي" to "محمد الشمري", and a wrong professor on a
       course page is worse than no professor.
    4. Below threshold, create a new instructor and flag the alias for review.

Nothing here is irreversible. Every alias row keeps its confidence and a
`confirmed` flag, so a human can correct a bad match once and have it stick.
"""

from __future__ import annotations

import logging
import re
import unicodedata
from dataclasses import dataclass

from rapidfuzz import fuzz, process

from nahj import db

log = logging.getLogger(__name__)

# Thresholds tuned to prefer a missed match over a wrong one.
AUTO_MATCH_THRESHOLD = 92
REVIEW_THRESHOLD = 82

TASHKEEL_RE = re.compile(r"[ً-ْٰـ]")
# \w is Unicode-aware and already covers Arabic letters. Spelling out the
# Arabic block here instead would also let Arabic punctuation through:
# the comma U+060C and semicolon U+061B live inside that range and would
# survive into the comparison key, so 'محمد، العتيبي' would never match
# 'محمد العتيبي'.
NON_NAME_RE = re.compile(r"[^\w\s]")
WS_RE = re.compile(r"\s+")

ALEF_FORMS = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا"})
LETTER_FOLD = str.maketrans({"ى": "ي", "ة": "ه", "ؤ": "و", "ئ": "ي"})

TITLES = [
    "الاستاذ الدكتور", "استاذ دكتور", "الدكتوره", "الدكتور", "دكتوره", "دكتور",
    "الاستاذه", "الاستاذ", "استاذه", "استاذ", "المهندسه", "المهندس", "مهندسه",
    "مهندس", "المعلمه", "المعلم", "الشيخ", "أ.د", "ا.د", "د.", "أ.", "ا.", "م.",
    "professor", "prof.", "prof", "dr.", "dr", "mr.", "mrs.", "ms.", "eng.",
]

# 'بن' and 'بنت' are dropped because sources are inconsistent about including
# them. 'ال' is kept: dropping it collapses too many distinct family names.
DROP_TOKENS = {"بن", "بنت", "ابن", "ابنه", "عبد"}


def strip_diacritics(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    return TASHKEEL_RE.sub("", text)


def normalize_name(raw: str | None) -> str:
    """Fold a name into a comparison key. Idempotent."""
    if not raw:
        return ""

    text = strip_diacritics(str(raw)).strip().lower()
    text = text.translate(ALEF_FORMS).translate(LETTER_FOLD)

    # 'عبد الله' and 'عبدالله' are the same name written two ways.
    text = re.sub(r"\bعبد\s+", "عبد", text)

    text = NON_NAME_RE.sub(" ", text)
    text = WS_RE.sub(" ", text).strip()

    # Titles can appear anywhere, not just at the front.
    for title in TITLES:
        folded = title.translate(ALEF_FORMS).translate(LETTER_FOLD).lower()
        folded = NON_NAME_RE.sub(" ", folded).strip()
        if not folded:
            continue
        text = re.sub(rf"(?:^|\s){re.escape(folded)}(?=\s|$)", " ", text)

    tokens = [t for t in text.split() if t and t not in DROP_TOKENS and len(t) > 1]
    return " ".join(tokens)


def name_tokens(key: str) -> tuple[str, str]:
    """First and last token, used as the guard against plausible-but-wrong matches."""
    parts = key.split()
    if not parts:
        return "", ""
    return parts[0], parts[-1]


@dataclass(slots=True)
class MatchResult:
    instructor_id: int
    confidence: float
    created: bool
    needs_review: bool


def _guarded_similarity(
    a: str, b: str, *, score_cutoff: float | None = None, **_: object
) -> float:
    """Token-set similarity, but only if the given and family names agree.

    The keyword arguments exist because rapidfuzz's `process.extractOne`
    passes `score_cutoff` into custom scorers; we honour it so the library's
    early-exit optimisation still works.
    """
    a_first, a_last = name_tokens(a)
    b_first, b_last = name_tokens(b)
    if not a_first or not b_first:
        return 0.0

    base = float(fuzz.token_sort_ratio(a, b))
    first_ok = fuzz.ratio(a_first, b_first) >= 85
    last_ok = fuzz.ratio(a_last, b_last) >= 85
    if not (first_ok and last_ok):
        # Cap so token overlap on the given name alone can never reach
        # auto-match. Two different professors sharing a first name is the
        # failure mode this guard exists for.
        base = min(base, float(REVIEW_THRESHOLD - 1))

    if score_cutoff is not None and base < score_cutoff:
        return 0.0
    return base


def resolve(
    raw_name: str,
    source: str,
    external_id: str | None = None,
    department: str | None = None,
) -> MatchResult | None:
    """Find or create the instructor this name refers to, and record the alias."""
    key = normalize_name(raw_name)
    if not key or len(key.split()) < 2:
        log.debug("skipping unusable instructor name %r", raw_name)
        return None

    # A confirmed alias for this exact external id always wins.
    if external_id:
        existing = db.query_one(
            "SELECT instructor_id, confidence FROM instructor_alias WHERE source = %s AND external_id = %s",
            (source, external_id),
        )
        if existing:
            return MatchResult(existing["instructor_id"], float(existing["confidence"]), False, False)

    exact = db.query_one("SELECT id FROM instructor WHERE normalized_key = %s", (key,))
    if exact:
        _record_alias(exact["id"], source, external_id, raw_name, key, 1.0, confirmed=True)
        return MatchResult(exact["id"], 1.0, False, False)

    candidates = db.query(
        """
        SELECT id, normalized_key
          FROM instructor
         WHERE normalized_key %% %s
         ORDER BY similarity(normalized_key, %s) DESC
         LIMIT 25
        """,
        (key, key),
    )

    best_id, best_score = None, 0.0
    if candidates:
        choices = {row["id"]: row["normalized_key"] for row in candidates}
        match = process.extractOne(key, choices, scorer=_guarded_similarity)
        if match:
            _, best_score, best_id = match

    if best_id is not None and best_score >= AUTO_MATCH_THRESHOLD:
        _record_alias(best_id, source, external_id, raw_name, key, best_score / 100)
        return MatchResult(best_id, best_score / 100, False, False)

    if best_id is not None and best_score >= REVIEW_THRESHOLD:
        # Plausible but not certain. Attach it, flag it, move on.
        _record_alias(best_id, source, external_id, raw_name, key, best_score / 100)
        log.info("instructor %r matched to #%s at %.0f%%, flagged for review",
                 raw_name, best_id, best_score)
        return MatchResult(best_id, best_score / 100, False, True)

    new_id = db.scalar(
        """
        INSERT INTO instructor (canonical_name_ar, normalized_key, department)
        VALUES (%s, %s, %s)
        ON CONFLICT (normalized_key) DO UPDATE SET canonical_name_ar = EXCLUDED.canonical_name_ar
        RETURNING id
        """,
        (raw_name.strip(), key, department),
    )
    _record_alias(new_id, source, external_id, raw_name, key, 1.0, confirmed=True)
    return MatchResult(new_id, 1.0, True, False)


def _record_alias(
    instructor_id: int,
    source: str,
    external_id: str | None,
    raw_name: str,
    key: str,
    confidence: float,
    confirmed: bool = False,
) -> None:
    db.execute(
        """
        INSERT INTO instructor_alias
            (instructor_id, source, external_id, raw_name, normalized_key, confidence, confirmed)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (source, external_id) DO UPDATE
            SET raw_name   = EXCLUDED.raw_name,
                confidence = GREATEST(instructor_alias.confidence, EXCLUDED.confidence)
        """,
        (instructor_id, source, external_id, raw_name.strip(), key, confidence, confirmed),
    )


def pending_review(limit: int = 50) -> list[dict]:
    """Aliases a human should look at, worst confidence first."""
    return db.query(
        """
        SELECT a.id, a.raw_name, a.source, a.confidence,
               i.canonical_name_ar AS matched_to, i.id AS instructor_id
          FROM instructor_alias a
          JOIN instructor i ON i.id = a.instructor_id
         WHERE a.confirmed = false AND a.confidence < 1.0
         ORDER BY a.confidence ASC
         LIMIT %s
        """,
        (limit,),
    )


def confirm(alias_id: int, instructor_id: int | None = None) -> None:
    """Accept a fuzzy match, or move the alias to the correct instructor."""
    if instructor_id is None:
        db.execute(
            "UPDATE instructor_alias SET confirmed = true, confidence = 1.0 WHERE id = %s",
            (alias_id,),
        )
    else:
        db.execute(
            """
            UPDATE instructor_alias
               SET instructor_id = %s, confirmed = true, confidence = 1.0
             WHERE id = %s
            """,
            (instructor_id, alias_id),
        )
