# Planner invariants and migration

The rules the planner promises to keep, in one place. Each invariant
names the code that enforces it and the test that pins it, so a future
change that breaks one fails a named test instead of silently changing
what a plan means. Nothing here is new behavior invented for this
document: items marked "already enforced" were verified on main before
this unit was written, and the one item that was missing (backup on
save) is called out as new in ST7.

## 1. Stable topic identity and exam bindings

A knowledge topic has one stable ID, the slug of its display name
(`state.topic_id`, `src/studyforge/state.py:185`), and one memory
state (`S`, `last_review`). Exams bind to that ID with a weight; the
deadline comes from the exam, never from the topic
(`state.new_state`, `state.py:281`). A topic shared by two exams
keeps one memory state and contributes weight times recall at EACH
bound exam's deadline (`planner.PlanTopic`, `src/studyforge/planner.py:168`).

Enforced by: `validate_config` rejects duplicate topic names within
an exam and names that slug to the same ID (`state.py:61`);
`validate_state` rejects bindings to unknown topics and topics bound
to no exam (`state.py:362`); `PlanTopic` rejects empty or duplicate
bindings (`planner.py:168`).

Pinned by: `tests/test_state.py` (stable IDs, shared-topic
bindings), `tests/test_stage3_studyforge_st1.py` (shared topic keeps
its memory and both bindings after migration).

## 2. Persisted schema version

Persisted state carries an explicit `schema_version`
(`state.SCHEMA_VERSION = 1`, `state.py:21`). Every save stamps it
(`state.save_state`, `state.py:655`) and every fresh state carries it
(`state.new_state`, `state.py:281`). A state with no version key is
legacy version 0. A version newer than the build understands is
rejected, never silently read (`state.migrate_state`, `state.py:326`).

Pinned by: `tests/test_stage3_studyforge_st1.py`
(`test_current_format_loads_unchanged`,
`test_future_schema_version_rejected`).

## 3. Migration from the pre-ST1 format

`state.load_state` migrates a legacy version 0 state in memory before
validating it (`state.py:673`). Migration rebuilds the exam bindings
from the config's exam topic lists, the same source `new_state` uses,
so a topic shared by two exams becomes one memory state with one
binding per exam and no binding is lost
(`state._migrate_v0`, `state.py:585`). A legacy topic no exam
references still keeps its memory state. Legacy history entries keep
naming topics by display name; they pass through unchanged and are
treated as unusable for as-of replay rather than rewritten
(see invariant 8).

Pinned by: `tests/test_stage3_studyforge_st1.py`
(`test_legacy_fresh_state_migrates_to_new_state_shape`,
`test_legacy_shared_topic_keeps_memory_and_both_bindings`).

## 4. Idempotent migration

Migrating a current state changes nothing, and migrating twice is the
same as migrating once. Migration never mutates its input dict and
never writes to disk (`state.migrate_state`, `state.py:326`).

Pinned by: `tests/test_stage3_studyforge_st1.py`
(`test_migration_is_idempotent`) and
`tests/test_stage3_studyforge_7.py`
(`test_migration_is_idempotent`).

## 5. Round-trip serialization

Saving a state and loading it back yields the same state
(`state.save_state` / `state.load_state`, `state.py:655` /
`state.py:673`). Loading a state and saving it again does not change
the file.

Pinned by: `tests/test_stage3_studyforge_st1.py`
(`test_round_trip_serialization_is_stable`),
`tests/test_memory.py` (`test_state_roundtrip`), and
`tests/test_stage3_studyforge_7.py`
(`test_round_trip_serialization_is_stable`).

## 6. Non-destructive failure

A state that cannot be loaded or migrated raises a clear error and
leaves the file on disk exactly as it was: corrupt JSON, a malformed
legacy state, and a future schema version all fail without modifying
the file (`state.migrate_state` and `state.load_state`,
`state.py:326` / `state.py:673`).

Pinned by: `tests/test_stage3_studyforge_st1.py`
(`test_corrupt_state_fails_and_leaves_file_untouched`,
`test_unmigratable_legacy_state_fails_and_leaves_file_untouched`,
`test_future_schema_version_rejected`) and
`tests/test_stage3_studyforge_7.py`
(`test_loading_legacy_state_leaves_file_untouched`).

## 7. Backup state is preserved (new in ST7)

Saving never destroys the last good state. Before `save_state`
overwrites a state file, it copies the previous file byte for byte to
`<path>.bak` in the same directory (`state.save_state`,
`state.py:655`). The backup always holds the immediately previous
saved state and nothing older: each save replaces it. A first save
creates no backup, since there is no previous state to keep. The
backup is a byte copy, so it loads exactly as the file it came from
did. The CLI commands (`plan`, `log`, `replan`) all save through
`save_state`, so every one of them preserves a backup.

Pinned by: `tests/test_stage3_studyforge_7.py`
(`test_save_preserves_backup_of_previous_state`,
`test_backup_holds_only_the_immediately_previous_state`,
`test_saved_state_still_round_trips_with_backup_present`).

## 8. Calculation semantics

Recall follows the Ebbinghaus curve `R(t) = exp(-t / S)` with
stability `S` in days (`memory.recall`, `src/studyforge/memory.py:91`).
A review at elapsed time `t` with retrievability `R` grows stability
by `S' = S * (1 + GROWTH * (1 - R))` with `GROWTH = 1.0`
(`memory.TopicState.review`, `memory.py:126`): reviewing at full
recall leaves `S` unchanged, reviewing after full decay doubles it.
Initial stability comes from the 1 to 5 difficulty rating as
`S0 = 3.0 / difficulty` (`memory.initial_stability`, `memory.py:98`).
Logged reviews with an observed recall fraction refit a topic's
personal stability by least squares on log recall once three usable
pairs exist, clamped to 0.1 to 60 days (`memory.fit_stability`,
`memory.py:58`).

The planning objective is the sum over topics and their exam bindings
of weight times predicted recall at the exam day
(`planner.objective`, `planner.py:420`). Greedy allocation adds the
single session with the largest marginal gain; ties break by topic
name then day, so the result is fully deterministic and the seed
parameter is accepted for interface stability only
(`planner.greedy`, `planner.py:871`). Local search applies the single
best move (relocate or drop a session) until no move improves the
objective (`planner.local_search`, `planner.py:900`). A move counts
only when it improves the objective by more than `MIN_GAIN = 1e-12`
(`planner.py:61`). Candidate gains are computed by delta scoring: a
session added to, dropped from, or moved between topics changes only
the involved topics' contributions, and per-topic trajectories are
cached as chronological snapshots keyed by the full session list, so
the search evaluates the same candidates as a full recompute without
paying for one (`planner._SearchRun`, `planner._ObjectiveCache`).
After each accepted relocation the freed capacity is refilled by
deterministic re-augmentation, and when the oracle gap justifies it a
bounded two-session exchange phase swaps session days pairwise
(`planner._exchange_search`, `planner.oracle_gap`). No randomized
restarts are used anywhere. `build_plan` accepts an optional
per-day caps map; the what-if path runs the same pipeline under
those caps, so a what-if plan and the standard plan are built by
the same search and extra capacity can only help.

Pinned by: `tests/test_memory.py` (recall formula, review update
rule, initial stability, fitting),
`tests/test_stage3_studyforge_01.py` (as-of values hand-derived),
`tests/test_planner.py` (`test_deterministic_given_seed`,
`test_local_search_never_hurts`),
`tests/test_stage3_studyforge_05.py` (deltas equal full recomputation,
greedy and local search match the full-recompute oracle, cache
invalidation, re-augmentation, exchange improvement, byte-identical
plans in fresh processes, oracle-gap values).

## 9. As-of evaluation discipline

Each exam's recall is computed from the memory state as of that
exam's day. Only logged reviews strictly before the exam day may
inform the estimate; otherwise the state is rebuilt by replaying the
recorded review history from the initial stability
(`planner._asof_base`, `planner.py:282`). When the recorded history
cannot reconstruct the as-of state (no history was supplied, or a
migrated legacy state's history names topics by display name), the
estimate is marked unavailable (`None`) instead of fabricated
(`planner.simulate`, `planner.py:361`). Planning objectives take an
explicit as-of day: only exams still in the future participate in
forward replanning (`planner.objective`, `planner.py:420`).
`state.readiness` applies the same rule to past exams.

Pinned by: `tests/test_stage3_studyforge_01.py` (shared-topic
day-7/day-21 counterexample, no-reviews-before-exam case, past-exam
exclusion, historical readiness invariance, unavailable marking for
display-name legacy history).

## 10. Same-day review behavior

A planned session on the same day as the last review (logged or
planned) changes nothing: a repeat review on the same day sees recall
1 and gains no stability (`planner.simulate`, `planner.py:361`; the
same rule in `memory.TopicState.review`, `memory.py:126`). At most one
session per topic per day affects the memory state, so the
two-per-day cap (`planner.MAX_PER_TOPIC_PER_DAY = 2`,
`planner.py:60`) is a scheduling guardrail against cramming, not two
learning events.

Pinned by: `tests/test_memory.py`
(`test_same_day_review_gives_no_gain`) and
`tests/test_stage3_studyforge_7.py`
(`test_planner_session_on_last_review_day_is_a_noop`,
`test_planner_second_same_day_session_is_a_noop`,
`test_planner_next_day_session_counts`).

## 11. Rest days and the no-review prior

No session is ever scheduled on a rest day, on or after a topic's
exam day, and no day exceeds its minutes cap
(`planner.greedy` / `planner.local_search`, `planner.py:871` /
`planner.py:900`). A topic never reviewed as of an exam day has
recall zero there, and its first review is treated as full learning
(`R = 0` at review, so stability doubles)
(`planner.simulate`, `planner.py:361`).

Pinned by: `tests/test_planner.py`
(`test_plan_respects_rest_days`,
`test_no_sessions_on_or_after_exam_day`,
`test_plan_respects_daily_cap`,
`test_simulate_no_sessions_is_baseline`),
`tests/test_memory.py` (`test_fresh_topic_has_zero_recall`,
`test_first_review_gets_full_gain`).

## 12. The example plan regenerates deterministically

Building the plan from the included `exams.yaml` twice, from fresh
state both times, yields the identical plan and the identical
objective: 72 sessions, objective 2.312646. The figure was 2.278051
before A05; the exchange phase finds swaps single moves cannot see,
so the same 72 sessions now score higher. The session count is
published in the README evidence table.

Pinned by: `tests/test_stage3_studyforge_7.py`
(`test_example_plan_regenerates_deterministically`) and
`tests/test_dashboard.py` (dashboard objective against the same
figure).

## 13. Guarded initialization (new in A03)

`plan` rebuilds state from scratch, so rerunning it on a state file
that already holds logged observations would wipe the history.
`cmd_plan` refuses when the state file exists and holds any history
entries, unless `--reset` is passed (`cli.cmd_plan`,
`src/studyforge/cli.py:190`). A state with no history rebuilds
freely, which is how a model flag re-tags a fresh plan.

Pinned by: `tests/test_stage3_studyforge_a03.py`
(`test_plan_refuses_to_wipe_history_without_reset`,
`test_plan_twice_without_history_still_works`).

## 14. Append-only observations (new in A03)

Every logged observation carries a stable identity: an immutable
event ID, the date the session happened, and the time it was
recorded (`cli.cmd_log`, `src/studyforge/cli.py:230`). Event IDs are
unique across the history and validated on load
(`state.validate_state`, `src/studyforge/state.py:388`). A log
command that exactly repeats an observation already recorded is
refused before anything is applied, so the minutes are never counted
twice; the comparison uses the command's own inputs, because the
derived activity kind depends on the state at log time and cannot
identify the command. Every planned session carries a stable session
ID derived from its own content and a status: pending, completed,
skipped, or superseded (`state.session_id`,
`src/studyforge/state.py:38`; `state.PLAN_SESSION_STATUSES`,
`state.py:30`). Logging a session marks its planned session
completed with the planned minutes against the logged minutes
(`cli._reconcile_log`, `src/studyforge/cli.py:141`). Replanning
keeps every past session and every observation: a past session
nobody logged becomes skipped, a future session the new plan drops
becomes superseded, each with a reason code, and a completed
session is never rewritten (`cli._store_plan`,
`src/studyforge/cli.py:91`).

Pinned by: `tests/test_stage3_studyforge_a03.py`
(`test_log_assigns_stable_event_identity`,
`test_duplicate_log_refused`,
`test_duplicate_log_with_explicit_activity`,
`test_log_reconciles_planned_session`,
`test_replan_preserves_observations_and_past_sessions`,
`test_store_plan_marks_dropped_future_sessions_superseded`,
`test_store_plan_marks_passed_sessions_skipped`,
`test_session_ids_stable_across_replan`,
`test_duplicate_event_ids_rejected`,
`test_unknown_session_status_rejected`).

## 15. Atomic writes and history replay (new in A03)

Saving writes the new state to a temporary file in the same
directory and moves it over the target, so an interrupted write
leaves the previous valid file in place (`state.save_state`,
`src/studyforge/state.py:809`). The previous file is still copied
to `<path>.bak` first (see invariant 7). Rebuilding each topic's
memory state from its logged events reproduces the stored state: the
same update rule `log` uses, then the same stability refit
(`state.replay_history`, `src/studyforge/state.py:953`). Entries
that name a topic by display name (migrated legacy states) cannot
be attributed to one topic and are skipped, so replay of such a
state covers only its ID-keyed events.

Pinned by: `tests/test_stage3_studyforge_a03.py`
(`test_save_state_atomic_on_interrupted_write`,
`test_save_state_leaves_no_temp_files`,
`test_replay_reproduces_memory_state`,
`test_old_state_without_event_fields_still_loads`).

## 16. Exam utility: normalized weights, exam priority, fairness (new in A08)

The objective used to sum raw weight times recall per binding, so an
exam whose topic weights happened to sum to 5 implicitly dominated
one whose weights summed to 1, independent of any stated exam
importance. The utility policy (`utility.UtilityPolicy`,
`src/studyforge/utility.py`) separates the two: per-exam normalized
topic weights `q_{e,t} = w_{e,t} / sum_t w_{e,t}` and exam priority
`p_e`, with the normalized objective `J = sum_e p_e sum_t q_{e,t}
R_{e,t}`. Rescaling every weight inside one exam leaves the
normalized weights, and therefore the normalized plan, unchanged;
declaring a higher priority for an exam moves sessions toward it.

The default policy is `legacy`: the old raw sum, exactly. A config
with no `utility` block and no per-exam `priority` normalizes at load
time to the legacy policy with every priority 1.0 (`state.validate_config`,
`src/studyforge/state.py`), so older configs, states, and pinned
figures are unchanged; this is the versioned compatibility migration,
and nothing is reinterpreted until the user opts in with a `utility`
block or a `--policy` flag. A fairness floor (a readiness level in
[0, 1]) needs a normalized or min-readiness policy and is rejected
under legacy. Per-exam readiness is the normalized recall
`sum_t q_{e,t} R_{e,t}` (`planner.exam_readiness`).

Under the `min_readiness` policy the plan is judged by its weakest
exam (the minimum normalized readiness); the search maximizes the
normalized weighted sum and a final lift pass (`planner._lift_weakest_exam`)
then raises the weakest exam first, weakest then next weakest, until
the floor is met or no single session move improves the minimum
readiness any further. The lift only ever accepts a move that raises
the minimum readiness across all exams, so it can never make the
weakest exam worse to help another; when no move helps, the shortfall
is reported (`floor_met: False`) instead of silently leaving the weak
exam at zero. The lift respects the daily cap (with per-day overrides),
rest days, exam deadlines, and the per-topic-per-day cap, and it is
deterministic: ties keep the earliest candidate in topic name then
day order. `planner.compare_policies` builds one plan per policy on
the same instance and reports per-exam readiness and Pareto dominance
(a plan dominates another when its readiness is at least as high on
every exam and strictly higher on at least one). Lexicographic
fairness is exposed as the sorted readiness vector in
`planner.policy_report` and the weakest-first lift order; a full
lexicographic optimization is not implemented.

Pinned by: `tests/test_stage3_studyforge_08.py`
(`test_stage3_studyforge_08_within_exam_rescaling_keeps_allocation`,
`test_stage3_studyforge_08_declared_priority_changes_allocation`,
`test_stage3_studyforge_08_fairness_floor_lifts_weak_exam`,
`test_stage3_studyforge_08_min_readiness_policy_reports_min`,
`test_stage3_studyforge_08_compare_policies_reports_pareto`,
`test_stage3_studyforge_08_deterministic_ties`).
