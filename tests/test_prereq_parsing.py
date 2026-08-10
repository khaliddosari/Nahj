"""Prerequisite cell parsing.

These strings are the shapes that actually appear in CCIS plan tables. The
rule the tests encode: anything we cannot parse must end up in `unparsed`,
never silently dropped. A dropped prerequisite means telling a student they
are eligible for a course they cannot register for.
"""

from __future__ import annotations

import pytest

from nahj.normalize.plans import canonical_subject, course_code, parse_prerequisites


class TestSubjectMapping:
    def test_arabic_prefixes(self):
        assert canonical_subject("عال") == "CS"
        assert canonical_subject("نظم") == "IS"
        assert canonical_subject("تقن") == "IT"

    def test_latin_passthrough(self):
        assert canonical_subject("CS") == "CS"
        assert canonical_subject("cs") == "CS"

    def test_unknown_latin_still_usable(self):
        assert canonical_subject("PHYS") == "PHYS"

    def test_unknown_arabic_rejected(self):
        assert canonical_subject("زززز") is None

    def test_course_code_assembly(self):
        assert course_code("عال", "1110") == "CS1110"
        assert course_code("CS", "140") == "CS140"


class TestEmptyCases:
    @pytest.mark.parametrize("value", [None, "", "-", "لا يوجد", "لايوجد", "none", "N/A"])
    def test_no_prerequisite(self, value):
        parsed = parse_prerequisites(value)
        assert parsed.groups == []
        assert parsed.unparsed is None


class TestSingle:
    def test_arabic_code(self):
        parsed = parse_prerequisites("عال 1110")
        assert len(parsed.groups) == 1
        assert parsed.groups[0].options == ["CS1110"]
        assert parsed.ok

    def test_no_space(self):
        parsed = parse_prerequisites("عال1110")
        assert parsed.groups[0].options == ["CS1110"]

    def test_latin_code(self):
        parsed = parse_prerequisites("CS 140")
        assert parsed.groups[0].options == ["CS140"]

    def test_arabic_digits(self):
        parsed = parse_prerequisites("عال ١١١٠")
        assert parsed.groups[0].options == ["CS1110"]


class TestAnd:
    def test_plus_separator(self):
        parsed = parse_prerequisites("عال 1110 + عال 1120")
        assert len(parsed.groups) == 2
        assert parsed.groups[0].options == ["CS1110"]
        assert parsed.groups[1].options == ["CS1120"]

    def test_waw_separator(self):
        parsed = parse_prerequisites("عال 1110 و عال 1120")
        assert len(parsed.groups) == 2

    def test_comma_separator(self):
        parsed = parse_prerequisites("عال 1110، عال 1120")
        assert len(parsed.groups) == 2


class TestOr:
    def test_arabic_or(self):
        parsed = parse_prerequisites("عال 1110 أو عال 1130")
        assert len(parsed.groups) == 1
        assert parsed.groups[0].options == ["CS1110", "CS1130"]

    def test_or_without_hamza(self):
        parsed = parse_prerequisites("عال 1110 او عال 1130")
        assert parsed.groups[0].options == ["CS1110", "CS1130"]

    def test_slash_separator(self):
        parsed = parse_prerequisites("عال 1110 / عال 1130")
        assert parsed.groups[0].options == ["CS1110", "CS1130"]


class TestMixed:
    def test_and_of_ors(self):
        parsed = parse_prerequisites("عال 1110 أو عال 1130 + نظم 2210")
        assert len(parsed.groups) == 2
        assert parsed.groups[0].options == ["CS1110", "CS1130"]
        assert parsed.groups[1].options == ["IS2210"]


class TestThresholds:
    def test_credit_hours(self):
        parsed = parse_prerequisites("اجتياز 90 ساعة")
        assert len(parsed.groups) == 1
        assert parsed.groups[0].min_credits == 90.0
        assert parsed.groups[0].options == []

    def test_credit_hours_bare(self):
        parsed = parse_prerequisites("90 ساعة معتمدة")
        assert parsed.groups[0].min_credits == 90.0

    def test_level(self):
        parsed = parse_prerequisites("المستوى 6")
        assert parsed.groups[0].min_level == 6

    def test_course_number_is_not_read_as_credit_hours(self):
        # 'عال 1110' contains digits that could be mistaken for an hour
        # threshold. It must not be.
        parsed = parse_prerequisites("عال 1110")
        assert parsed.groups[0].min_credits is None

    def test_credit_rule_combined_with_course(self):
        parsed = parse_prerequisites("عال 1110 + اجتياز 90 ساعة")
        assert len(parsed.groups) == 2
        codes = [g.options for g in parsed.groups]
        assert ["CS1110"] in codes
        assert any(g.min_credits == 90.0 for g in parsed.groups)


class TestUnparseable:
    def test_free_text_is_flagged_not_dropped(self):
        parsed = parse_prerequisites("موافقة القسم")
        assert parsed.groups == []
        assert parsed.unparsed is not None
        assert not parsed.ok

    def test_partial_parse_still_flags_remainder(self):
        parsed = parse_prerequisites("عال 1110 + موافقة المرشد الأكاديمي")
        assert len(parsed.groups) == 1
        assert parsed.groups[0].options == ["CS1110"]
        assert parsed.unparsed is not None
        assert not parsed.ok
