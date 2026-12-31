# `@faiyazenayet/studyforge`

A standalone, zero-runtime-dependency schedule planner, diagnostics engine, iCalendar exporter/importer, SVG/HTML renderer, and command-line tool. Give it exam deadlines, topic weights, and a daily study budget, and it builds a feasible calendar, flags fatigue or deadline risk, and exports `.ics`, SVG, HTML, JSON, CSV, or terminal tables.

## Quick start

### 1. Configure GitHub Packages

Add the `@faiyazenayet` scope mapping to your project or user `.npmrc`:

```ini
@faiyazenayet:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

Set `GITHUB_TOKEN` to a personal access token with the `read:packages` scope so package installs authenticate cleanly.

### 2. Install

```sh
npm install @faiyazenayet/studyforge
```

### 3. Run your first plan

```sh
studyforge-planner plan --preset studyforge-default --days 21 --budget 120
```

Expected output: a formatted daily schedule table showing each study block, assigned day, topic, and duration across the 21-day horizon within the 120-minute daily budget.

## What it does

- **Schedule optimization**: Combines marginal-recall greedy allocation, local search improvement, a bounded backtracking constraint solver, adaptive replanning, and relaxation bound estimation.
- **Retention and pacing**: Supports exponential, power-law, Ebbinghaus, and double-exponential forgetting curves, stability calibration, Pomodoro and ultradian block packing, effort estimation, and circadian focus-profile matching.
- **Schedule diagnostics**: Audits any schedule JSON file for overlapping sessions, consecutive fatigue runs, missed or tight deadlines, daily load variation, and schedule diffs with structured explanations.
- **Calendar interoperability**: Exports RFC 5545 `.ics` files with deterministic SHA-256 UIDs, UTF-8-safe 75-octet folding, text escaping, and floating local times, and parses/validates existing `.ics` files including `RRULE` expansion.
- **Reports and visuals**: Generates pure SVG charts (calendar grid, daily load balance, retention curves, exam Gantt timeline) and self-contained HTML reports with four visual themes.
- **Zero runtime dependencies**: Ships as a self-contained package covering hashing, YAML subset parsing, calendar handling, rendering, and CLI argument parsing.

## CLI workflows

Run `studyforge-planner help` (or `node dist/src/cli/main.js help` from inside `planner/`) to display all commands and options.

### Explore built-in scenarios

```sh
studyforge-planner preset list
studyforge-planner preset finals-crunch --format json
```

Expected output: a table (or JSON array) listing the four built-in presets (`studyforge-default`, `finals-crunch`, `stem-semester`, `language-sprint`) with exam count, horizon days, and daily study budget.

### Plan from a preset or custom `exams.yaml`

```sh
studyforge-planner plan --preset studyforge-default --days 21 --budget 120
studyforge-planner plan --yaml exams.yaml --format json --out plan.json
```

Expected output: a scheduled study plan written to stdout or saved directly to `plan.json` for downstream diagnostics, diffing, or export.

### Audit, compare, and estimate effort

```sh
studyforge-planner diagnose --in plan.json
studyforge-planner diff plan-a.json plan-b.json
studyforge-planner estimate --preset stem-semester
```

Expected output:
- `diagnose` prints overlap, fatigue-run, deadline-slack, and daily load balance findings.
- `diff` summarizes added, removed, and moved sessions between two schedules.
- `estimate` outputs JSON with total required study effort and capacity utilization.

### Export calendars and visual reports

```sh
studyforge-planner export-ics --preset studyforge-default --day0 2026-10-01 --out plan.ics
studyforge-planner import-ics --in plan.ics --format json
studyforge-planner render-html --preset finals-crunch --theme light --out report.html
studyforge-planner render-svg --preset studyforge-default --out calendar.svg
```

Expected output: a standards-compliant `.ics` file ready for Google Calendar, Apple Calendar, Outlook, or Thunderbird, parsed calendar JSON, or a standalone HTML/SVG report file.

## Command reference

| Command | Purpose |
| :--- | :--- |
| `preset [list\|<id>]` | List built-in scenarios or inspect one preset |
| `plan` | Generate an optimized schedule from a preset or YAML file |
| `diagnose` | Audit a schedule JSON file for overlaps, fatigue, and deadlines |
| `export-ics` | Export a plan as an RFC 5545 `.ics` calendar file |
| `import-ics` | Parse and validate an `.ics` file to JSON |
| `render-html` | Render a standalone HTML schedule report |
| `render-svg` | Render a calendar, balance, retention, or gantt SVG |
| `diff <base.json> <candidate.json>` | Compare two schedule JSON files |
| `estimate` | Estimate total study effort and capacity utilization |
| `help` | Show CLI usage text |

## Common flags

| Flag | Values | Purpose |
| :--- | :--- | :--- |
| `--preset <id>` | `studyforge-default`, `finals-crunch`, `stem-semester`, `language-sprint` | Choose a built-in exam scenario |
| `--yaml <path>` | Path to `exams.yaml` | Load a custom exam and topic configuration |
| `--in <path>` | JSON or `.ics` file path | Provide input for `diagnose` or `import-ics` |
| `--out <path>` | File path (defaults to stdout) | Write generated output directly to disk |
| `--format <fmt>` | `table`, `json`, `csv` | Select structured or terminal output format |
| `--theme <id>` | `light`, `dark`, `paper`, `high_contrast` | Pick a visual theme for rendered reports |
| `--day0 <YYYY-MM-DD>` | ISO calendar date | Anchor plan day 0 to a real calendar date |

## Develop from source

```sh
cd planner
npm ci
npm run typecheck
npm test
```

## Package layout

- `src/core/`: Domain types, validation, calendar math, SHA-256, statistics, and seeded PRNG.
- `src/diagnostics/`: Schedule diagnostics, fatigue scoring, load balance metrics, deadline slack, diffs, and explanations.
- `src/icalendar/`: RFC 5545 escaping, folding, export, parser/importer, `RRULE` expansion, and validation.
- `src/forgetting/`: Retention curves, stability updates, calibration, recall projections, and spacing intervals.
- `src/scheduler/`: Greedy allocator, local search optimizer, constraint registry, backtracking solver, adaptive replanner, and Lagrangian bound estimator.
- `src/focus/`: Pomodoro, extended, and ultradian packing, effort estimation, circadian profiles, and pacing.
- `src/presets/`: Built-in scenarios and YAML subset parser/serializer.
- `src/render/`: SVG primitives, calendar grid, load balance chart, retention chart, Gantt timeline, HTML report, and themes.
- `src/ui/`: Immutable undo/redo store, reducers, timeline snapping helpers, filters/sorters, component builders, and bootstrapper.
- `src/cli/`: Argument parser, subcommand handlers, formatters, and CLI entrypoint.
- `tests/`: Unit, edge-case, round-trip, property, render, UI, and CLI integration tests.
