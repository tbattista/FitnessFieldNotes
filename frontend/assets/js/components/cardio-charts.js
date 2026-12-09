/**
 * Cardio charts: small hand-drawn SVG charts for a cardio session that came
 * from a watch file. Data shape: backend/services/garmin/cardio_charts.py.
 *
 *   window.cardioCharts.mount(container, charts, { activityType })   route, pace and heart-rate
 *                                                                    lines, splits, zones
 *   window.cardioCharts.thumb(flatPoints)      route sketch (HTML string)
 *   window.cardioCharts.weeks(sessions)        weekly running distance and pace (HTML string)
 *   window.cardioCharts.toggle(button, id)     History: open/close a session's charts
 *
 * Distances are shown in miles, like the rest of the Garmin import.
 * @version 1.0.0
 */
(function () {
    'use strict';

    const MILE_M = 1609.344;
    const FT_PER_M = 3.28084;
    const PACE_TYPES = new Set(['running', 'trail_running', 'walking', 'hiking']);
    const RUN_TYPES = new Set(['running', 'trail_running']);
    const WEEKS = 12;
    const BINS = 5;

    const esc = text => {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    };
    const has = v => v !== null && v !== undefined;
    const r1 = n => Math.round(n * 10) / 10;

    // ── formatting ─────────────────────────────────────────────────────────

    function clock(seconds) {
        const s = Math.max(0, Math.round(seconds));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = String(s % 60).padStart(2, '0');
        return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
    }

    /** Speed (m/s) as pace per mile for running and walking, mph for everything else. */
    function speedText(speed, usePace, withUnit = true) {
        if (!speed || speed <= 0) return '–';
        if (usePace) {
            const perMile = MILE_M / speed;
            return perMile > 3600 ? '–' : `${clock(perMile)}${withUnit ? ' /mi' : ''}`;
        }
        return `${(speed * 3600 / MILE_M).toFixed(1)}${withUnit ? ' mph' : ''}`;
    }

    const miles = m => (m / MILE_M);
    const milesText = m => `${miles(m).toFixed(2)} mi`;

    // ── route ──────────────────────────────────────────────────────────────

    function quantile(sorted, q) {
        if (!sorted.length) return 0;
        const i = (sorted.length - 1) * q;
        const lo = Math.floor(i);
        const hi = Math.ceil(i);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
    }

    /** Pace bands: equal shares of the moving samples, slowest first. */
    function speedBins(speeds) {
        const moving = speeds.filter(v => has(v) && v > 0.3).sort((a, b) => a - b);
        if (moving.length < BINS) return null;
        const edges = [];
        for (let i = 1; i < BINS; i++) edges.push(quantile(moving, i / BINS));
        return { edges, slow: quantile(moving, 0.1), fast: quantile(moving, 0.9) };
    }

    const binOf = (speed, bins) => (has(speed) && bins ? bins.edges.filter(e => speed >= e).length : 2);

    function projectRoute(samples) {
        const pts = [];
        samples.lat.forEach((lat, i) => {
            if (has(lat) && has(samples.lon[i])) pts.push({ i, lat, lon: samples.lon[i] });
        });
        if (pts.length < 2) return null;
        const squeeze = Math.cos(pts[0].lat * Math.PI / 180);
        pts.forEach(p => { p.px = p.lon * squeeze; p.py = p.lat; });
        const xs = pts.map(p => p.px);
        const ys = pts.map(p => p.py);
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const spanX = maxX - minX || 1e-9;
        const spanY = maxY - minY || 1e-9;
        const W = 320;
        const pad = 12;
        // Height follows the route's shape, within limits so a straight line is not a sliver.
        const H = Math.round(Math.min(260, Math.max(110, (W - pad * 2) * spanY / spanX + pad * 2)));
        const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanY);
        const offX = (W - spanX * scale) / 2;
        const offY = (H - spanY * scale) / 2;
        pts.forEach(p => {
            p.x = r1(offX + (p.px - minX) * scale);
            p.y = r1(offY + (maxY - p.py) * scale);
        });
        return { pts, W, H };
    }

    function routeHtml(samples, usePace) {
        if (!samples || !samples.lat) return '';
        const route = projectRoute(samples);
        if (!route) return '';
        const { pts, W, H } = route;
        const bins = speedBins(samples.speed || []);
        const paths = Array.from({ length: BINS }, () => '');
        for (let k = 1; k < pts.length; k++) {
            const a = pts[k - 1];
            const b = pts[k];
            const bin = binOf(samples.speed ? samples.speed[b.i] : null, bins);
            paths[bin] += `M${a.x} ${a.y}L${b.x} ${b.y}`;
        }
        const first = pts[0];
        const last = pts[pts.length - 1];
        const legend = bins ? `
          <div class="cc-scale" aria-hidden="true">
            <span>${esc(speedText(bins.slow, usePace, false))}</span>
            ${[0, 1, 2, 3, 4].map(b => `<i class="cc-b${b}"></i>`).join('')}
            <span>${esc(speedText(bins.fast, usePace))}</span>
          </div>` : '';
        const label = bins
            ? `Route, darker where faster: from ${speedText(bins.slow, usePace)} to ${speedText(bins.fast, usePace)}`
            : 'Route';
        return `
          <figure class="cc-fig cc-route">
            <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" data-cc-route>
              ${paths.map((d, b) => (d ? `<path class="cc-seg cc-b${b}" d="${d}"/>` : '')).join('')}
              <circle class="cc-start" cx="${first.x}" cy="${first.y}" r="4.5"><title>Start</title></circle>
              <circle class="cc-end" cx="${last.x}" cy="${last.y}" r="4.5"><title>Finish</title></circle>
              <circle class="cc-here" r="5" cx="-20" cy="-20"/>
            </svg>
            ${legend}
          </figure>`;
    }

    // ── pace, heart rate and elevation over time ───────────────────────────

    function smooth(values, window = 5) {
        const half = Math.floor(window / 2);
        return values.map((v, i) => {
            if (!has(v)) return null;
            let sum = 0;
            let n = 0;
            for (let k = Math.max(0, i - half); k <= Math.min(values.length - 1, i + half); k++) {
                if (has(values[k])) { sum += values[k]; n++; }
            }
            return sum / n;
        });
    }

    /** One small line panel. All panels share the time axis; each has its own scale and label. */
    function stripHtml(kind, title, note, t, values, opts = {}) {
        const known = values.filter(has);
        if (known.length < 2) return '';
        const sorted = known.slice().sort((a, b) => a - b);
        let lo = opts.robust ? quantile(sorted, 0.03) : sorted[0];
        let hi = opts.robust ? quantile(sorted, 0.97) : sorted[sorted.length - 1];
        if (hi - lo < (opts.minSpan || 1)) {
            const mid = (hi + lo) / 2;
            lo = mid - (opts.minSpan || 1) / 2;
            hi = mid + (opts.minSpan || 1) / 2;
        }
        const W = 320;
        const H = opts.area ? 34 : 46;
        const padY = 4;
        const tMax = t[t.length - 1] || 1;
        const x = i => r1(t[i] / tMax * W);
        const y = v => r1(H - padY - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * (H - padY * 2));
        let d = '';
        let pen = false;
        let firstX = null;
        let lastX = null;
        values.forEach((v, i) => {
            if (!has(v)) { pen = false; return; }
            d += `${pen ? 'L' : 'M'}${x(i)} ${y(v)}`;
            pen = true;
            if (firstX === null) firstX = x(i);
            lastX = x(i);
        });
        const area = opts.area ? `<path class="cc-area" d="${d}L${lastX} ${H}L${firstX} ${H}Z"/>` : '';
        return `
          <div class="cc-strip cc-strip-${kind}">
            <div class="cc-strip-head"><b>${esc(title)}</b><span>${esc(note)}</span></div>
            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(`${title}: ${note}`)}">
              ${area}<path class="cc-line" d="${d}"/>
              <line class="cc-cross" x1="-9" x2="-9" y1="0" y2="${H}"/>
            </svg>
          </div>`;
    }

    function timelineHtml(samples, usePace) {
        if (!samples || !samples.t || samples.t.length < 2) return '';
        const t = samples.t;
        const strips = [];
        if (samples.speed) {
            const speed = smooth(samples.speed);
            const moving = samples.speed.filter(v => has(v) && v > 0.3);
            const avg = moving.reduce((a, b) => a + b, 0) / (moving.length || 1);
            const best = quantile(moving.slice().sort((a, b) => a - b), 0.97);
            strips.push(stripHtml('pace', usePace ? 'Pace' : 'Speed',
                `avg ${speedText(avg, usePace, false)} · best ${speedText(best, usePace)}`,
                t, speed, { robust: true, minSpan: 0.5 }));
        }
        if (samples.hr) {
            const hr = samples.hr.filter(has);
            const avg = Math.round(hr.reduce((a, b) => a + b, 0) / (hr.length || 1));
            strips.push(stripHtml('hr', 'Heart rate', `avg ${avg} · max ${Math.max(...hr)} bpm`,
                t, samples.hr, { minSpan: 20 }));
        }
        if (samples.alt) {
            const alt = samples.alt.filter(has);
            const lo = Math.round(Math.min(...alt) * FT_PER_M);
            const hi = Math.round(Math.max(...alt) * FT_PER_M);
            if (hi - lo >= 15) {
                strips.push(stripHtml('alt', 'Elevation', `${lo} to ${hi} ft`, t, samples.alt, { area: true, minSpan: 10 }));
            }
        }
        const body = strips.join('');
        if (!body) return '';
        const end = t[t.length - 1];
        return `
          <figure class="cc-fig cc-timeline" data-cc-timeline>
            ${body}
            <div class="cc-axis" aria-hidden="true"><span>0:00</span><span>${clock(end / 2)}</span><span>${clock(end)}</span></div>
          </figure>`;
    }

    /** What was happening at one sample, as a line of text. */
    function readoutText(samples, i, usePace) {
        const bits = [clock(samples.t[i])];
        if (samples.d && has(samples.d[i])) bits.push(milesText(samples.d[i]));
        if (samples.speed && has(samples.speed[i])) bits.push(speedText(samples.speed[i], usePace));
        if (samples.hr && has(samples.hr[i])) bits.push(`${samples.hr[i]} bpm`);
        if (samples.cad && has(samples.cad[i])) bits.push(`${samples.cad[i]} ${usePace ? 'spm' : 'rpm'}`);
        if (samples.alt && has(samples.alt[i])) bits.push(`${Math.round(samples.alt[i] * FT_PER_M)} ft`);
        return bits.join(' · ');
    }

    /** Pointing at the lines or the route shows that moment on both, and in words. */
    function wireHover(root, samples, usePace) {
        const readout = root.querySelector('[data-cc-readout]');
        const timeline = root.querySelector('[data-cc-timeline]');
        const routeSvg = root.querySelector('[data-cc-route]');
        if (!readout) return;
        const idle = readout.textContent;
        const route = routeSvg ? projectRoute(samples) : null;
        const here = routeSvg ? routeSvg.querySelector('.cc-here') : null;
        const tMax = samples.t[samples.t.length - 1] || 1;

        function show(i) {
            readout.textContent = readoutText(samples, i, usePace);
            readout.classList.add('cc-live');
            readout.closest('.cc').classList.add('cc-pointing');
            root.querySelectorAll('.cc-cross').forEach(line => {
                const x = samples.t[i] / tMax * 320;
                line.setAttribute('x1', x);
                line.setAttribute('x2', x);
            });
            if (route && here) {
                const p = route.pts.reduce((best, q) => (Math.abs(q.i - i) < Math.abs(best.i - i) ? q : best));
                here.setAttribute('cx', p.x);
                here.setAttribute('cy', p.y);
            }
        }
        function clear() {
            readout.textContent = idle;
            readout.classList.remove('cc-live');
            readout.closest('.cc').classList.remove('cc-pointing');
            root.querySelectorAll('.cc-cross').forEach(line => { line.setAttribute('x1', -9); line.setAttribute('x2', -9); });
            if (here) { here.setAttribute('cx', -20); here.setAttribute('cy', -20); }
        }
        if (timeline) {
            const move = e => {
                const box = timeline.getBoundingClientRect();
                const want = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * tMax;
                let i = 0;
                for (let k = 1; k < samples.t.length; k++) {
                    if (Math.abs(samples.t[k] - want) < Math.abs(samples.t[i] - want)) i = k;
                }
                show(i);
            };
            timeline.addEventListener('pointermove', move);
            timeline.addEventListener('pointerdown', move);
            timeline.addEventListener('pointerleave', clear);
        }
        if (route && routeSvg) {
            const move = e => {
                const box = routeSvg.getBoundingClientRect();
                const x = (e.clientX - box.left) / box.width * route.W;
                const y = (e.clientY - box.top) / box.height * route.H;
                const p = route.pts.reduce((best, q) =>
                    ((q.x - x) ** 2 + (q.y - y) ** 2 < (best.x - x) ** 2 + (best.y - y) ** 2 ? q : best));
                show(p.i);
            };
            routeSvg.addEventListener('pointermove', move);
            routeSvg.addEventListener('pointerdown', move);
            routeSvg.addEventListener('pointerleave', clear);
        }
    }

    // ── splits ─────────────────────────────────────────────────────────────

    function splitsHtml(charts, usePace) {
        const laps = charts.laps || [];
        if (laps.length < 2) return '';
        const top = Math.max(...laps.map(l => l.speed || 0));
        const work = laps.filter(l => !l.rest && l.speed);
        const fastest = work.length > 1 ? work.reduce((a, b) => (b.speed > a.speed ? b : a)) : null;
        const anyHr = laps.some(l => has(l.avg_hr));
        const anyCad = laps.some(l => has(l.cadence));
        const rows = laps.map(l => {
            const width = top && l.speed ? Math.max(2, Math.round(l.speed / top * 100)) : 0;
            const cls = `${l.rest ? ' cc-rest' : ''}${fastest === l ? ' cc-best' : ''}`;
            const tip = `Lap ${l.n}: ${has(l.distance_m) ? `${milesText(l.distance_m)} in ` : ''}${clock(l.time_s)}`;
            return `
              <tr class="${cls.trim()}" title="${esc(tip)}">
                <td class="cc-n">${l.n}</td>
                <td>${has(l.distance_m) ? miles(l.distance_m).toFixed(2) : '–'}</td>
                <td>${clock(l.time_s)}</td>
                <td class="cc-pace">${esc(speedText(l.speed, usePace, false))}</td>
                <td class="cc-barcell"><span class="cc-bar" style="width:${width}%"></span></td>
                ${anyHr ? `<td>${has(l.avg_hr) ? l.avg_hr : '–'}</td>` : ''}
                ${anyCad ? `<td>${has(l.cadence) ? l.cadence : '–'}</td>` : ''}
                <td class="cc-tag">${l.rest ? 'rest' : (fastest === l ? 'fastest' : '')}</td>
              </tr>`;
        }).join('');
        const title = charts.laps_source === 'distance' ? 'Mile splits' : 'Laps';
        return `
          <figure class="cc-fig cc-splits">
            <figcaption>${title}</figcaption>
            <table>
              <thead><tr>
                <th class="cc-n">#</th><th>mi</th><th>time</th><th>${usePace ? '/mi' : 'mph'}</th><th></th>
                ${anyHr ? '<th>bpm</th>' : ''}${anyCad ? `<th>${usePace ? 'spm' : 'rpm'}</th>` : ''}<th></th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </figure>`;
    }

    // ── heart-rate zones ───────────────────────────────────────────────────

    function zonesHtml(charts) {
        const z = charts.zones;
        if (!z || !z.seconds) return '';
        const total = z.seconds.reduce((a, b) => a + b, 0);
        if (!total) return '';
        const range = i => {
            if (!z.bounds) return '';
            return i < 4 ? `${z.bounds[i]}–${z.bounds[i + 1] - 1} bpm` : `${z.bounds[4]}+ bpm`;
        };
        const segs = z.seconds.map((s, i) => (s > 0
            ? `<span class="cc-b${i}" style="flex-grow:${s}" title="Zone ${i + 1}${range(i) ? ` (${range(i)})` : ''}: ${clock(s)}"></span>`
            : '')).join('');
        const key = z.seconds.map((s, i) => `
            <li${s ? '' : ' class="cc-none"'}><i class="cc-b${i}"></i><b>Z${i + 1}</b> ${clock(s)}${range(i) ? `<small>${range(i)}</small>` : ''}</li>`).join('');
        const words = z.seconds.map((s, i) => `zone ${i + 1} ${clock(s)}`).join(', ');
        return `
          <figure class="cc-fig cc-zones">
            <figcaption>Heart-rate zones${z.source === 'estimated' ? ' <small>from your max heart rate</small>' : ''}</figcaption>
            <div class="cc-zonebar" role="img" aria-label="Time in heart-rate zones: ${esc(words)}">${segs}</div>
            <ul class="cc-zonekey">${key}</ul>
          </figure>`;
    }

    // ── one session: everything ────────────────────────────────────────────

    /** Draws every chart the data supports into container. Returns false when there is nothing to draw. */
    function mount(container, charts, opts = {}) {
        charts = charts || {};
        const usePace = PACE_TYPES.has(opts.activityType || 'running');
        const samples = charts.samples;
        const route = routeHtml(samples, usePace);
        const timeline = timelineHtml(samples, usePace);
        const splits = splitsHtml(charts, usePace);
        const zones = zonesHtml(charts);
        if (!route && !timeline && !splits && !zones) {
            container.innerHTML = '';
            return false;
        }
        const hint = route && timeline ? 'Point at the route or the lines to read a moment.'
            : (route || timeline ? 'Point at the chart to read a moment.' : '');
        container.innerHTML = `
          <div class="cc">
            ${route || timeline ? `<div class="cc-col">${route}${timeline}
              <p class="cc-readout" data-cc-readout aria-live="off">${hint}</p></div>` : ''}
            ${splits || zones ? `<div class="cc-col">${splits}${zones}</div>` : ''}
          </div>`;
        if (samples && (route || timeline)) wireHover(container, samples, usePace);
        return true;
    }

    // ── route sketch ───────────────────────────────────────────────────────

    function thumb(flat, label = 'Route sketch') {
        if (!Array.isArray(flat) || flat.length < 4) return '';
        const pts = [];
        for (let i = 0; i + 1 < flat.length; i += 2) pts.push(`${flat[i]},${flat[i + 1]}`);
        return `<svg class="cc-thumb" viewBox="-6 -6 112 112" role="img" aria-label="${esc(label)}">
            <polyline points="${pts.join(' ')}"/>
            <circle cx="${flat[flat.length - 2]}" cy="${flat[flat.length - 1]}" r="5"/></svg>`;
    }

    // ── weekly running distance and pace ───────────────────────────────────

    function weekStart(d) {
        const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        s.setDate(s.getDate() - s.getDay());
        return s;
    }

    function weeks(sessions) {
        const now = weekStart(new Date());
        const buckets = [];
        for (let k = WEEKS - 1; k >= 0; k--) {
            const start = new Date(now);
            start.setDate(start.getDate() - k * 7);
            buckets.push({ start, mi: 0, minutes: 0, runs: 0 });
        }
        let runs = 0;
        (sessions || []).forEach(s => {
            if (s._sessionType !== 'cardio' || !RUN_TYPES.has(s.activity_type) || !(s.distance > 0)) return;
            const when = weekStart(new Date(s.started_at || s.completed_at || s.created_at));
            const b = buckets.find(x => x.start.getTime() === when.getTime());
            if (!b) return;
            const mi = s.distance_unit === 'km' ? s.distance / 1.609344 : s.distance;
            b.mi += mi;
            b.runs += 1;
            if (s.duration_minutes > 0) b.minutes += Number(s.duration_minutes);
            runs += 1;
        });
        if (runs < 2) return '';

        const total = buckets.reduce((a, b) => a + b.mi, 0);
        const top = Math.max(...buckets.map(b => b.mi));
        const W = 320;
        const H = 64;
        const base = H - 1;
        const slot = W / WEEKS;
        const barW = Math.min(14, slot - 6);
        const short = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        const peak = buckets.reduce((a, b) => (b.mi > a.mi ? b : a));
        const bars = buckets.map((b, i) => {
            const h = b.mi ? Math.max(3, b.mi / top * (H - 16)) : 0;
            const x = r1(i * slot + (slot - barW) / 2);
            const tip = `Week of ${short(b.start)}: ${b.mi ? `${b.mi.toFixed(1)} mi in ${b.runs} ${b.runs === 1 ? 'run' : 'runs'}` : 'no runs'}`;
            const labelled = b.mi && (b === peak || i === WEEKS - 1);
            return `
              <g><title>${esc(tip)}</title>
                <rect class="cc-hit" x="${r1(i * slot)}" y="0" width="${r1(slot)}" height="${H}"/>
                ${b.mi ? `<path class="cc-wbar${i === WEEKS - 1 ? ' cc-now' : ''}" d="M${x} ${base}V${r1(base - h + 2)}q0 -2 2 -2h${barW - 4}q2 0 2 2V${base}Z"/>`
                    : `<line class="cc-wnone" x1="${x}" x2="${x + barW}" y1="${base}" y2="${base}"/>`}
                ${labelled ? `<text class="cc-wval" x="${r1(x + barW / 2)}" y="${r1(base - h - 4)}">${b.mi.toFixed(1)}</text>` : ''}
              </g>`;
        }).join('');

        // Pace: one dot per week that had a timed run, joined in order. Up is faster.
        const paced = buckets.map((b, i) => ({ i, pace: b.mi > 0 && b.minutes > 0 ? b.minutes * 60 / b.mi : null }))
            .filter(p => p.pace);
        let paceRow = '';
        if (paced.length >= 2) {
            const lo = Math.min(...paced.map(p => p.pace));
            const hi = Math.max(...paced.map(p => p.pace));
            const PH = 26;
            const py = p => r1(4 + (hi === lo ? 0.5 : (p - lo) / (hi - lo)) * (PH - 8));
            const px = i => r1(i * slot + slot / 2);
            const line = paced.map((p, k) => `${k ? 'L' : 'M'}${px(p.i)} ${py(p.pace)}`).join('');
            const dots = paced.map(p => `<circle cx="${px(p.i)}" cy="${py(p.pace)}" r="2.5"><title>${esc(`Week of ${short(buckets[p.i].start)}: ${clock(p.pace)} /mi`)}</title></circle>`).join('');
            const first = paced[0];
            const last = paced[paced.length - 1];
            paceRow = `
              <div class="cc-strip-head"><b>Average pace</b><span>${clock(first.pace)} → ${clock(last.pace)} /mi</span></div>
              <svg class="cc-wpace" viewBox="0 0 ${W} ${PH}" role="img"
                   aria-label="Average running pace by week, from ${clock(first.pace)} to ${clock(last.pace)} per mile">
                <path class="cc-line" d="${line}"/>${dots}
              </svg>`;
        }
        return `
          <figure class="cc cc-weeks" id="cardioWeeks">
            <div class="cc-strip-head"><b>Running, last ${WEEKS} weeks</b><span>${total.toFixed(1)} mi · ${runs} runs</span></div>
            <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Running distance by week for the last ${WEEKS} weeks, ${total.toFixed(1)} miles in total">${bars}</svg>
            <div class="cc-axis" aria-hidden="true"><span>${short(buckets[0].start)}</span><span>this week</span></div>
            ${paceRow}
          </figure>`;
    }

    // ── History: open a session's charts under its entry ───────────────────

    const hasCharts = s => !!(s && s.charts && (s.charts.has_samples || s.charts.samples || s.charts.laps || s.charts.zones));
    /** Synced from Garmin before charts existed: they are fetched the first time the session is opened. */
    const mayHaveCharts = s => !!(s && s._sessionType === 'cardio' && !has(s.charts)
        && typeof s.external_id === 'string' && s.external_id.startsWith('garmin:'));

    async function fullCharts(session) {
        const c = session.charts;
        if (c && (c.samples || !c.has_samples)) return c;
        const loaded = await window.garminImportService.cardioCharts(session.id);
        session.charts = loaded || {};
        return session.charts;
    }

    async function fill(panel, session) {
        if (panel.dataset.ccFilled) return;
        panel.dataset.ccFilled = '1';
        panel.innerHTML = '<p class="cc-wait">Loading charts…</p>';
        try {
            const charts = await fullCharts(session);
            if (!mount(panel, charts, { activityType: session.activity_type })) {
                panel.innerHTML = '<p class="cc-wait">The watch recorded no route, laps or heart rate for this one.</p>';
            }
        } catch (e) {
            delete panel.dataset.ccFilled;
            panel.innerHTML = `<p class="cc-wait">${esc(e.message || 'Could not load the charts.')}</p>`;
        }
    }

    const findSession = id => ((window.ffn && window.ffn.workoutHistory && window.ffn.workoutHistory.sessions) || [])
        .find(s => s.id === id);

    /** Notebook view: the button under a cardio entry. */
    function toggle(button, sessionId) {
        const panel = button.parentElement.querySelector('.cc-panel');
        const session = findSession(sessionId);
        if (!panel || !session) return;
        const open = panel.hidden;
        panel.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
        if (open) fill(panel, session);
    }

    /** Classic view: charts fill in when the session's details are opened. */
    document.addEventListener('show.bs.collapse', e => {
        const panel = e.target.querySelector && e.target.querySelector('.cc-panel[data-cc-session]');
        const session = panel && findSession(panel.dataset.ccSession);
        if (session) fill(panel, session);
    });

    window.cardioCharts = { mount, thumb, weeks, toggle, hasCharts, mayHaveCharts };
})();
