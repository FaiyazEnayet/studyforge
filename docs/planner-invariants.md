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

## 16. Objective policies and exam utility (new in A08)

The planner objective is a versioned policy (`planner.ObjectivePolicy`,
`src/studyforge/planner.py`), not a fixed sum. Legacy scores the
original sum of weight times recall per binding and stays the default.
Normalized scores J as the sum over exams of the exam priority times
the per-exam normalized topic weights, so rescaling the weights inside
one exam cannot change the plan while a declared exam priority can.
Min-readiness scores the lowest per-exam readiness, and lexicographic
scores the sorted readiness vector weakest first with normalized
base-100 weights. A fairness floor rebuilds an additive plan with the
weakest exam's priority doubled round after round until every exam
reaches the floor, and reports honestly when the floor cannot be
reached. The exact oracle refuses the non-additive policies instead
of approximating them, since those objectives score whole exams and
do not split into per-topic contributions.

Per-exam readiness is the normalized weighted recall at the exam day,
the one scale every policy shares (`planner.exam_readiness`). The
policy is stored on the state's own versioned `objective_policy`
record, priorities live on the per-exam config entries, and a state
written before policies existed has neither and plans as legacy
(`state.policy_from_state`, `state.new_state`). The fairness modes
search by full recompute with displaced-add moves, since a greedy
pass can spend the last useful day on a strong exam and leave a
fast-forgetting exam no day that helps it. The min-readiness search
scores the minimum plus a thousandth of total readiness so a single
session has a gradient from an empty plan, while the reported
objective stays the plain minimum.

Pinned by: `tests/test_stage3_studyforge_08.py`
(`test_legacy_objective_is_raw_weight_sum`,
`test_normalized_objective_formula`,
`test_within_exam_rescaling_keeps_normalized_allocation`,
`test_exam_priority_changes_allocation`,
`test_min_readiness_lifts_weakest_exam`,
`test_lexicographic_lifts_weakest_exam`,
`test_fairness_floor_keeps_weak_exam`,
`test_unreachable_fairness_floor_reports_honestly`,
`test_exact_oracle_refuses_non_additive_policy`,
`test_new_state_stores_policy_and_old_state_migrates`,
`test_compare_policies_same_instance`).

## 17. Execution-aware replanning (new in A13)

Replanning starts from what actually happened, not from the
proposed calendar. The event ledger replays in canonical event
order up to the as-of day (`state.replay_history` with `as_of`,
`state.replay_topic_events`), the completed past is locked, and
only the remaining feasible days are optimized
(`replan.receding_horizon_replan`, `cli.cmd_replan`). A planned
session nobody logged is skipped, and a skipped review is not an
event, so it never updates memory as if it had been completed.
Unplanned study and feedback events count because they are
events; feedback alone still moves nothing. A backfilled event
(recorded late, dated earlier) appends to the ledger in recording
order and replays exactly as if logged on time: replay order is a
function of event content, a derived activity kind is re-derived
at its replay position, and fit intervals are recomputed from
event order. The same event history yields a byte-identical
remaining plan and plan diff, replans never schedule before the
as-of day, and no replan erases history or a past session record.

Each replan diff attributes its changes, in fixed order, to time
passing, new observations, exam weight changes, and availability
changes, by rebuilding counterfactual plans that change one
factor at a time from the context snapshot stored by `plan` or
the previous `replan` (`replan.context_snapshot`). A state
without a snapshot reports its net diff as unattributed and
stores a snapshot for the next replan. `replan --exam-weight` and
`replan --daily-cap` persist their change in the stored config;
`replan --diff-out` writes the deterministic diff JSON.

Pinned by: `tests/test_stage3_studyforge_13.py` (skipped review
leaves memory at the fresh state and the remaining plan matches a
fresh-memory oracle; backfill replay and backfill fitting match
logging on time; as-of replay excludes later events; no session
is scheduled in the past; the same history, shuffled or
backfilled, yields byte-identical remaining plans and diffs;
history and past sessions survive; each of the four diff reasons
is isolated in its own fixture; a legacy state without a context
reports unattributed; invalid replan inputs are refused with the
state file untouched).

## 18. Heterogeneous task durations (new in A09)

Variable-length planning is opt-in and the legacy fixed chunk
stays the default: with no activity templates declared,
`planner.build_plan_heterogeneous` delegates to `build_plan` and
reproduces its plan and objective exactly. With templates
declared, each kind of task carries its own duration, setup
minutes, minimum and maximum dose, and predicted effectiveness,
and an availability calendar gives each day its own cap with rest
days closed. A candidate task's cost is its duration plus setup,
plus a context-switch charge when its day gains another topic, so
an inexpensive task and an expensive task have distinct
opportunity costs in minutes and in gain per minute. Selection
runs three ways on the same candidates: density greedy (gain per
minute), absolute greedy (direct gain), and an exact oracle over
at most 20 candidate tasks that refuses larger sets by name.
Density greedy is measured, never assumed best: on the pinned
knapsack fixture it stops at a predicted gain of 27 where the
exact oracle packs 50. Predicted gains are standalone marginal
estimates scaled by template effectiveness, so repeated sessions
overstate their combined effect; every result therefore also
reports the true objective of the selected plan, recomputed
through `planner.objective`. Ties break deterministically by
gain, then cost, then task ID, independent of input order.
Configs may declare `activity_templates` and `availability`,
validated at load; a config without them plans exactly as before.
The CLI `compare-durations` command runs the comparison read-only
and never changes the stored plan.

Pinned by: `tests/test_stage3_studyforge_09.py` (density and
absolute greedy each losing to the exact oracle on knapsack
fixtures, distinct cheap and expensive opportunity costs, setup
and switch costs against caps, per-day availability with rest
days, deterministic ties under shuffled input, the exact bound
refused by name, template and calendar validation, legacy mode
reproducing the baseline plan and objective, variable lengths
respecting caps and exam days, predicted effect scaling with
effectiveness, the four-way strategy comparison, config loading
with and without the new blocks, and the CLI comparison leaving
the state file byte-identical).

## 19. Prerequisite structure and multi-skill items (new in A11)

An exams file may declare an optional `knowledge` block: skills,
prerequisite edges between them, and practice items tagged with
every skill they require. The block is validated at load and on
state read: cyclic prerequisites are rejected with the cycle
named, self-loops, duplicate edges, unknown skills, duplicate
item tags, and colliding stable IDs are refused, and skill and
item topic bindings must name declared topics. A topic shared by
two exams remains one knowledge state with both exam bindings,
and the item-to-skill incidence map retains every shared binding.
Topological order is deterministic (lexicographically smallest
ready skill first) and independent of declaration order.

The conservative gate is the one specified cross-skill rule, and
it gates timing only: an item's prerequisite ancestor skills each
need a stated minimum of activity, counted as direct activity on
the skill's bound topic or linked evidence from a logged shared
item tagged with that skill, always reported separately, and
practicing the gated item itself never counts. Sessions name the
item they practiced with `log --knowledge-item`, validated
against the declared items, and the read-only CLI `knowledge`
command reports structure and gate status without changing the
stored plan. Declaring the block is the opt-in to planner gating:
a planned session on a topic bound to a skill is allowed only
when every prerequisite ancestor skill already has the stated
minimum activity from logged history or sessions on strictly
earlier days. Gated sessions defer to the earliest later feasible
day, gate-satisfied sessions pull forward into slots the gate
would leave empty, and sessions with no feasible day drop, with
every move reported in the plan stats. The gate runs through
`plan`, `replan`, and `what-if`. No cross-skill benefit is modeled
(`cross_skill_benefit` is always None), evidence never changes a
recall, stability, or objective value, and the memory model does
not read the block. A config without the block keeps exactly its
previous shape and plans exactly as before. The ablation against
the independent-topic model on held-out items
(`planner.knowledge_ablation`) is labelled fixture and offline,
and reports no DAS3H-style baseline without item-level logs and
sufficient data.

Pinned by: `tests/test_knowledge.py` (cycles rejected and named,
bad edges and colliding IDs refused, deterministic topological
order under shuffled declaration, an independent brute-force
oracle checking reachability, cycle detection and order validity
on 60 seeded random graphs, incidence retaining shared bindings,
gate observability with direct and linked evidence separated and
no invented benefit, configurable minimum activity, config and
state round trip with shared topic bindings retained, legacy
shape without the block, and the CLI report leaving the state
file byte-identical while `log --knowledge-item` records linked
evidence and refuses undeclared items) and
`tests/test_stage3_studyforge_11_part_2.py` (legacy plan unchanged
without a graph, gated plan satisfying an independent gate oracle
with caps and exam days kept and the objective recomputed
exactly, direct and linked history each satisfying the gate,
unsatisfiable sessions dropped and reported, minimum activity
enforced, the held-out ablation labelled fixture and offline with
violations only on the independent-topic side, and CLI `plan`
gating end to end only when a block is declared).
