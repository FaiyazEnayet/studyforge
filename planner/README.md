# StudyForge Interactive Schedule Planner (`planner/`)

A standalone, zero-runtime-dependency TypeScript companion package for [StudyForge](../README.md). It mirrors the Python `schedule_diagnostics` and `icalendar` contracts byte for byte while adding forgetting-curve scheduling, constraint solving, Pomodoro session packing, circadian energy matching, pure SVG/HTML rendering, interactive browser UI modules, and a Node.js CLI.

## Features

- **Core parity**: Exact TypeScript ports of `studyforge.schedule_diagnostics.diagnose_schedule` (overlaps, consecutive fatigue runs, missed/tight deadlines, population daily load CV) and `studyforge.icalendar.build_icalendar` (deterministic SHA-256 UIDs, UTF-8-safe 75-octet folding, RFC 5545 text escaping, floating local times, CRLF line endings).
- **Zero runtime dependencies**: Built purely with standard TypeScript and ES2022. SHA-256, YAML subset parsing, RFC 5545 `.ics` parsing/export, `RRULE` expansion, SVG/HTML rendering, and CLI argument parsing all ship with zero runtime packages.
- **Scheduling and optimization**: Marginal-recall greedy allocator, local search optimizer, bounded backtracking constraint solver, adaptive replanner, and continuous relaxation upper-bound estimator.
- **Forgetting and focus modeling**: Exponential, power-law, Ebbinghaus, and double-exponential retention curves, stability calibration, Pomodoro/ultradian block packing, effort estimation, and circadian focus-profile matching.
- **Rendering and interactive UI**: Pure string SVG renderers (calendar grid, daily load balance, retention curves, exam timeline Gantt), self-contained HTML report export, immutable undo/redo state store, keyboard-accessible timeline snapping, and browser bootstrapper.
- **CLI runner**: `diagnose`, `plan`, `export-ics`, `import-ics`, `render-html`, `render-svg`, `preset`, `diff`, and `estimate` subcommands with JSON, CSV, and terminal table output.

## Quick Start

```bash
cd planner
npm install
npm run typecheck
npm test
```

Run the CLI against a built-in preset:

```bash
node dist/src/cli/main.js preset list
node dist/src/cli/main.js plan --preset studyforge-default --days 21 --budget 120
node dist/src/cli/main.js export-ics --preset studyforge-default --day0 2026-10-01 --out plan.ics
node dist/src/cli/main.js render-html --preset finals-crunch --out report.html
```

## Optional CI Workflow Snippet

Add this job to `.github/workflows/ci.yml` to typecheck and test `planner/` on every push and pull request:

```yaml
  planner:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: planner
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: "npm"
          cache-dependency-path: planner/package-lock.json
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
```

## Package Layout

- `src/core/`: Domain types, strict validation, Gregorian clock/date math, pure TS SHA-256, statistics, seeded PRNG.
- `src/diagnostics/`: Exact Python parity diagnostics, fatigue scoring, load balance metrics, deadline slack, schedule diff, structured explanations.
- `src/icalendar/`: RFC 5545 escaping, UTF-8-safe folding, exact export parity, full parser/importer, `RRULE` expansion, compliance validator.
- `src/forgetting/`: Retention curves, stability updates, grid/Nelder-Mead calibration, exam recall projections, spacing interval generators.
- `src/scheduler/`: Greedy allocator, local search optimizer, constraint registry, backtracking solver, adaptive replanner, Lagrangian bound estimator.
- `src/focus/`: Pomodoro/extended/ultradian packing, effort estimator, circadian energy profiles, burnout ramp/taper pacing.
- `src/presets/`: Exact `exams.yaml` default port, finals crunch, STEM semester, language sprint, and YAML subset parser/serializer.
- `src/render/`: XML-safe SVG primitives, calendar grid, load balance chart, retention chart, Gantt timeline, HTML report, accessible themes.
- `src/ui/`: Immutable undo/redo store, pure reducers, snapping drag-drop helpers, filters/sorters, pure HTML component builders, browser bootstrapper.
- `src/cli/`: Zero-dependency flag parser, subcommand handlers, table/JSON/CSV formatters, CLI entrypoint.
- `tests/`: Comprehensive `node:test` parity, edge-case, round-trip, property/fuzz, UI, render, and CLI integration tests.
