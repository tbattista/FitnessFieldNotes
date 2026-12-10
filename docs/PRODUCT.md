# Fitness Field Notes: what it is

A living document. Update it when the answer to "what is this site and who is it for" changes.
Use it to settle design arguments: if a feature does not fit what is written here, it probably does not belong.

Last updated: 2026-12-05

## In one sentence

A gym notebook that happens to be digital: you write down what you lifted, and you can read it back clearly.

## Who it is for

- People who lift regularly and would otherwise use a paper notebook, a notes app, or a spreadsheet.
- They already know what they are doing in the gym. They do not want coaching, a feed, or a score.
- The first user is the author. If it is not pleasant for one person to use every week, it is not ready for anyone else.

## Who it is not for

- People who want a dashboard: rings, streaks, charts, weekly volume graphs, body-part heat maps.
- People who want a social app, challenges, or leaderboards.
- People who want an AI coach to tell them what to do next.

## The question every page should answer

> What did I lift last week?

The answer should be readable at a glance, without tapping, on a phone, in the gym. Everything else is secondary.

## Principles

1. **The page is the log.** What was lifted (exercise, weight, reps) is the content. It is shown by default, never hidden behind an expand arrow.
2. **Words and numbers before charts.** A row of the last five squat sessions is more useful than a line graph of them. Charts are allowed only where a row of numbers cannot say the same thing.
3. **Serious data, one step back.** Every set, every date, every personal best is kept and reachable, usually by tapping the thing it belongs to. It does not sit on the surface competing for attention.
4. **Only mark what changed.** A lift that matched last time needs no badge. Mark the exceptions: went up, went down, a best, skipped. No "Complete" on every row.
5. **Notes are first-class.** What you wrote about the session is shown as text on the page, not as an icon that says a note exists.
6. **Quiet.** No gamification, no confetti, no streak anxiety, no feeds. One accent colour, used for the things worth noticing.
7. **Works like paper.** Fast to write in, works without an account, nothing to configure before the first entry.

## How it works (short version)

- Build a workout (a template), or just start logging.
- Run a session in workout mode, or log one after the fact, or import it (Garmin, pasted text, files).
- History is the notebook: sessions in date order, grouped by week.
- Signed-in users store data in Firestore. Anonymous users store it in the browser.

Technical detail lives in `CLAUDE.md` and `README.md`.

## Look and feel

- Reference points: a pocket field notebook, a ledger, a bullet journal, the margins of a well-set book. Apps in the same spirit: Bear, iA Writer, Day One.
- Dates in the margin, entries on the lines, small annotations at the edge.
- A serif for headings and notes, a monospace for numbers so columns line up, the existing sans for everything else.
- Warm paper background, dark ink, terracotta (`#C4764E`) as the only accent.
- The working rules (tokens, type, layout patterns, charts, sketches) are in `docs/STYLE.md`.

## Open questions

- How much of the notebook look should spread beyond History (home, workout mode, builder)?
- Where do the lab projects (Spin Ride, Tabata) sit relative to the notebook idea?
- Dark mode: what does "paper" mean at night?

## Decision log

| Date | Decision |
|------|----------|
| 2026-12-05 | Document started. Direction set: notebook, not dashboard. History page is the first page to be reworked against it (see `docs/proposals/history-notebook.md`). |
| 2026-12-09 | Cardio from a watch gets charts, where numbers cannot say the same thing: the route coloured by pace, pace and heart rate over time, splits, heart-rate zones. They sit one tap behind the run's entry; only a small route sketch shows on the page. Weekly running distance and pace sit above the log as one small strip. |
| 2026-12-10 | Personal records in the notebook view are a written list, not cards with exercise GIFs. The major lifts get a small ink sketch that performs two reps when pointed at. Style rules now live in `docs/STYLE.md`. |
| 2026-12-11 | Comparing with last time happens in place: a History entry flips back through its last five sessions of the same kind (arrows or swipe), and says the difference in words. No separate comparison screen. |
