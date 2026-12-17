# Evaluation protocols

This directory is the benchmark, artifact and release evidence
pack. Its job is to keep six kinds of evidence separate, so a
green test suite is never read as optimizer quality, predictive
quality, or real-world learning evidence, and a generator
compile check is never read as reproducibility.

## The six categories

1. **Correctness.** Hand-known answers for the scoring metrics
   (Brier, log loss, MAE) and the recall curve. A failure here
   is a code defect.
2. **Exact-oracle feasible instances.** Five fixed planning
   fixtures small enough for the independent brute-force oracle
   to enumerate exactly. Greedy, planner, mixed-neighborhood
   and exact solver objectives and gaps are measured against
   the true optimum of each enumerated domain. Optimality
   statements apply only to those domains.
3. **Adversarial inputs.** An invalid prediction that must be
   rejected, and the exact adapter on larger instances past
   its enumerated bound, where it must refuse by name instead
   of approximating. Refusals are shown in the report.
4. **Scalability profiles.** Three larger fixed instances past
   the oracle bound, so no gap is claimed. Objective, sessions
   and expansions are deterministic and enter the published
   table against the greedy baseline. Runtime is recorded with
   its environment and is never part of the tolerance
   comparison, because it depends on the machine.
5. **Chronological predictive evaluation.** Walk-forward
   scoring on a fixed offline simulation fixture (three
   topics, 72 scored binary events, days 0 to 82): every event
   is scored once from strictly earlier events, against the
   constant and difficulty-default baselines. A model that
   cannot run on the fixture data is excluded with the reason
   shown. A contender that does not beat its baseline is
   shown too, with the forward path stated.
6. **Consent-cleared real observation sets.** None exist in
   this repository. The category is empty with status
   `not_measured`, no datasets, and no metric. It gains
   numbers only from a contributed set whose consent and
   provenance are recorded in the dataset registry. No
   synthetic fixture is ever labelled observed behavior, and
   the registry validator checks that mechanically.

## What every pack records

- Commit hash the pack was generated from, and the package
  version with its release action. An evidence-only change
  carries no release or version bump.
- Dependency lock and installed versions. This repository has
  no lock file, so the pack records `absent` and lists the
  installed versions it measured with, instead of inventing a
  lock.
- Python version and runtime environment.
- The reproduction command and the smoke command.
- Dataset checksums: one per dataset in `datasets.json`, plus
  the combined dataset checksum in the pack metadata.
- Model versions for every registered memory model.
- Evaluation period: the chronological fixture days, and
  `not_measured` for real observations.
- Random-seed policy for offline simulations: the
  chronological fixture draws binary outcomes with
  `random.Random(15)`, once, in topic order alpha, beta,
  gamma. Solvers, the oracle and the metrics are deterministic
  and use no random seed. No seed was selected on results.
- Comparison baselines: greedy, planner, the brute-force
  oracle optimum, `constant/1.0`, and
  `exponential-default/1.0`.

## Reproducing

Automated CI runs correctness plus a small smoke reproduction
through the existing pytest workflow
(`tests/test_stage3_studyforge_15.py`): one oracle fixture, one
adversarial refusal, one scalability profile, the chronological
fixture, the empty real category, manifest verification, and
tamper detection on a copied artifact tree.

The full evaluation is reproduced manually from a clean
checkout with the recorded command:

```bash
python benchmarks/evidence_pack.py --check
```

That runs all five oracle fixtures, all adversarial inputs,
all three scalability profiles and the chronological scoring,
compares every row against the fixed published table in
`reports/published-table.json` within its stated numeric
tolerance, verifies the artifact manifest, and exits nonzero
naming every mismatch.

## Artifacts and the manifest

- `datasets.json` is the dataset registry: category,
  provenance label, size and checksum for every dataset, plus
  the empty consent-cleared real category.
- `reports/published-table.json` is the fixed published
  evaluation table with its metadata and failures.
- `reports/published-report.md` is the same pack rendered for
  reading, failures included.
- `manifest.json` pins every artifact of the pack by SHA-256
  and size, including this protocol, the benchmark script, the
  evidence module and `pyproject.toml`. It cannot hash itself;
  everything else is pinned, so changed data is detected by
  path.

Regenerate after an intentional change with:

```bash
python benchmarks/evidence_pack.py --write
```

Then review the diff. Regeneration is always visible because
the manifest hashes move with the artifacts.

## Failures stay visible

Solver gaps above zero, model exclusions, exact-solver
refusals, and contenders that do not beat their baseline are
listed in the report's failures section. Filtering a failure
out of the report is a defect in the pack, and the test suite
checks that every published failure appears in the rendered
report.
