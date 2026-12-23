# StudyForge evaluation evidence report

Six categories, kept separate. Fixture and offline simulation numbers measure the machinery on fixed inputs; they are never observed behavior. The consent-cleared real category is empty and not_measured until a real set is contributed with its consent and provenance recorded.

## How this was produced

- Commit: `e5e1368452a98f05c92528dffa00babe0d20b6dd`
- Package version: 1.2.0 (release action: none)
- Python: 3.12.3 on Linux-7.0.0-58-generic-x86_64-with-glibc2.39
- Reproduce: `python benchmarks/evidence_pack.py --check`
- Smoke: `python benchmarks/evidence_pack.py --quick`
- Dataset checksum: `c2e693cd8c35a92a516078f571332a7c90922d33fd620325741b511a4c43c07c`
- Dependency lock: absent
- Dependency versions: beautifulsoup4 4.15.0, numpy 2.5.5, pytest 9.2.0, pyyaml 6.0.4
- Model versions: constant/1.0, exponential-default/1.0, exponential/1.0, fsrs-adapter/1.0, hlr/1.0
- Evaluation period: chronological fixture days [0, 82]; real observations not_measured
- Random-seed policy: offline simulations only: the chronological fixture draws binary outcomes with random.Random(15), once, in topic order alpha, beta, gamma; solvers, the oracle and the metrics are deterministic and use no random seed; no seed was selected on results
- Comparison baselines: greedy, planner, brute_force_oracle_optimum, constant/1.0, exponential-default/1.0

## Published table

| Category | Case | Metric | Value | Baseline | Provenance |
|---|---|---|---:|---|---|
| correctness | metric_known_answers | brier | 0.250000 | hand_computed | fixture |
| correctness | metric_known_answers | log_loss | 0.693147 | hand_computed | fixture |
| correctness | metric_known_answers | mae | 0.500000 | hand_computed | fixture |
| correctness | recall_known_answer | recall | 0.367879 | hand_computed | fixture |
| exact_oracle | tight_shared_deadline | optimum | 1.581776 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | exact_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | exact_objective | 1.581776 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | greedy_gap | 0.081418 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | greedy_objective | 1.500358 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | mixed_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | mixed_objective | 1.581776 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | planner_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | tight_shared_deadline | planner_objective | 1.581776 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | optimum | 2.636770 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | exact_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | exact_objective | 2.636770 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | greedy_gap | 0.290217 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | greedy_objective | 2.346553 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | mixed_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | mixed_objective | 2.636770 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | planner_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | adversarial_shared_deadlines | planner_objective | 2.636770 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | optimum | 1.515409 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | exact_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | exact_objective | 1.515409 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | greedy_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | greedy_objective | 1.515409 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | mixed_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | mixed_objective | 1.515409 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | planner_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | shared_topic_two_exams | planner_objective | 1.515409 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | optimum | 0.780405 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | exact_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | exact_objective | 0.780405 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | greedy_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | greedy_objective | 0.780405 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | mixed_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | mixed_objective | 0.780405 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | planner_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | rest_day_and_caps | planner_objective | 0.780405 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | optimum | 1.542301 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | exact_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | exact_objective | 1.542301 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | greedy_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | greedy_objective | 1.542301 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | mixed_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | mixed_objective | 1.542301 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | planner_gap | 0.000000 | brute_force_oracle_optimum | fixture |
| exact_oracle | prior_reviews | planner_objective | 1.542301 | brute_force_oracle_optimum | fixture |
| adversarial | invalid_prediction | rejected | 1 | must_reject | fixture |
| adversarial | larger_adversarial_shared_deadlines | exact_refused | 1 | must_refuse | fixture |
| adversarial | larger_tight_shared_deadlines | exact_refused | 1 | must_refuse | fixture |
| adversarial | larger_long_horizon | exact_refused | 1 | must_refuse | fixture |
| scalability | larger_adversarial_shared_deadlines | greedy_objective | 7.460781 | greedy | fixture |
| scalability | larger_adversarial_shared_deadlines | planner_objective | 7.607801 | greedy | fixture |
| scalability | larger_adversarial_shared_deadlines | planner_delta_greedy | 0.147019 | greedy | fixture |
| scalability | larger_adversarial_shared_deadlines | planner_expansions | 3798 | greedy | fixture |
| scalability | larger_tight_shared_deadlines | greedy_objective | 8.088389 | greedy | fixture |
| scalability | larger_tight_shared_deadlines | planner_objective | 8.478210 | greedy | fixture |
| scalability | larger_tight_shared_deadlines | planner_delta_greedy | 0.389821 | greedy | fixture |
| scalability | larger_tight_shared_deadlines | planner_expansions | 4594 | greedy | fixture |
| scalability | larger_long_horizon | greedy_objective | 9.915740 | greedy | fixture |
| scalability | larger_long_horizon | planner_objective | 10.008801 | greedy | fixture |
| scalability | larger_long_horizon | planner_delta_greedy | 0.093061 | greedy | fixture |
| scalability | larger_long_horizon | planner_expansions | 19077 | greedy | fixture |
| chronological_predictive | constant/1.0 | brier | 0.247621 | constant/1.0 | offline_simulation |
| chronological_predictive | constant/1.0 | log_loss | 2.033433 | constant/1.0 | offline_simulation |
| chronological_predictive | constant/1.0 | n_scored | 72 | constant/1.0 | offline_simulation |
| chronological_predictive | constant/1.0 | coverage | 1.000000 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential-default/1.0 | brier | 0.272738 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential-default/1.0 | log_loss | 4.458589 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential-default/1.0 | n_scored | 72 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential-default/1.0 | coverage | 1.000000 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential/1.0 | brier | 0.264788 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential/1.0 | log_loss | 3.029204 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential/1.0 | n_scored | 72 | constant/1.0 | offline_simulation |
| chronological_predictive | exponential/1.0 | coverage | 1.000000 | constant/1.0 | offline_simulation |
| consent_cleared_real | consent_cleared_real_observations | brier | not_measured | constant/1.0 | not_measured |

Runtime on scalability profiles is recorded in the pack with its environment and is not part of the tolerance comparison, because it depends on the machine. Objective, sessions and expansions are deterministic and are compared.

## Failures and exclusions

- exact_oracle / tight_shared_deadline: greedy gap to oracle optimum 0.081418 on this fixture
- exact_oracle / adversarial_shared_deadlines: greedy gap to oracle optimum 0.290217 on this fixture
- adversarial / larger_adversarial_shared_deadlines: exact adapter refusal shown: exact adapter domain too large for 'larger_adversarial_shared_deadlines': 114 candidate slots exceeds the bound of 40; the exact bound applies only to small enumerated domains, so use a competing solver at a fixed expansion budget for larger instances
- adversarial / larger_tight_shared_deadlines: exact adapter refusal shown: exact adapter domain too large for 'larger_tight_shared_deadlines': 126 candidate slots exceeds the bound of 40; the exact bound applies only to small enumerated domains, so use a competing solver at a fixed expansion budget for larger instances
- adversarial / larger_long_horizon: exact adapter refusal shown: exact adapter domain too large for 'larger_long_horizon': 161 candidate slots exceeds the bound of 40; the exact bound applies only to small enumerated domains, so use a competing solver at a fixed expansion budget for larger instances
- chronological_predictive / exponential-default/1.0: brier 0.272738 does not beat the constant baseline 0.247621 on this offline fixture; the forward path is judgement on consent-cleared logs, which do not exist here yet
- chronological_predictive / exponential/1.0: brier 0.264788 does not beat the constant baseline 0.247621 on this offline fixture; the forward path is judgement on consent-cleared logs, which do not exist here yet
- chronological_predictive / fsrs-adapter/1.0: model excluded, shown not hidden: FSRS fits item-level binary outcomes only: event on day 0 has no item id or is not marked binary; use the exponential or HLR model for topic-level fractional recall

## Consent-cleared real observations

Status: not_measured. Datasets: none. This category gains numbers only from a contributed set with consent and provenance recorded in the dataset registry.
