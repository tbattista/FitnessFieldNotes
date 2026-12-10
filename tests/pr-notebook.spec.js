// @ts-check
const { test, expect } = require('playwright/test');
const { BASE } = require('./fixtures');

/**
 * Personal records in the notebook view: a written list (lift, date, number)
 * with a small ink sketch that performs the major lifts. Classic view keeps the chips.
 */

const day = n => {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toISOString();
};

const RECORDS = [
  { id: 'pr-squat', exercise_name: 'Back Squat', value: '315', value_unit: 'lbs', session_date: day(3) },
  { id: 'pr-bench', exercise_name: 'Bench Press', value: '225', value_unit: 'lbs', session_date: day(20) },
  { id: 'pr-dead', exercise_name: 'Deadlift', value: '405', value_unit: 'lbs', session_date: day(40) },
  { id: 'pr-ohp', exercise_name: 'Overhead Press', value: '145', value_unit: 'lbs', session_date: day(9) },
  { id: 'pr-row', exercise_name: 'Barbell Row', value: '185', value_unit: 'lbs', session_date: day(9) },
  { id: 'pr-pull', exercise_name: 'Pull Up', value: '12', value_unit: 'reps', session_date: day(9) },
  { id: 'pr-press', exercise_name: 'Leg Press Machine', value: '360', value_unit: 'lbs', session_date: day(2) },
  { id: 'pr-rowing', exercise_name: 'Rowing', value: '7:40', value_unit: 'min', session_date: day(5) },
];

async function openHistory(page, view, records = RECORDS) {
  await page.route('**/api/v3/**', route => route.fulfill({ status: 401, json: { detail: 'signed out' } }));
  await page.goto(`${BASE}/workout-history.html?all=true`);
  await page.waitForFunction(() => window.ffn?.workoutHistory && typeof window.setHistoryView === 'function'
    && window.liftSketch && typeof window.renderPRSection === 'function');
  await page.evaluate(([list, v]) => {
    localStorage.removeItem('ffn_pr_section_visible');
    document.querySelectorAll('#historyLoadingState, #historyEmptyState, #historyErrorState')
      .forEach(el => { el.style.display = 'none'; });
    document.getElementById('historyContent').style.display = 'block';
    const state = window.ffn.workoutHistory;
    state.isAllMode = true;
    state.sessions = [];
    state.personalRecords = new Map(list.map(r => [r.id, r]));
    state.prRecordIds = [];
    window.setHistoryView(v);
  }, [records, view]);
}

test.describe('Personal records, notebook view', () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'History has a separate desktop layout; this drives the shared one');
  });

  test('records are written as a list, big lifts first, with a sketch for the major lifts', async ({ page }) => {
    await openHistory(page, 'notebook');
    const section = page.locator('#prSectionContainer .nb-records');
    await expect(section.locator('h2')).toContainText('Personal records');
    await expect(section.locator('h2')).toContainText('8 records');
    await expect(section.locator('h2')).toHaveCSS('font-family', /Newsreader/);
    await expect(page.locator('#prSectionContainer .pr-chip')).toHaveCount(0);

    const rows = section.locator('.nb-record');
    await expect(rows).toHaveCount(8);
    await expect(rows.nth(0)).toContainText('Bench Press');          // default order: bench, deadlift, squat, press
    await expect(rows.nth(1)).toContainText('Deadlift');
    await expect(rows.nth(2)).toContainText('Back Squat');
    await expect(rows.nth(2).locator('.nb-record-value')).toHaveText('315 lbs');
    await expect(rows.nth(2).locator('.nb-record-value')).toHaveCSS('font-family', /IBM Plex Mono/);
    await expect(rows.nth(2).locator('.nb-record-date')).toHaveText(/^[A-Z][a-z]{2} \d{1,2}$/);

    // One sketch per major lift; other lifts and cardio are written without one.
    const sketch = id => section.locator(`[data-pr-id="${id}"] svg.lift-sketch`);
    for (const [id, kind] of [['pr-squat', 'squat'], ['pr-bench', 'bench'], ['pr-dead', 'deadlift'],
                              ['pr-ohp', 'press'], ['pr-row', 'row'], ['pr-pull', 'pullup']]) {
      await expect(sketch(id)).toHaveAttribute('data-lift', kind);
    }
    await expect(sketch('pr-press')).toHaveCount(0);
    await expect(sketch('pr-rowing')).toHaveCount(0);

    // The number is on the right of its row, and nothing spills off the screen.
    const row = await rows.nth(0).boundingBox();
    const value = await rows.nth(0).locator('.nb-record-value').boundingBox();
    expect(row.x + row.width - (value.x + value.width)).toBeLessThan(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test('a sketch performs the lift when asked, and holds still for reduced motion', async ({ page }) => {
    await openHistory(page, 'notebook');
    const figure = page.locator('[data-pr-id="pr-squat"] svg.lift-sketch');
    const hipY = () => figure.evaluate(svg => svg.querySelectorAll('.ls-body path')[1].getPointAtLength(0).y);
    await page.waitForFunction(() => {
      const svg = document.querySelector('[data-pr-id="pr-squat"] svg.lift-sketch');
      return Date.now() > Number(svg.dataset.busyUntil || 0) + 200;      // any first-view reps are over
    }, null, { timeout: 15000 });
    const standing = await hipY();
    expect(standing).toBeCloseTo(23, 0);

    await page.locator('[data-pr-id="pr-squat"]').hover();
    await page.waitForTimeout(1100);                                     // half-way through the first rep
    expect(await hipY()).toBeGreaterThan(standing + 8);                  // hips have dropped
    await page.waitForFunction(() => {
      const svg = document.querySelector('[data-pr-id="pr-squat"] svg.lift-sketch');
      return Date.now() > Number(svg.dataset.busyUntil) + 200;
    }, null, { timeout: 15000 });
    expect(await hipY()).toBeCloseTo(standing, 0);                       // two reps, then back to rest

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const before = await figure.getAttribute('data-plays');
    expect(await page.evaluate(() => window.liftSketch.play(document.querySelector('[data-pr-id="pr-squat"]')))).toBe(false);
    expect(await figure.getAttribute('data-plays')).toBe(before);
  });

  test('add, reorder, hide and edit still work from the list', async ({ page }) => {
    await openHistory(page, 'notebook');
    const section = page.locator('#prSectionContainer .nb-records');

    await section.getByRole('button', { name: 'Hide' }).click();
    await expect(section.locator('.nb-records-list')).toBeHidden();
    await expect(section.getByRole('button', { name: 'Show' })).toBeVisible();
    await section.getByRole('button', { name: 'Show' }).click();
    await expect(section.locator('.nb-records-list')).toBeVisible();

    await section.getByRole('button', { name: 'Reorder' }).click();
    await expect(page.locator('#prReorderList .pr-reorder-item')).toHaveCount(8);
    await page.locator('.offcanvas.show [data-bs-dismiss="offcanvas"]').first().click();

    await section.locator('[data-pr-id="pr-bench"]').click();
    await expect(page.locator('.modal.show')).toContainText('PR Value');
  });

  test('classic view keeps the chips; switching views redraws the section', async ({ page }) => {
    await openHistory(page, 'classic');
    await expect(page.locator('#prSectionContainer .pr-chip')).toHaveCount(8);
    await expect(page.locator('#prSectionContainer .nb-records')).toHaveCount(0);
    await page.evaluate(() => window.setHistoryView('notebook'));
    await expect(page.locator('#prSectionContainer .nb-record')).toHaveCount(8);
    await expect(page.locator('#prSectionContainer .pr-chip')).toHaveCount(0);
  });

  test('no records yet: one quiet line', async ({ page }) => {
    await openHistory(page, 'notebook', []);
    const empty = page.locator('#prSectionContainer .nb-records-empty');
    await expect(empty).toContainText('No personal records written down yet');
    await expect(empty.getByRole('button', { name: 'Add your first' })).toBeVisible();
  });
});
