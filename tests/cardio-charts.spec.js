// @ts-check
const { test, expect } = require('playwright/test');
const { BASE } = require('./fixtures');

/**
 * Cardio charts from a Garmin watch file: route coloured by pace, pace and
 * heart-rate lines, splits, heart-rate zones, and weekly running distance.
 * Shown on History (notebook and classic) and in the Garmin cardio review.
 * The API is mocked; the chart data itself is covered by tests/test_garmin_import.py.
 */

/** A 5 km loop, one sample every 9 s: faster on the way back, heart rate climbing. */
function runCharts() {
    const n = 200;
    const s = { t: [], d: [], speed: [], hr: [], alt: [], cad: [], lat: [], lon: [] };
    let d = 0;
    for (let i = 0; i < n; i++) {
        const a = (i / (n - 1)) * Math.PI * 2;
        const speed = 2.6 + 0.8 * (i / n) + 0.25 * Math.sin(i / 6);
        d += speed * 9;
        s.t.push(i * 9);
        s.d.push(Math.round(d));
        s.speed.push(Math.round(speed * 100) / 100);
        s.hr.push(Math.round(118 + 45 * (i / n) + 4 * Math.sin(i / 9)));
        s.alt.push(Math.round(40 + 14 * Math.sin(a)));
        s.cad.push(166 + (i % 5));
        s.lat.push(Math.round((40.0 + 0.006 * Math.sin(a)) * 1e5) / 1e5);
        s.lon.push(Math.round((-75.0 + 0.009 * (1 - Math.cos(a))) * 1e5) / 1e5);
    }
    const thumb = [];
    for (let i = 0; i < n; i += 5) {
        const a = (i / (n - 1)) * Math.PI * 2;
        thumb.push(Math.round(50 - 50 * Math.cos(a)), Math.round(50 - 33 * Math.sin(a)));
    }
    return {
        laps_source: 'distance',
        laps: [
            { n: 1, distance_m: 1609.3, time_s: 590, speed: 2.728, avg_hr: 126, max_hr: 134, cadence: 166, rest: false },
            { n: 2, distance_m: 1609.3, time_s: 548, speed: 2.937, avg_hr: 141, max_hr: 149, cadence: 168, rest: false },
            { n: 3, distance_m: 1609.3, time_s: 506, speed: 3.18, avg_hr: 155, max_hr: 163, cadence: 170, rest: false },
            { n: 4, distance_m: 402.3, time_s: 147, speed: 2.737, avg_hr: 160, max_hr: 165, cadence: 167, rest: false },
        ],
        zones: { seconds: [0, 420, 690, 560, 121], bounds: [93, 111, 130, 148, 167], source: 'watch' },
        samples: s,
        thumb,
    };
}

function light(charts) {
    const { samples, ...rest } = charts;
    return { ...rest, has_samples: true };
}

const day = n => {
    const d = new Date();
    d.setHours(9, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return d.toISOString();
};

function run(id, daysAgo, miles, minutes, extra = {}) {
    return { id, _sessionType: 'cardio', activity_type: 'running', activity_name: 'Morning Run',
             started_at: day(daysAgo), completed_at: day(daysAgo), duration_minutes: minutes, distance: miles,
             distance_unit: 'mi', pace_per_unit: '9:32', avg_heart_rate: 142, source: 'garmin',
             external_id: `garmin:1:${id}`, ...extra };
}

async function openHistory(page, sessions, view) {
    await page.goto(`${BASE}/workout-history.html?all=true`);
    await page.waitForFunction(() => window.ffn?.workoutHistory && typeof window.setHistoryView === 'function'
        && window.cardioCharts);
    await page.evaluate(([list, v]) => {
        document.querySelectorAll('#historyLoadingState, #historyEmptyState, #historyErrorState')
            .forEach(el => { el.style.display = 'none'; });
        document.getElementById('historyContent').style.display = 'block';
        const state = window.ffn.workoutHistory;
        state.isAllMode = true;
        state.sessions = list;
        window.setHistoryView(v);
    }, [sessions, view]);
}

test.describe('Cardio charts', () => {
    test.beforeEach(async ({ page }, testInfo) => {
        // History has a separate desktop layout; these tests drive the shared (phone) one.
        test.skip(testInfo.project.name !== 'mobile', 'covered by the mobile project');
        await page.route('**/api/v3/**', route => route.fulfill({ status: 401, json: { detail: 'signed out' } }));
    });

    test('notebook: route sketch on the entry, charts one tap away, weekly running on top', async ({ page }) => {
        const full = runCharts();
        let fetched = 0;
        await page.route('**/api/v3/garmin/cardio-charts/c-run', route => {
            fetched += 1;
            return route.fulfill({ json: full });
        });
        const sessions = [
            run('c-run', 0, 3.25, 31, { charts: light(full) }),
            run('c-old', 8, 2.0, 20, { charts: null }),           // synced before charts existed
            { ...run('c-typed', 15, 4.0, 40), source: 'manual', external_id: null },
        ];
        await openHistory(page, sessions, 'notebook');

        // Weekly running: 12 weeks, the three runs, this week marked.
        const weeks = page.locator('#cardioWeeks');
        await expect(weeks).toContainText('Running, last 12 weeks');
        await expect(weeks).toContainText('9.3 mi · 3 runs');
        await expect(weeks.locator('.cc-wbar')).toHaveCount(3);
        await expect(weeks.locator('.cc-wbar.cc-now')).toHaveCount(1);
        await expect(weeks).toContainText('Average pace');

        // The run with charts shows its sketch and says what is behind the tap.
        const entry = page.locator('#session-entry-c-run');
        await expect(entry.locator('.cc-thumb')).toBeVisible();
        const more = entry.locator('.nb-cardio-more');
        await expect(more).toHaveText('route, splits, heart rate');
        await expect(entry.locator('.cc-panel')).toBeHidden();
        // A run typed by hand has nothing to open; an older Garmin one can still ask for its charts.
        await expect(page.locator('#session-entry-c-typed .nb-cardio-more')).toHaveCount(0);
        await expect(page.locator('#session-entry-c-old .nb-cardio-more')).toHaveText('charts from the watch');

        await more.click();
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        const panel = entry.locator('.cc-panel');
        await expect(panel.locator('.cc-route path.cc-seg')).toHaveCount(5);          // five pace bands
        await expect(panel.locator('.cc-scale')).toContainText('/mi');
        await expect(panel.locator('.cc-strip-pace')).toContainText('Pace');
        await expect(panel.locator('.cc-strip-hr')).toContainText('max 16');
        await expect(panel.locator('.cc-strip-alt')).toContainText('Elevation');
        const rows = panel.locator('.cc-splits tbody tr');
        await expect(rows).toHaveCount(4);
        await expect(panel.locator('.cc-splits figcaption')).toHaveText('Mile splits');
        await expect(rows.nth(0)).toContainText('9:50');
        await expect(rows.nth(2)).toContainText('8:26');
        await expect(panel.locator('.cc-splits tr.cc-best')).toHaveCount(1);
        await expect(rows.nth(2)).toContainText('fastest');
        await expect(panel.locator('.cc-zonebar span')).toHaveCount(4);              // nothing in zone 1
        await expect(panel.locator('.cc-zonekey')).toContainText('Z3 11:30');
        await expect(panel.locator('.cc-zonekey')).toContainText('130–147 bpm');
        expect(fetched).toBe(1);

        // Pointing at the lines reads that moment out and marks it on the route.
        const readout = panel.locator('[data-cc-readout]');
        await expect(readout).toContainText('Point at');
        await panel.locator('[data-cc-timeline]').hover();
        await expect(readout).toContainText('bpm');
        await expect(readout).toContainText('/mi');
        expect(Number(await panel.locator('.cc-here').getAttribute('cx'))).toBeGreaterThan(0);

        // Nothing spills off a phone screen.
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(1);

        // Closing and reopening does not fetch again.
        await more.click();
        await expect(panel).toBeHidden();
        await more.click();
        await expect(panel.locator('.cc-route')).toBeVisible();
        expect(fetched).toBe(1);
    });

    test('classic: charts draw when a run is opened; a failed load says so', async ({ page }) => {
        await page.route('**/api/v3/garmin/cardio-charts/c-old', route =>
            route.fulfill({ status: 404, json: { detail: "Connect Garmin in Settings to load this activity's charts." } }));
        const sessions = [
            run('c-run', 0, 3.25, 31, { charts: runCharts() }),    // already has its samples
            run('c-old', 1, 2.0, 20, { charts: null }),
        ];
        await openHistory(page, sessions, 'classic');
        await expect(page.locator('#cardioWeeks')).toBeVisible();

        await page.locator('#session-entry-c-run').click();
        const panel = page.locator('#cardio-hist-c-run .cc-panel');
        await expect(panel.locator('.cc-route svg')).toBeVisible();
        await expect(panel.locator('.cc-splits tbody tr')).toHaveCount(4);
        await expect(panel.locator('.cc-zonebar')).toBeVisible();

        await page.locator('#session-entry-c-old').click();
        await expect(page.locator('#cardio-hist-c-old .cc-panel')).toContainText('Connect Garmin in Settings');
    });

    test('treadmill run: heart rate and zones without a route', async ({ page }) => {
        const c = runCharts();
        delete c.samples.lat; delete c.samples.lon; delete c.samples.alt; delete c.thumb; delete c.laps;
        await openHistory(page, [run('c-run', 0, 3.25, 31, { charts: c })], 'notebook');
        const entry = page.locator('#session-entry-c-run');
        await expect(entry.locator('.cc-thumb')).toHaveCount(0);
        await entry.locator('.nb-cardio-more').click();
        await expect(entry.locator('.cc-route')).toHaveCount(0);
        await expect(entry.locator('.cc-splits')).toHaveCount(0);
        await expect(entry.locator('.cc-strip-hr')).toBeVisible();
        await expect(entry.locator('.cc-zonebar')).toBeVisible();
    });

    test('Garmin page: sketch on the row and charts in the cardio review', async ({ page }) => {
        const charts = runCharts();
        const preview = {
            activity: { external_id: 'garmin:1:2', kind: 'cardio', sport: 'running', sub_sport: 'generic',
                        activity_type: 'running', name: 'Run', device: 'venu3', started_at: day(0),
                        completed_at: day(0), duration_minutes: 30, calories: 320, avg_heart_rate: 142,
                        max_heart_rate: 165, distance_m: 5230, exercises: [], timeline: [], charts },
            proposed: { action: 'new', confidence: 'high', reason: 'Nothing logged around this time' },
            session_candidates: [], workout_candidates: [], duplicate_of: null, auto_importable: true,
            known_exercises: [], weight_unit: 'lbs', merge_notes: [],
        };
        await page.route('**/api/v3/garmin/activities/77/preview', route => route.fulfill({ json: preview }));
        await page.goto(`${BASE}/garmin.html`);
        await page.waitForFunction(() => window.garminPage && window.cardioCharts && window.garminImportReview);
        await page.evaluate(thumb => window.garminPage._setItems([
            { id: '77', source: 'sync', status: 'review', name: 'Run', kind: 'cardio', activity_type: 'running',
              started_at: new Date().toISOString(), duration_minutes: 30, distance_m: 5230, summary: '', detail: '', thumb },
            { id: '78', source: 'sync', status: 'review', name: 'Strength', kind: 'strength',
              activity_type: 'strength_training', started_at: new Date().toISOString(), summary: '', detail: '' },
        ]), charts.thumb);
        await expect(page.locator('[data-garmin-item="77"] .cc-thumb')).toBeVisible();
        await expect(page.locator('[data-garmin-item="78"] .cc-thumb')).toHaveCount(0);

        await page.locator('[data-garmin-item="77"] [data-act="review"]').click();
        const box = page.locator('#garminReviewCharts');
        await expect(box.locator('.cc-route svg')).toBeVisible();
        await expect(box.locator('.cc-splits tbody tr')).toHaveCount(4);
        await expect(box.locator('.cc-zonebar')).toBeVisible();
        await expect(page.locator('.garmin-option', { hasText: 'Suggested' })).toContainText('New cardio session');
    });
});
