# Fitness Field Notes: notebook style

How the notebook look is built, so new pages and components match the ones that exist.
`docs/PRODUCT.md` says what the site is and why; this says what it looks like and how to make more of it.

A living document. When a pattern changes in the CSS, change it here in the same commit.

Last updated: 2026-12-10

## Where it applies

The notebook style is live on History (the Notebook view) and on the cardio charts, which also appear on the Garmin page.
The rest of the app still uses the earlier card style. Move a page over only when it is reworked on purpose; do not mix the two inside one component.

| Piece | Files |
|---|---|
| Notebook page, entries, lift lines, ledger, records | `frontend/assets/css/components/workout-history-notebook.css`, `frontend/assets/js/dashboard/workout-history-notebook.js` |
| Personal records list | `frontend/assets/js/dashboard/workout-history-pr-section.js` (notebook branch) |
| Cardio charts | `frontend/assets/css/components/cardio-charts.css`, `frontend/assets/js/components/cardio-charts.js` |
| Lift sketches | `frontend/assets/js/components/lift-sketch.js` (styles in the notebook CSS) |
| App-wide colours | `frontend/assets/css/design-system.css` (`--gs-*`) |

## The idea in one line

A page from a gym notebook: dates in the margin, what was done written on the lines, small notes at the edge, ink on paper, one colour for the things worth noticing.

## Tokens

The notebook tokens are CSS variables set on `.nb-page` and `.nb-records`. They read from the app theme, so dark mode follows without extra rules. Use the token, never a hex value.

| Token | Meaning | Comes from |
|---|---|---|
| `--nb-ink` | Text, lines of a drawing, the rule under a heading | `--bs-heading-color` |
| `--nb-soft` | Secondary text: dates, units, captions | `--bs-secondary-color` |
| `--nb-faint` | Least important text, dotted leaders | `--nb-soft` at 60% |
| `--nb-rule` | Hairlines between entries, the page border | `--bs-border-color` |
| `--nb-accent` | The one accent: marks, bests, the weight on a sketch | `--bs-primary` (Soft Clay, `#C97C5D`) |
| `--nb-serif` | Headings and notes | Newsreader |
| `--nb-mono` | Every number | IBM Plex Mono |

The paper is the card background (`--bs-card-bg`). Body text keeps the app's sans (Public Sans).

Charts add a five-step ramp of the accent hue, `--cc-0` (lightest) to `--cc-4` (darkest), for "slow to fast" and "easy to hard". Dark mode reverses it so the strong end is still the one that stands out. There is no second hue.

## Type

| Use | Font | Size | Notes |
|---|---|---|---|
| Section heading ("This week", "Personal records") | serif, 500 | 1.25rem | A lighter-coloured span after it carries the range or count |
| Entry title (workout name) | serif, 600 | 1.125rem | Duration follows in sans, 0.8rem, faint |
| Day number in the margin | serif, 500 | 1.5rem (1.25rem on phones) | Weekday beside it: sans, 0.65rem, uppercase, letter-spaced |
| Lift and record names | sans | body size | One line, ellipsis when too long |
| Numbers | mono, tabular | 0.85rem (0.8rem on phones) | Units in `--nb-faint`, not italic |
| Margin marks | sans | 0.72rem | In the accent colour |
| Notes | serif italic | 1rem | In `--nb-soft` |
| Chart labels | sans uppercase 0.68rem for the label, mono 0.72rem for values | | |

Numbers are always mono so columns line up. Headings and notes are the only serif text.

## Layout patterns

**Page.** One paper card (`.nb-page`): 1px rule border, 0.5rem radius, padding 1.5rem 1.75rem (1rem 0.9rem on phones).

**Section heading.** Serif title on the left, a one-line summary on the right, a 1px ink rule underneath. Weeks and the records list both use it.

**Entry.** A two-column grid: the date margin (4rem, 3.3rem on phones) and the body. The date is written out, "TUE" over "Dec 8", in full ink (never a lone number, never faded), starts at the same left edge as the section heading, and follows a long entry down the margin as the page scrolls. A second entry on the same day leaves the margin empty. Entries are separated by a hairline, never by cards.

**Flipping back.** An entry with earlier sessions of the same kind (same activity for cardio, same workout for lifts) carries a small mono line under its title: `‹ Dec 3   1 of 4`. The arrows, a sideways swipe, or the arrow keys show the one before in the entry's place, up to five back; open charts stay open. While looking back, the margin date turns the accent colour and a cardio entry adds one line of words, "vs Dec 7: 0:22 /mi slower". Nothing else on the page moves.

**Line with a leader.** `name ..... numbers  mark`. The dotted leader fills the gap. On phones the lift lines drop the leader and stack name over numbers; the records list keeps it.

**One step back.** Detail opens under the thing it belongs to: tap a lift for its ledger, tap the link under a run for its charts. The opener is plain text with a dotted underline that turns accent when open. No chevrons, no accordions with headers.

**Quiet actions.** Section actions (Add, Reorder, Hide) are small dotted-underline text links in `--nb-soft`. Per-entry actions live in the `···` menu. Filled buttons are for the page's main action only.

## Marks

Mark only what changed. A lift that matched last time gets nothing.

| Mark | Means |
|---|---|
| `+5`, `−5` | Weight moved since the time before |
| `PR` | Beat the previous best |
| `new` | First time this lift appears |
| `go up`, `go down` | Reminder for next session |
| struck through | Skipped |
| `fastest`, `rest` | On a splits table |

Marks are accent-coloured text at the edge of the line. No badges, pills, icons or trophies.

## Charts

Charts are allowed where a row of numbers cannot say the same thing (a route, a shape over time). Rules, all of which the cardio charts follow:

- Hand-drawn SVG, no chart library. Ink lines 2px with round ends; the heart-rate line is the one accent line.
- One measure per panel. Stack small panels that share the time axis instead of putting two scales on one chart.
- One hue. Magnitude is the `--cc-0..4` ramp; never a rainbow, never red and green.
- Every chart carries its numbers in words beside it: a label, an average, the extremes. Colour is never the only way to read a value.
- Bars start at zero. The one worth noticing (fastest lap, this week) takes the accent; the rest are soft ink.
- No gridlines. A single hairline baseline and two or three axis labels.
- Pointing at a chart reads that moment out as a line of mono text. No floating tooltips.
- Each chart has an `aria-label` that says what it shows and the main numbers.
- Charts sit one tap behind their entry. The only chart on the page by default is the small weekly running strip.

## Sketches and motion

The lift sketches are side-view ink figures for the major lifts: squat, bench press, deadlift, overhead press, row, pull-up. They replace exercise photos and GIFs in notebook pages.

- Drawn in a 48 x 56 box: 2px ink lines with round ends, an open circle for the head, a hairline floor. The weight is an accent ring with a dot in the middle. Fixed equipment (bench, pull-up bar) is thinner and in `--nb-soft`.
- Each lift is two poses, the start and the end of the rep. Limb lengths match between the two so nothing stretches.
- Motion is the rep itself: 2.2 seconds, eased at both ends, two reps, then the figure rests at the start pose.
- A figure moves when its row is pointed at or focused, and once when it first scrolls into view. Nothing loops.
- With "reduce motion" set, figures do not move at all.
- A lift without a sketch gets no picture. Do not fall back to an icon or a photo.

To add a lift: add its two poses and a name pattern in `lift-sketch.js`, then check it at rest and mid-rep in light and dark.

Motion elsewhere in the notebook follows the same rule: it shows something happening (a rep, a panel opening) or it is not there. No confetti, no pulsing, no count-up numbers.

## Words

- Sentence case everywhere. No exclamation marks.
- Say what happened in plain words: "No personal records written down yet", "The watch recorded no route, laps or heart rate for this one".
- Units are lower case and follow the number: `225 lbs`, `3.15 mi`, `142 bpm`, `9:32 /mi`.
- Dates are short: `Nov 3`, with the year only when it is not this year. No "3 weeks ago".

## Dark mode

Every colour comes from a token, so dark mode mostly follows on its own. Check three things on any new piece: filled shapes that should read as paper use `--bs-card-bg`, the chart ramp is reversed, and accent text still has enough contrast on the dark card.

## Checklist for a new notebook piece

1. Does it answer "what did I do" in words and numbers before anything else?
2. Tokens only, numbers in mono, serif only for headings and notes.
3. Hairlines, not cards inside cards.
4. Only exceptions are marked.
5. Detail is one tap behind the thing it belongs to.
6. Works at 375px wide with no sideways scroll, and in dark mode.
7. Any motion is a rep or an opening, and stops for reduced motion.
8. A Playwright test covers it (`tests/history-notebook-view.spec.js`, `tests/cardio-charts.spec.js` and `tests/pr-notebook.spec.js` are the models).
