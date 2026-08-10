"""Arabic name normalisation.

These cases are the actual failure modes: the same professor written with a
title on one site and without on another, with أ vs ا, with and without بن,
and 'عبد الله' split or joined.
"""

from __future__ import annotations

import pytest

from nahj.normalize.instructors import _guarded_similarity, name_tokens, normalize_name


class TestNormalisation:
    def test_strips_titles(self):
        assert normalize_name("د. محمد العتيبي") == normalize_name("محمد العتيبي")
        assert normalize_name("الدكتور محمد العتيبي") == normalize_name("محمد العتيبي")
        assert normalize_name("أ.د محمد العتيبي") == normalize_name("محمد العتيبي")

    def test_strips_latin_titles(self):
        assert normalize_name("Dr. Mohammed Alotaibi") == normalize_name("Mohammed Alotaibi")
        assert normalize_name("Prof. Mohammed Alotaibi") == normalize_name("Mohammed Alotaibi")

    def test_folds_alef_forms(self):
        assert normalize_name("أحمد الشمري") == normalize_name("احمد الشمري")
        assert normalize_name("إبراهيم") == normalize_name("ابراهيم")
        assert normalize_name("آدم الغامدي") == normalize_name("ادم الغامدي")

    def test_folds_ya_and_ta_marbuta(self):
        assert normalize_name("يحيى القحطاني") == normalize_name("يحيي القحطاني")
        assert normalize_name("حمزة السالم") == normalize_name("حمزه السالم")

    def test_drops_bin(self):
        assert normalize_name("محمد بن عبدالله السالم") == normalize_name("محمد عبدالله السالم")

    def test_joins_abd_compounds(self):
        # 'عبد الله' and 'عبدالله' are the same name.
        assert normalize_name("عبد الله السالم") == normalize_name("عبدالله السالم")
        assert normalize_name("عبد الرحمن القحطاني") == normalize_name("عبدالرحمن القحطاني")

    def test_strips_diacritics(self):
        assert normalize_name("مُحَمَّد العتيبي") == normalize_name("محمد العتيبي")

    def test_strips_tatweel(self):
        assert normalize_name("محـــمد العتيبي") == normalize_name("محمد العتيبي")

    def test_collapses_whitespace_and_punctuation(self):
        assert normalize_name("  محمد   العتيبي  ") == normalize_name("محمد العتيبي")
        assert normalize_name("محمد، العتيبي") == normalize_name("محمد العتيبي")

    def test_idempotent(self):
        once = normalize_name("د. محمد بن عبد الله العُتيبي")
        assert normalize_name(once) == once

    @pytest.mark.parametrize("value", [None, "", "   ", "د.", "-"])
    def test_empty_inputs(self, value):
        assert normalize_name(value) == ""


class TestTokens:
    def test_first_and_last(self):
        assert name_tokens("محمد عبدالله العتيبي") == ("محمد", "العتيبي")

    def test_single_token(self):
        assert name_tokens("محمد") == ("محمد", "محمد")

    def test_empty(self):
        assert name_tokens("") == ("", "")


class TestGuardedSimilarity:
    def test_identical_names_score_high(self):
        key = normalize_name("محمد العتيبي")
        assert _guarded_similarity(key, key) == 100

    def test_same_person_different_middle_name(self):
        a = normalize_name("محمد عبدالله العتيبي")
        b = normalize_name("محمد العتيبي")
        assert _guarded_similarity(a, b) > 70

    def test_different_family_name_is_capped(self):
        # This is the case the guard exists for. Token overlap on the given
        # name must never be enough to auto-merge two different professors.
        a = normalize_name("محمد العتيبي")
        b = normalize_name("محمد الشمري")
        assert _guarded_similarity(a, b) < 82

    def test_different_given_name_is_capped(self):
        a = normalize_name("محمد العتيبي")
        b = normalize_name("خالد العتيبي")
        assert _guarded_similarity(a, b) < 82

    def test_title_difference_does_not_prevent_match(self):
        a = normalize_name("د. محمد العتيبي")
        b = normalize_name("محمد العتيبي")
        assert _guarded_similarity(a, b) == 100
