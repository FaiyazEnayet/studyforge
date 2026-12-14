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
`larger_instances` below holds the other end: fixed instances
past the oracle bound, where no optimum exists and solvers
compete on objective at a matched expansion budget with runtime
and peak memory reported.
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


def larger_instances() -> list:
    """Fixed larger instances for matched-budget competition.

    These sit past the oracle bound, so no optimum exists for
    them and no gap is claimed: solvers compete on objective at
    the planner's own expansion budget, with runtime and peak
    memory reported. Every instance is a literal with shared
    deadlines and topics bound to two exams, the shapes where a
    single greedy pass and one local optimum can stall. The
    adversarial instance rest days fall on both exam eves, so
    the last usable day before each deadline is contested by
    every topic at once.
    """
    return [
        SolverInstance(
            name="larger_adversarial_shared_deadlines",
            topics=(
                PlanTopic("T00", [("E2", 0.73, 14)], S=2.99,
                          last_review=None),
                PlanTopic("T01", [("E2", 0.68, 14)], S=3.89,
                          last_review=None),
                PlanTopic("T02", [("E2", 1.0, 14)], S=3.17,
                          last_review=None),
                PlanTopic("T03", [("E1", 1.3, 7), ("E2", 0.37, 14)],
                          S=2.09, last_review=None),
                PlanTopic("T04", [("E1", 1.46, 7)], S=3.63,
                          last_review=None),
                PlanTopic("T05", [("E2", 1.59, 14)], S=0.63,
                          last_review=None),
                PlanTopic("T06", [("E2", 0.94, 14)], S=2.55,
                          last_review=None),
                PlanTopic("T07", [("E2", 0.59, 14)], S=1.34,
                          last_review=None),
                PlanTopic("T08", [("E1", 0.95, 7), ("E2", 0.91, 14)],
                          S=3.31, last_review=None),
                PlanTopic("T09", [("E2", 1.02, 14)], S=3.87,
                          last_review=None),
            ),
            horizon=14, daily_cap=50, session_min=25,
            rest_days=frozenset({6, 13}),
        ),
        SolverInstance(
            name="larger_tight_shared_deadlines",
            topics=(
                PlanTopic("Algebra", [("Midterm", 1.2, 7),
                                      ("Final", 0.6, 14)],
                          S=1.4, last_review=None),
                PlanTopic("Biology", [("Midterm", 0.9, 7)],
                          S=0.7, last_review=None),
                PlanTopic("Chemistry", [("Final", 1.3, 14)],
                          S=2.2, last_review=None),
                PlanTopic("Databases", [("Final", 0.8, 14)],
                          S=3.1, last_review=None),
                PlanTopic("Economics", [("Midterm", 1.0, 7),
                                        ("Final", 0.5, 14)],
                          S=1.8, last_review=None),
                PlanTopic("French", [("Final", 0.7, 14)],
                          S=0.9, last_review=None),
                PlanTopic("Geometry", [("Midterm", 1.1, 7)],
                          S=2.6, last_review=None),
                PlanTopic("History", [("Final", 0.6, 14)],
                          S=1.1, last_review=None),
                PlanTopic("Logic", [("Midterm", 0.8, 7),
                                    ("Final", 0.9, 14)],
                          S=0.6, last_review=None),
                PlanTopic("Mechanics", [("Final", 1.4, 14)],
                          S=1.6, last_review=None),
                PlanTopic("Networks", [("Final", 0.9, 14)],
                          S=2.9, last_review=None),
                PlanTopic("Optics", [("Midterm", 0.7, 7)],
                          S=1.3, last_review=None),
            ),
            horizon=14, daily_cap=50, session_min=25,
            rest_days=frozenset({3, 10}),
        ),
        SolverInstance(
            name="larger_long_horizon",
            topics=(
                PlanTopic("Analysis", [("Midterm", 1.1, 10),
                                       ("Final", 0.8, 21)],
                          S=1.9, last_review=None),
                PlanTopic("Botany", [("Final", 0.8, 21)],
                          S=0.8, last_review=None),
                PlanTopic("Calculus", [("Midterm", 1.3, 10),
                                       ("Final", 0.6, 21)],
                          S=2.4, last_review=None),
                PlanTopic("Dynamics", [("Final", 1.2, 21)],
                          S=1.2, last_review=None),
                PlanTopic("Ethics", [("Midterm", 0.7, 10)],
                          S=3.0, last_review=None),
                PlanTopic("Fluids", [("Final", 1.0, 21)],
                          S=0.6, last_review=None),
                PlanTopic("Genetics", [("Final", 0.9, 21)],
                          S=1.7, last_review=None),
                PlanTopic("Harmonics", [("Midterm", 0.9, 10),
                                        ("Final", 0.7, 21)],
                          S=2.1, last_review=None),
                PlanTopic("Immunology", [("Final", 1.1, 21)],
                          S=1.0, last_review=None),
            ),
            horizon=21, daily_cap=75, session_min=25,
            rest_days=frozenset({7, 14}),
        ),
    ]
