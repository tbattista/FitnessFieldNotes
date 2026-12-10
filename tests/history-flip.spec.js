// @ts-check
const { test, expect } = require('playwright/test');
const { BASE } = require('./fixtures');

/**
 * Notebook History: flip an entry back through earlier sessions of the same
 * kind (the last few runs, the last few Leg Days) without leaving the page.
 */

const day = n => {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
};
const shortDate = n => new Date(day(n)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

const zones = { zones: { seconds: [60, 420, 440, 900, 200], bounds: [92, 110, 128, 146, 165], source: 'watch' } };
const run = (id, ago, distance, pace, hr, extra = {}) => ({
  id, _sessionType: 'cardio', activity_type: 'running', activity_name: 'Treadmill Run',
  started_at: day(ago), completed_at: day(ago), duration_minutes: 30,
  distance, distance_unit: 'mi', pace_per_unit: pace, avg_heart_rate: hr, ...extra,
});
const legDay = (id, ago, weight) => ({
  id, workout_id: 'w1', workout_name: 'Leg Day', _sessionType: 'strength',
  started_at: day(ago), completed_at: day(ago), duration_minutes: 45,
  exercises_performed: [{
    exercise_name: 'Barbell Squat', weight: String(weight), weight_unit: 'lbs',
    sets_completed: 3, target_sets: '3', target_reps: '5', set_details: [], is_skipped: false, order_index: 0,
  }],
});

const SESSIONS = [
  run('run-3', 1, 3.15, '12:18', 142, { charts: zones }),
  legDay('leg-2', 2, 265),
  run('run-2', 4, 3.0, '12:40', 146, { charts: zones }),
  { id: 'ride-1', _sessionType: 'cardio', activity_type: 'cycling', activity_name: 'Ride',
    started_at: day(5), completed_at: day(5), duration_minutes: 40, distance: 10, distance_unit: 'mi' },
  legDay('leg-1', 8, 255),
  run('run-1', 9, 2.5, '13:05', 150),
];

async function openNotebook(page) {
  await page.goto(`${BASE}/workout-history.html?all=true`);
  await page.waitForFunction(() => window.ffn?.workoutHistory && typeof window.setHistoryView === 'function');
  await page.evaluate(sessions => {
    document.querySelectorAll('#historyLoadingState, #historyEmptyState, #historyErrorState')
      .forEach(el => { el.style.display = 'none'; });
    document.getElementById('historyContent').style.display = 'block';
    const state = window.ffn.workoutHistory;
    state.isAllMode = true;
    state.sessions = sessions;
    window.setHistoryView('notebook');
  }, SESSIONS);
}

const swipe = (page, selector, dx) => page.evaluate(([sel, delta]) => {
  const el = document.querySelector(sel);
  const r = el.getBoundingClientRect();
  const at = x => new Touch({ identifier: 1, target: el, clientX: x, clientY: r.top + 10 });
  const start = r.left + r.width / 2;
  el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [at(start)], changedTouches: [at(start)] }));
  el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [at(start + delta)] }));
}, [selector, dx]);

test.describe('History notebook: flip through earlier sessions', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'History has its own desktop layout');
    await openNotebook(page);
  });

  test('arrows step back through the last runs and forward again', async ({ page }) => {
    const entry = page.locator('#session-entry-run-3');
    await expect(entry.locator('.nb-flip-count')).toHaveText('1 of 3');
    await expect(entry.locator('.nb-compare')).toHaveCount(0);
    await expect(entry.locator('[data-flip-dir="newer"]')).toHaveCount(0);

    await entry.locator('[data-flip-dir="older"]').click();
    await expect(entry.locator('.nb-flip-count')).toHaveText('2 of 3');
    await expect(entry.locator('.nb-oneline')).toContainText('12:40');
    await expect(entry.locator('.nb-date b')).toHaveText(shortDate(4));
    await expect(entry).toHaveClass(/nb-looking-back/);
    // How the run on screen differs from the one the entry belongs to
    await expect(entry.locator('.nb-compare')).toHaveText(
      `vs ${shortDate(1)}: 0.15 mi shorter · 0:22 /mi slower · 4 bpm higher`);

    await entry.locator('[data-flip-dir="older"]').click();
    await expect(entry.locator('.nb-flip-count')).toHaveText('3 of 3');
    await expect(entry.locator('.nb-oneline')).toContainText('13:05');
    await expect(entry.locator('[data-flip-dir="older"]')).toHaveCount(0);

    await entry.locator('[data-flip-dir="newer"]').click();
    await entry.locator('[data-flip-dir="newer"]').click();
    await expect(entry.locator('.nb-flip-count')).toHaveText('1 of 3');
    await expect(entry.locator('.nb-oneline')).toContainText('12:18');
    await expect(entry.locator('.nb-date b')).toHaveText(shortDate(1));
    await expect(entry).not.toHaveClass(/nb-looking-back/);
    await expect(entry.locator('.nb-compare')).toHaveCount(0);
    // The page itself is untouched: every entry is still its own
    await expect(page.locator('#session-entry-run-2 .nb-oneline')).toContainText('12:40');
  });

  test('a swipe or the arrow keys do the same', async ({ page }) => {
    const entry = page.locator('#session-entry-run-3');
    await swipe(page, '#session-entry-run-3 .nb-oneline', 120);    // right: the one before
    await expect(entry.locator('.nb-flip-count')).toHaveText('2 of 3');
    await swipe(page, '#session-entry-run-3 .nb-oneline', -120);   // left: back again
    await expect(entry.locator('.nb-flip-count')).toHaveText('1 of 3');
    await swipe(page, '#session-entry-run-3 .nb-oneline', 20);     // a nudge is not a swipe
    await expect(entry.locator('.nb-flip-count')).toHaveText('1 of 3');

    await entry.locator('[data-flip-dir="older"]').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(entry.locator('.nb-flip-count')).toHaveText('2 of 3');
    await page.keyboard.press('ArrowRight');
    await expect(entry.locator('.nb-flip-count')).toHaveText('1 of 3');
  });

  test('open charts stay open across a flip', async ({ page }) => {
    const entry = page.locator('#session-entry-run-3');
    await entry.locator('.nb-cardio-more').click();
    await expect(entry.locator('.cc-panel')).toBeVisible();
    await expect(entry.locator('.cc-panel')).toContainText('7:00');   // zone 2 of this run
    await entry.locator('[data-flip-dir="older"]').click();
    await expect(entry.locator('.nb-flip-count')).toHaveText('2 of 3');
    await expect(entry.locator('.cc-panel')).toBeVisible();
    await expect(entry.locator('.nb-cardio-more')).toHaveAttribute('aria-expanded', 'true');
  });

  test('lifts flip by workout; a one-off has nothing to flip to', async ({ page }) => {
    const leg = page.locator('#session-entry-leg-2');
    await expect(leg.locator('.nb-flip-count')).toHaveText('1 of 2');
    await leg.locator('[data-flip-dir="older"]').click();
    await expect(leg.locator('.nb-nums')).toContainText('255');
    await expect(leg.locator('.nb-date b')).toHaveText(shortDate(8));
    // Earlier entries only look further back
    await expect(page.locator('#session-entry-run-2 .nb-flip-count')).toHaveText('1 of 2');
    await expect(page.locator('#session-entry-ride-1 .nb-flip')).toHaveCount(0);
    await expect(page.locator('#session-entry-leg-1 .nb-flip')).toHaveCount(0);
  });
});
