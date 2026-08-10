"""Eligibility is the part that must never be wrong, so it gets the most tests."""

from __future__ import annotations

import pytest

from nahj.engine.eligibility import (
    CompletedCourse,
    RuleGroup,
    evaluate,
    grade_points,
    is_passing,
)


def done(code: str, grade: str = "B", credits: float = 3.0) -> CompletedCourse:
    return CompletedCourse(code=code, grade=grade, credits=credits)


def taking(code: str) -> CompletedCourse:
    return CompletedCourse(code=code, grade=None, credits=3.0, in_progress=True)


class TestGrades:
    def test_latin_scale(self):
        assert grade_points("A+") == 5.0
        assert grade_points("D") == 2.0
        assert grade_points("F") == 1.0

    def test_arabic_letters(self):
        assert grade_points("أ+") == 5.0
        assert grade_points("ج") == 3.0

    def test_arabic_words(self):
        assert grade_points("ممتاز مرتفع") == 5.0
        assert grade_points("مقبول") == 2.0

    def test_unknown_grade_is_none(self):
        assert grade_points("Z") is None
        assert grade_points(None) is None

    def test_passing_boundary(self):
        assert is_passing("D") is True
        assert is_passing("F") is False
        # An unknown grade is not a pass. Failing closed matters here: a
        # student told they are eligible when they are not wastes a
        # registration slot.
        assert is_passing("???") is False


class TestSingleRequirement:
    def test_satisfied(self):
        rules = [RuleGroup(options=("CS140",))]
        result = evaluate(rules, [done("CS140")])
        assert result.eligible
        assert result.satisfied == ["CS140"]

    def test_missing(self):
        rules = [RuleGroup(options=("CS140",))]
        result = evaluate(rules, [done("CS104")])
        assert not result.eligible
        assert result.missing == ["CS140"]

    def test_failed_prerequisite_does_not_count(self):
        rules = [RuleGroup(options=("CS140",))]
        result = evaluate(rules, [done("CS140", grade="F")])
        assert not result.eligible

    def test_case_insensitive_codes(self):
        rules = [RuleGroup(options=("cs140",))]
        assert evaluate(rules, [done("CS140")]).eligible


class TestOrGroups:
    def test_either_option_satisfies(self):
        rules = [RuleGroup(options=("CS140", "CS141"))]
        assert evaluate(rules, [done("CS141")]).eligible
        assert evaluate(rules, [done("CS140")]).eligible

    def test_neither_option_fails_with_readable_message(self):
        rules = [RuleGroup(options=("CS140", "CS141"))]
        result = evaluate(rules, [done("CS104")])
        assert not result.eligible
        assert result.missing == ["CS140 or CS141"]


class TestAndGroups:
    def test_all_groups_required(self):
        rules = [RuleGroup(options=("CS140",)), RuleGroup(options=("MATH201",))]
        assert not evaluate(rules, [done("CS140")]).eligible
        assert evaluate(rules, [done("CS140"), done("MATH201")]).eligible

    def test_mixed_and_or(self):
        # (CS140 or CS141) and MATH201
        rules = [RuleGroup(options=("CS140", "CS141")), RuleGroup(options=("MATH201",))]
        assert evaluate(rules, [done("CS141"), done("MATH201")]).eligible
        assert not evaluate(rules, [done("CS141")]).eligible


class TestThresholds:
    def test_credit_threshold(self):
        rules = [RuleGroup(min_credits=90)]
        assert evaluate(rules, [], completed_credits=95).eligible
        assert not evaluate(rules, [], completed_credits=80).eligible

    def test_level_threshold(self):
        rules = [RuleGroup(min_level=6)]
        assert evaluate(rules, [], current_level=7).eligible
        assert not evaluate(rules, [], current_level=5).eligible

    def test_credit_threshold_message(self):
        result = evaluate([RuleGroup(min_credits=90)], [], completed_credits=10)
        assert result.missing == ["90 credit hours"]


class TestMinGrade:
    def test_grade_requirement_enforced(self):
        rules = [RuleGroup(options=("CS140",), min_grades=("C",))]
        assert evaluate(rules, [done("CS140", grade="B")]).eligible
        assert not evaluate(rules, [done("CS140", grade="D")]).eligible

    def test_exact_min_grade_passes(self):
        rules = [RuleGroup(options=("CS140",), min_grades=("C",))]
        assert evaluate(rules, [done("CS140", grade="C")]).eligible


class TestInProgress:
    def test_excluded_by_default(self):
        rules = [RuleGroup(options=("CS140",))]
        assert not evaluate(rules, [taking("CS140")]).eligible

    def test_included_when_planning_ahead(self):
        rules = [RuleGroup(options=("CS140",))]
        assert evaluate(rules, [taking("CS140")], allow_in_progress=True).eligible


class TestUncertainty:
    def test_unparsed_rule_is_surfaced_not_ignored(self):
        # A rule we could not parse must not silently become "eligible".
        rules = [RuleGroup(needs_review=True, note="اجتياز مقررات المستوى السادس")]
        result = evaluate(rules, [])
        assert not result.trustworthy
        assert "اجتياز مقررات المستوى السادس" in result.uncertain

    def test_uncertainty_does_not_block_when_other_rules_pass(self):
        # The student is told "probably eligible, but check this rule",
        # which is more useful than a hard no.
        rules = [RuleGroup(options=("CS140",)), RuleGroup(needs_review=True, note="unclear")]
        result = evaluate(rules, [done("CS140")])
        assert result.eligible
        assert not result.trustworthy


class TestEdgeCases:
    def test_no_rules_means_eligible(self):
        result = evaluate([], [])
        assert result.eligible
        assert result.trustworthy

    def test_empty_group_is_uncertain_not_satisfied(self):
        result = evaluate([RuleGroup()], [])
        assert result.uncertain

    @pytest.mark.parametrize("credits", [0, 89.5, 90, 200])
    def test_credit_boundary(self, credits):
        rules = [RuleGroup(min_credits=90)]
        assert evaluate(rules, [], completed_credits=credits).eligible == (credits >= 90)
