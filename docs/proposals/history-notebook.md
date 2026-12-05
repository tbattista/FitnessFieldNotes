# History page as a notebook page

Status: proposal, not approved. Mockup: `docs/proposals/history-notebook-mockup/history-notebook.html` (screenshots alongside).
Product direction: `docs/PRODUCT.md`.

## Analysis

Reviewed the live page at desktop and phone width with the demo account.

- A collapsed session row reads "Leg Day, Dec 4, Complete, 44 min, 5/5 exercises". None of that says what was lifted. Seeing last week takes four taps and four tables.
- Almost every badge is the same on every row: "Complete", "5/5 exercises", change "→ 0", status "Default". When everything is marked, nothing is.
- Notes show as an icon in the row. The text is only visible after expanding.
- Above the first session there are: page title, subtitle, a second "History" tab, a stats bar (total sessions, average minutes), filter and sort buttons. On phone, the calendar button and a row of record cards with exercise images come before the log too.
- On phone the expanded table wraps badly ("SETS × REPS" breaks over three lines) and the Log Session button covers the rows.
- The table shows the target ("4 × 6-8") when no per-set data exists, so it can read as planned rather than done.

## Proposed solution

Make the session list the notebook page: every session is written out, grouped by week.

1. Each session is an entry: date in the left margin, name and duration as the heading, one line per lift (`name ..... weight × reps`), the note in italics underneath.
2. Margin marks only for exceptions: `+5`, `−5`, `PR`, `go up` (next-session reminder), skipped lifts struck through.
3. Week headings carry a one-line summary ("3 lifts, 1 row · 3h 01m"). This replaces the stats bar.
4. Tapping a lift opens a small ledger of its last five sessions, as numbers, with a link to the full exercise history. This is where the serious data lives.
5. Cardio is one line (distance, pace, heart rate).
6. Desktop margin column: find box, a small month with dots, bests as a plain text list. On phone: a one-line strip of days; bests move to the "By exercise" tab.
7. Edit, save as template and delete stay in the `···` menu per entry.

Removed: "Complete" badge, "n/n exercises", Status column, zero-change arrows, stats bar, subtitle, record cards with images on the History tab.

## Implementation plan

1. Add notebook tokens (paper, ink, rule, serif, mono) scoped to the history page; check dark mode.
2. Rewrite `createSessionEntry` and `renderSessionDetails` in `workout-history-sessions.js` to render the entry open by default; reuse `perSetLine` and `buildPreviousExerciseMap` for reps and change marks.
3. Add week summary to `renderSessionGroup`; switch grouping to calendar weeks all the way back (currently week, last week, then months).
4. Lift ledger: reuse `workout-history-exercise-aggregator.js` to pull the last five entries for a lift.
5. Replace the PR card section with a text list on desktop; remove from the phone History tab.
6. Simplify header and tabs in `workout-history.html`; remove the stats bar from `desktop-history-adapter.js`.
7. Update `tests/workout-history-full.spec.js`, `demo-history.spec.js`, `edit-workout-history.spec.js`, `pr-reorder.spec.js`.

Steps 1 to 3 are the core and can ship alone.

## Risks and considerations

- Page length: 20 open entries is long. Mitigate with 2 to 3 weeks per page and "older" paging, or collapse entries older than a month to one line.
- Long exercise names ("Sled 45° Leg Press (Back Pov)") truncate on phone. May need a short display name or wrapping to two lines.
- Sessions without per-set data need an honest fallback (`255 × 4 sets`), not the target range.
- The paper look on one page only will clash with the rest of the app until it spreads. Could ship the layout first in the current colours.
- Delete mode (multi-select) and Garmin badges need a place in the new entry layout.
