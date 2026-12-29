# Burndown feedback — 2026-12-26

Scope: calendar-day iteration burndown and Jira-style epic sprint bars only.
No release, velocity or CFD behavior changes. No spec.md edits, App update,
publish retry, push or PR update.

Reference: [Atlassian epic burndown sprint bar](https://support.atlassian.com/jira-software-cloud/docs/view-and-understand-the-epic-burndown-report/).

## Numeric contract fixed before implementation

Fixture: `fixtures/burndown-feedback.json`. All dates use Asia/Tokyo.
Number mode starts with 10 outstanding points before I1.

| Iteration | Dates | Start remaining | Added | Net consumed | Previous base | Base | End remaining |
|---|---|---:|---:|---:|---:|---:|---:|
| I1 | 2026-12-07–13 | 10 | 3 | 4 | 0 | -3 | 9 |
| I2 | 2026-12-14–20 | 9 | 2 | 5 | -3 | -5 | 6 |
| I3 | 2026-12-21–27 | 6 | 0 | 2 | -5 | -5 | 4 |

Count mode uses the same five issues; its initial outstanding count is 3.

| Iteration | Added | Net consumed | Base | End remaining |
|---|---:|---:|---:|---:|
| I1 | 1 | 1 | -1 | 3 |
| I2 | 1 | 1 | -2 | 3 |
| I3 | 0 | 1 | -2 | 2 |

`base = previous base - added`.
`remaining = start remaining + added - net consumed`.
The remaining bar extends from `base` to `base + remaining`.
Green consumption is above the remaining bar, rather than below zero.
Dark blue is the remaining portion below the previous base.
The next iteration carries the cumulative base, including when no work is added.
Reopening reduces net consumption; a negative value restores outstanding work.

## Calendar contract

Keep every date from iteration start through its inclusive final date.
Ideal remaining is the current reconstructed total multiplied by the share of
business days not yet elapsed, measured at each day's end. Saturday and Sunday
consume no business days. An entirely weekend period retains its total ideal
value throughout, with no division by zero. Actual completion can still change
on a weekend. Weekday start/end values retain the former day-end convention.

## Evidence boundaries

Epic rows explicitly say `source: reconstructed`. Added work uses issue creation
within the iteration, today's epic assignment and today's selected Number.
This is not an observed epic-assignment or estimate-change event. Historic epic
moves and numeric edits remain unknown, even when snapshots exist. Snapshots
continue to supply only the existing observed features; this change does not
invent finer event timing between observations.

Missing Number on an active issue or missing completion history makes the
affected historical values unknown. A future-created issue does not invalidate
earlier periods. Missing addition weight also makes subsequent cumulative bases
unknown. Future iterations have no invented bar. Data and chart ranges come from
the same aggregate; the UI does not recalculate balances.

## Checks

- `python3 -m unittest tests.test_metrics tests.test_projects`: 38 pass.
- `npm run build`: TypeScript and production ESM build pass.
- Focused Playwright selection: 8 pass. Includes four new feedback tests,
  legacy demo/weekend table, empty iteration, missing history, and the existing
  unchanged production ESM import without a global `process`.
- The feedback tests render the real Python aggregate from the shared fixture
  through an isolated mocked API transport. Table cells match the fixed examples.
  SVG X coordinates, widths, segment adjacency and heights match the aggregate;
  30 iterations also align at 1440px and 390px. This reproduces and prevents the
  Recharts grouping displacement encountered with percentage/fixed overlap gaps.
- Calendar cases: count and Number, weekday/weekend start/end, entire weekend,
  and real weekend completion. Epic cases: added and consumed together, all added
  work consumed immediately, no additions, reopen, missing Number/history, future
  periods, and old observations never presented as assignment history.
- Screenshots captured with scripted Playwright and visually read:
  [calendar](../evidence/burndown-feedback-points.png),
  [epic](../evidence/epic-feedback-points.png).

Not checked: actual host update/mount, live GitHub historical assignments/Number
changes, CI for these unpushed changes, and unrelated panel feedback. The browser
artifact test uses an isolated SDK fixture and is not real-host integration.
