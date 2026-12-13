"""Fixed competition fixtures (A10, part 1).

Every instance is a literal, so every run measures the same work:
no randomness, no network, no wall-clock dependence. The set is
deliberately adversarial in the ways greedy plus local search is
known to stall: a tight shared deadline where the first greedy
pick blocks the better spacing, a topic shared by two exams whose
one memory state must serve both deadlines, rest days with per-day
cap overrides, and prior reviews that change what a session is
worth. Each instance is small enough for the independent
brute-force oracle to enumerate exactly, which is what makes the
gap-to-oracle matrix a measurement instead of an estimate.

These fixtures are the solvable-size end of the competition.
Larger instances, where no oracle exists and solvers compete on
objective at a matched expansion budget with runtime and peak
memory reported, join when the stronger solvers do.
"""
from __future__ import annotations

from ..planner import PlanTopic
from .contract import SolverInstance


def competition_fixtures() -> list:
    """The fixed fixture set, in reporting order."""
    return [
        SolverInstance(
            name="tight_shared_deadline",
            topics=(
                PlanTopic("Alpha", [("E", 1.0, 5)], S=1.0,
                          last_review=None),
                PlanTopic("Beta", [("E", 1.0, 5)], S=3.0,
                          last_review=None),
            ),
            horizon=5, daily_cap=25, session_min=25,
        ),
        SolverInstance(
            name="adversarial_shared_deadlines",
            topics=(
                PlanTopic("A", [("E", 1.4, 4)], S=0.5,
                          last_review=None),
                PlanTopic("B", [("E", 1.0, 4), ("F", 0.8, 6)], S=2.5,
                          last_review=None),
                PlanTopic("C", [("F", 1.2, 6)], S=0.8,
                          last_review=None),
            ),
            horizon=6, daily_cap=25, session_min=25,
            rest_days=frozenset({2}),
        ),
        SolverInstance(
            name="shared_topic_two_exams",
            topics=(
                PlanTopic("Shared", [("E", 1.0, 4), ("F", 0.5, 6)],
                          S=1.0, last_review=None),
                PlanTopic("Solo", [("E", 0.5, 4)], S=2.0,
                          last_review=None),
            ),
            horizon=6, daily_cap=25, session_min=25,
        ),
        SolverInstance(
            name="rest_day_and_caps",
            topics=(
                PlanTopic("Alpha", [("E", 0.5, 4)], S=1.5,
                          last_review=None),
                PlanTopic("Beta", [("E", 0.3, 4)], S=1.0,
                          last_review=None),
                PlanTopic("Gamma", [("F", 0.2, 6)], S=0.75,
                          last_review=None),
            ),
            horizon=6, daily_cap=50, session_min=25,
            rest_days=frozenset({2}),
            caps=((0, 25), (5, 25)),
        ),
        SolverInstance(
            name="prior_reviews",
            topics=(
                PlanTopic("Alpha", [("E", 1.0, 5)], S=1.5,
                          last_review=0),
                PlanTopic("Beta", [("E", 1.0, 5)], S=1.0,
                          last_review=0),
            ),
            horizon=5, daily_cap=50, session_min=25,
            rest_days=frozenset({1}),
        ),
    ]
