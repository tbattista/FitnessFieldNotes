// @ts-check
const { test, expect } = require('playwright/test');
const { BASE } = require('./fixtures');

// Two leg days a week apart plus a run, relative to today so week grouping is stable.
function buildSessions() {
  const day = n => {
    const d = new Date();
    d.setHours(9, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return d.toISOString();
  };
  const lift = (name, weight, extra = {}) => ({
    exercise_name: name, weight: String(weight), weight_unit: 'lbs',
    sets_completed: 3, target_sets: '3', target_reps: '8-10',
    set_details: [], previous_weight: null, weight_change: null,
    is_skipped: false, order_index: 0, ...extra,
  });
  return [
    {
      id: 's-new', workout_id: 'w1', workout_name: 'Leg Day', _sessionType: 'strength',
      started_at: day(0), completed_at: day(0), duration_minutes: 45,
      notes: 'Felt strong today.',
      exercises_performed: [
        lift('Barbell Squat', 265, {
          previous_weight: '255', weight_change: '10', order_index: 0,
          set_details: [
            { reps_completed: 8, weight: 265 }, { reps_completed: 7, weight: 265 }, { reps_completed: 6, weight: 265 },
          ],
        }),
        lift('Leg Press', 300, { previous_weight: '300', weight_change: '0', order_index: 1 }),
        lift('Leg Curl', 90, { is_skipped: true, skip_reason: 'Machine taken', order_index: 2 }),
      ],
    },
    {
      id: 'c-run', _sessionType: 'cardio', activity_type: 'running', activity_name: 'Morning Run',
      started_at: day(0), completed_at: day(0), duration_minutes: 28, distance: 3.1, distance_unit: 'mi',
    },
    {
      id: 's-old', workout_id: 'w1', workout_name: 'Leg Day', _sessionType: 'strength',
      started_at: day(7), completed_at: day(7), duration_minutes: 50,
      exercises_performed: [
        lift('Barbell Squat', 255, { order_index: 0 }),
        lift('Leg Press', 300, { order_index: 1 }),
      ],
    },
  ];
}

async function openHistory(page) {
  await page.goto(`${BASE}/workout-history.html?all=true`);
  await page.waitForFunction(() => window.ffn?.workoutHistory && typeof window.setHistoryView === 'function');
  await page.evaluate(sessions => {
    localStorage.removeItem('ffn_history_view');
    // Show the content area without waiting for sign-in
    document.querySelectorAll('#historyLoadingState, #historyEmptyState, #historyErrorState')
      .forEach(el => { el.style.display = 'none'; });
    document.getElementById('historyContent').style.display = 'block';
    const state = window.ffn.workoutHistory;
    state.isAllMode = true;
    state.sessions = sessions;
    window.setHistoryView('classic');
  }, buildSessions());
}

test.describe('History notebook view', () => {
  test('classic is the default and the toggle switches to the notebook', async ({ page }) => {
    await openHistory(page);
    const container = page.locator('#sessionHistoryContainer');

    await expect(container.locator('.session-entry')).toHaveCount(3);
    await expect(container.locator('.nb-entry')).toHaveCount(0);

    await page.locator('[data-history-view="notebook"]:visible').click();

    await expect(page.locator('html')).toHaveClass(/history-notebook/);
    await expect(container.locator('.nb-entry')).toHaveCount(3);
    await expect(container.locator('.session-entry')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('ffn_history_view'))).toBe('notebook');

    await page.locator('[data-history-view="classic"]:visible').click();
    await expect(container.locator('.session-entry')).toHaveCount(3);
  });

  test('lifts, marks and notes are written out without expanding', async ({ page }) => {
    await openHistory(page);
    await page.locator('[data-history-view="notebook"]:visible').click();

    const entry = page.locator('#session-entry-s-new');
    await expect(entry.locator('.nb-title')).toContainText('Leg Day');
    await expect(entry.locator('.nb-note')).toHaveText('Felt strong today.');

    const squat = entry.locator('.nb-lift').nth(0);
    await expect(squat.locator('.nb-nums')).toContainText('265');
    await expect(squat.locator('.nb-nums')).toContainText('8, 7, 6');
    await expect(squat.locator('.nb-mark')).toHaveText('PR +10');

    // On a phone the numbers sit on their own line under the exercise name
    if (page.viewportSize().width < 768) {
      const nameBox = await squat.locator('.nb-lift-name').boundingBox();
      const numsBox = await squat.locator('.nb-nums').boundingBox();
      expect(numsBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height - 1);
    }

    // Unchanged lift gets no mark; skipped lift is struck through with its reason
    await expect(entry.locator('.nb-lift').nth(1).locator('.nb-mark')).toHaveText('');
    await expect(entry.locator('.nb-lift.nb-skipped .nb-nums')).toHaveText('skipped');
    await expect(entry.locator('.nb-lift-aside')).toHaveText('Machine taken');

    // Cardio is a single line
    await expect(page.locator('#session-entry-c-run .nb-oneline')).toContainText('3.1');

    // Sessions are grouped by week with a summary
    const weeks = page.locator('#sessionHistoryContainer .nb-week');
    await expect(weeks).toHaveCount(2);
    await expect(weeks.first().locator('.nb-week-head p')).toContainText('1 lift, 1 cardio');
  });

  test('tapping a lift opens its recent entries', async ({ page }) => {
    await openHistory(page);
    await page.locator('[data-history-view="notebook"]:visible').click();

    const squat = page.locator('#session-entry-s-new .nb-lift-name').first();
    await squat.click();

    const ledger = page.locator('#session-entry-s-new .nb-ledger');
    await expect(ledger.locator('tr')).toHaveCount(2);
    await expect(ledger.locator('.nb-ledger-foot')).toContainText('Best 265 lbs');
    await expect(ledger.locator('.nb-ledger-foot')).toContainText('2 entries');

    await squat.click();
    await expect(ledger).toHaveCount(0);
  });

  test('the date is written out in the margin: weekday over month and day', async ({ page }) => {
    await openHistory(page);
    await page.evaluate(() => window.setHistoryView('notebook'));
    const entry = page.locator('#sessionHistoryContainer .nb-entry').first();
    const box = sel => entry.locator(sel).evaluate(el => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    const [day, date, title] = [await box('.nb-date small'), await box('.nb-date b'), await box('.nb-title > span')];
    const headLeft = await page.locator('#sessionHistoryContainer .nb-week-head h2').first()
      .evaluate(el => el.getBoundingClientRect().left);
    await expect(entry.locator('.nb-date small')).toHaveText(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/);
    await expect(entry.locator('.nb-date b')).toHaveText(/^[A-Z][a-z]{2} \d{1,2}$/);   // "Dec 8", never a lone number
    expect(date.top).toBeGreaterThanOrEqual(day.bottom - 1);        // month and day under the weekday
    expect(Math.abs(day.left - headLeft)).toBeLessThan(1);          // starts where "This week" starts
    expect(date.right).toBeLessThanOrEqual(title.left);             // clear of the workout name
    await expect(entry.locator('.nb-date small')).toHaveCSS('text-transform', 'uppercase');
    // Full ink, not the faded secondary colour, and it stays in view while the entry scrolls
    const colours = await entry.evaluate(el => [
      getComputedStyle(el.querySelector('.nb-date b')).color,
      getComputedStyle(el.querySelector('.nb-title > span')).color,
    ]);
    expect(colours[0]).toBe(colours[1]);
    await expect(entry.locator('.nb-date')).toHaveCSS('position', 'sticky');
  });
});
