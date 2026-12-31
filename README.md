<p align="center"><img src="docs/readme-banner.svg?v=type-20261017b" alt="StudyForge: Study scheduling under time and exam constraints" width="1200"></p>

<h1 align="center">StudyForge</h1>

<p align="center">
  <a href="https://github.com/FaiyazEnayet/studyforge/actions/workflows/ci.yml"><img src="https://github.com/FaiyazEnayet/studyforge/actions/workflows/ci.yml/badge.svg?label=CI&labelColor=24292f" alt="CI"></a>
  <img src="https://img.shields.io/badge/license-MIT-4f6549?labelColor=24292f" alt="License: MIT">
  <img src="https://img.shields.io/badge/TypeScript-5.7-3776AB?labelColor=24292f" alt="TypeScript 5.7">
  <img src="https://img.shields.io/badge/built%20with-TypeScript%20%2B%20planning-013243?labelColor=24292f" alt="Built with TypeScript + planning">
</p>

<p align="center">
  <a href="https://faiyazenayet.github.io/studyforge/docs/dashboard.html"><img src="https://img.shields.io/badge/Open-Dashboard-4f6549?style=for-the-badge&labelColor=f4edda" alt="Open Dashboard"></a>
  <a href="#method"><img src="https://img.shields.io/badge/Explore-Method-363d30?style=for-the-badge&labelColor=f4edda" alt="Explore Method"></a>
  <a href="#run-locally"><img src="https://img.shields.io/badge/Run-Locally-626954?style=for-the-badge&labelColor=f4edda" alt="Run Locally"></a>
</p>

StudyForge allocates limited study time across exams. Its schedule makes assumptions about forgetting, topic importance and available time explicit, so a student can inspect the plan rather than accept an unexplained priority list.


<p align="center"><a href="https://faiyazenayet.github.io/studyforge/docs/dashboard.html"><img src="docs/demo.gif?v=showcase-20261017b" alt="StudyForge demo"></a></p>


The calendar puts competing deadlines on one clear timeline. Each session is placed for the value it adds across exams, within spacing rules and daily limits that keep the plan sustainable. Reading the allocation beside predicted exam recall shows at a glance how the plan matches the student’s priorities and available study time.

## Explore

- Inspect the actual calendar and the sessions assigned to each day.
- Compare predicted exam readiness and topic forgetting curves.
- Evaluate an extra-hour scenario using the same planning engine.

The fit visualization shows illustrative example points, giving a clear view of the curve shape. Topic trajectories and calendar allocations are regenerated from the same committed planning inputs, so the dashboard and the plan stay in step.

## Method

A transparent forgetting curve estimates recall at each exam. Greedy allocation and local search choose fixed-length sessions under daily limits, rest days, deadlines and spacing constraints. Logged recall can personalize stability estimates.

## Evidence at a glance

| Scope | Recorded result or contract |
| :--- | :--- |
| Example plan | Three exams and 15 topics over 21 days |
| Scheduled work | 72 sessions; 1,800 study minutes |
| Planning constraints | 120-minute daily cap; 25-minute sessions; three rest days |
| Readiness | Model estimates, not observed future exam scores |

## Updating this project

Generator: `tools/make_dashboard.py`. The local interactive output is `docs/dashboard.html`.

## Run locally


```sh
python -m pip install -e ".[dashboard,dev]"
python -m pip install -r portfolio_ui/requirements.txt
python -m pytest tests -q
python -m studyforge plan --exams exams.yaml
python -m studyforge export --format ics --out study-plan.ics --start-time 09:00
python tools/make_dashboard.py
cd planner
npm ci
npm run typecheck
npm test
```

The iCalendar export writes the live sessions as a standard `.ics` file for Google Calendar, Apple Calendar, Outlook, or Thunderbird. Each day's sessions start at `--start-time` and run back to back with `--break-minutes` between them (5 by default). Times are floating local times, since the plan carries a date and a time of day rather than a timezone. Event identifiers are deterministic, so re-exporting an unchanged plan updates the same calendar events instead of duplicating them. CSV and Markdown export remain available with `--format csv` and `--format md`.

Sample exported event (first session from `exams.yaml` via `python -m studyforge export --format ics --start-time 09:00`):

```ics
BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//StudyForge//Study Plan//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
X-WR-CALNAME:StudyForge study plan
BEGIN:VEVENT
UID:5a100d426cd9467c86866eed9d7afbf9@studyforge
DTSTAMP:20261230T192118Z
DTSTART:20261230T090000
DTEND:20261230T092500
SUMMARY:Study: Brain anatomy (Psychology Midterm)
DESCRIPTION:25 minute study session\, plan day 0. For: Psychology Midterm.
CATEGORIES:StudyForge
STATUS:CONFIRMED
TRANSP:OPAQUE
SEQUENCE:0
END:VEVENT
```

## Technical design

StudyForge models recall with an exponential forgetting curve and increases stability when a review occurs. Fixed-length sessions are allocated using greedy marginal gain followed by local improvement. Daily capacity, rest days, exam deadlines and a spacing guardrail constrain the plan. The planner invariants (topic identity, schema version and migration, calculation semantics, backup) are recorded in docs/planner-invariants.md. Logged sessions are typed learning activities (learn, retrieval, worked-example, practice-problem, explain, feedback) with the observed correctness, item novelty, assistance, and feedback recorded. A failed retrieval never counts as learning, and a session with no recorded outcome stays unknown; acquisition, retrieval, and transfer (novel-item) performance are kept distinct.

```mermaid
flowchart LR
  N0["Exam weights and deadlines"] --> N1["Planning constraints"]
  N2["Recall model"] --> N3["Marginal study value"]
  N1["Planning constraints"] --> N4["Greedy and local search"]
  N3["Marginal study value"] --> N4["Greedy and local search"]
  N4["Greedy and local search"] --> N5["Study calendar"]
  N6["Review logs"] --> N2["Recall model"]
```

## Evaluation protocol

The objective is weighted predicted recall at the exam, stated in recall terms rather than as a course grade. Logged recall personalizes stability as observations accumulate, starting from the default parameters. What-if analysis reruns the same planner with changed time capacity, so every scenario shows a real plan produced by the engine.

![Readiness under the example study plan](docs/results.png)

The example calendar is a real engine output for its supplied weights and constraints, so it shows exactly what the planner delivers on those inputs. For conceptual or proof-based exams, understanding-oriented tasks are represented separately from recall, giving each kind of readiness its own treatment.

## Code and data

`memory.py` defines forgetting and review updates. `planner.py` handles allocation. `state.py` manages exam configuration and history. `icalendar.py` renders the live plan as an RFC 5545 calendar file. `activities.py` defines the typed learning activities and the ablation that compares the activity-aware update against the old update on held-out logged outcomes. `tools/make_dashboard.py` presents actual planner output. `planner/` ships the standalone `@faiyazenayet/studyforge` schedule planner package, diagnostics engine, calendar exporter/importer, report renderer, and command-line interface (alongside root `studyforge` `1.3.0` in `pyproject.toml`).

Dashboard topic data uses one entry per normalized topic ID, with `exam_days` listing every binding deadline and `exam_day` as the latest binding deadline. The fitting demo chart uses illustrative example points, not logged reviews, and its data carries that provenance.


## Package guide

`@faiyazenayet/studyforge` is a zero-runtime-dependency schedule planner, diagnostics engine, calendar exporter/importer, and report renderer. It turns exam deadlines, topic weights, and daily study caps into feasible calendars, audits existing schedules for fatigue or deadline risk, and exports standard `.ics`, SVG, HTML, JSON, CSV, or table outputs from the command line or as an importable library.

### Install from GitHub Packages

Configure the `@faiyazenayet` scope to resolve through GitHub Packages in your `.npmrc`, then install the package:

```ini
@faiyazenayet:registry=https://npm.pkg.github.com
```

```sh
npm install @faiyazenayet/studyforge
```

### Core CLI commands

Run `studyforge-planner help` (or `node planner/dist/src/cli/main.js help` from a source checkout) to list every command and option:

```sh
# Inspect built-in scenarios
studyforge-planner preset list
studyforge-planner preset finals-crunch --format json

# Generate an optimized schedule from a preset or custom YAML file
studyforge-planner plan --preset studyforge-default --days 21 --budget 120
studyforge-planner plan --yaml exams.yaml --format json --out plan.json

# Audit, compare, and estimate effort
studyforge-planner diagnose --in plan.json
studyforge-planner diff plan-a.json plan-b.json
studyforge-planner estimate --preset stem-semester

# Export to calendar, HTML, or SVG
studyforge-planner export-ics --preset studyforge-default --day0 2026-10-01 --out plan.ics
studyforge-planner import-ics --in plan.ics --format json
studyforge-planner render-html --preset finals-crunch --theme light --out report.html
studyforge-planner render-svg --preset studyforge-default --out calendar.svg
```

| Option | Values | Purpose |
| :--- | :--- | :--- |
| `--preset <id>` | `studyforge-default`, `finals-crunch`, `stem-semester`, `language-sprint` | Choose a built-in exam scenario |
| `--yaml <path>` | Path to `exams.yaml` | Load a custom exam and topic configuration |
| `--in <path>` | JSON or `.ics` file path | Provide input for `diagnose` or `import-ics` |
| `--out <path>` | File path (defaults to stdout) | Write generated output directly to disk |
| `--format <fmt>` | `table`, `json`, `csv` | Select structured or terminal output format |
| `--theme <id>` | `light`, `dark`, `paper`, `high_contrast` | Pick a visual theme for rendered reports |
| `--day0 <YYYY-MM-DD>` | ISO calendar date | Anchor plan day 0 to a real calendar date |

## Limitations

- Initial curve parameters start as defaults and are personalized as personal recall data is logged.
- The scope of the planner is recall; conceptual understanding is represented through understanding-oriented work tracked separately.
- Topic identity is stable: topics are keyed by a slug ID shared across exams, and names that slug to the same ID are rejected (see docs/planner-invariants.md).

## License

[MIT](LICENSE). Third-party datasets, libraries and fonts retain their own terms.
