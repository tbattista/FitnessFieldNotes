/**
 * Workout History - Notebook view (opt-in "new" version)
 *
 * Renders the session list as a notebook page: every session written out,
 * grouped by week, one line per lift. Switched on with the Notebook/Classic
 * toggle on the page; the choice is kept in localStorage.
 *
 * Must load after workout-history-sessions.js and desktop-history-adapter.js
 * because it wraps window.renderSessionHistory.
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'ffn_history_view';
  const ROOT_CLASS = 'history-notebook';
  const LEDGER_ROWS = 5;

  const esc = s => window.escapeHtml(String(s ?? ''));

  /* ---------- view state ---------- */

  function getView() {
    const param = new URLSearchParams(window.location.search).get('view');
    if (param === 'notebook' || param === 'classic') return param;
    return localStorage.getItem(STORAGE_KEY) === 'notebook' ? 'notebook' : 'classic';
  }

  function isNotebook() {
    return document.documentElement.classList.contains(ROOT_CLASS);
  }

  function applyView(view) {
    const on = view === 'notebook';
    document.documentElement.classList.toggle(ROOT_CLASS, on);
    document.querySelectorAll('[data-history-view]').forEach(btn => {
      const active = btn.dataset.historyView === view;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    placeRecordsSection(on);
  }

  function setView(view) {
    localStorage.setItem(STORAGE_KEY, view);
    applyView(view);
    if (window.ffn?.workoutHistory?.sessions) window.renderSessionHistory();
    // The records section has its own look in each view
    if (window.ffn?.workoutHistory?.personalRecords && window.renderPRSection) window.renderPRSection();
  }

  // On phones the record cards sit above the log. In notebook view the log
  // comes first, so move the records below it (and back for classic).
  function placeRecordsSection(notebookOn) {
    if (document.documentElement.classList.contains('desktop-view')) return;
    const records = document.getElementById('prSectionContainer');
    const log = document.getElementById('sessionHistoryContainer');
    if (!records || !log) return;
    if (notebookOn) log.after(records);
    else log.before(records);
  }

  /* ---------- dates and weeks ---------- */

  const sessionDate = s => new Date(s.completed_at || s.started_at || s.created_at);
  const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());

  function weekStart(d) {
    const start = dayStart(d);
    start.setDate(start.getDate() - start.getDay()); // Sunday, same as classic view
    return start;
  }

  const shortDate = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  function weekTitle(start) {
    const thisWeek = weekStart(new Date());
    const diffWeeks = Math.round((thisWeek - start) / (7 * 24 * 3600 * 1000));
    if (diffWeeks === 0) return 'This week';
    if (diffWeeks === 1) return 'Last week';
    return `Week of ${shortDate(start)}`;
  }

  function weekRange(start) {
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    const endLabel = end.getMonth() === start.getMonth() ? end.getDate() : shortDate(end);
    const year = start.getFullYear() !== new Date().getFullYear() ? `, ${start.getFullYear()}` : '';
    return `${shortDate(start)} – ${endLabel}${year}`;
  }

  function totalTime(minutes) {
    if (!minutes) return '';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
  }

  function weekSummary(sessions) {
    const lifts = sessions.filter(s => s._sessionType !== 'cardio').length;
    const cardio = sessions.length - lifts;
    const minutes = sessions.reduce((sum, s) => {
      const m = Number(s.duration_minutes) || 0;
      return sum + (m > 0 && m <= 240 ? m : 0);
    }, 0);
    const parts = [];
    if (lifts) parts.push(`${lifts} ${lifts === 1 ? 'lift' : 'lifts'}`);
    if (cardio) parts.push(`${cardio} cardio`);
    const time = totalTime(minutes);
    return parts.join(', ') + (time ? ` · ${time}` : '');
  }

  /* ---------- lift lines ---------- */

  const num = v => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const trimNum = n => String(Math.round(n * 100) / 100);
  const unitOf = ex => (ex.weight_unit && ex.weight_unit !== 'other' ? ex.weight_unit : '');

  function weightText(weight, unit) {
    if (weight === null || weight === undefined || weight === '') return '';
    const isNumber = num(weight) !== null && /^[\d.\s]+$/.test(String(weight));
    return `${esc(weight)}${isNumber && unit ? ` <i class="nb-unit">${esc(unit)}</i>` : ''}`;
  }

  /** What was done for one exercise, as "255 lbs × 8, 7, 6" or "255 lbs · 4 × 6-8". */
  function liftNumbers(ex) {
    if (ex.is_skipped) return 'skipped';
    const unit = unitOf(ex);
    const sets = Array.isArray(ex.set_details) ? ex.set_details : [];

    if (sets.length) {
      const reps = s => (s.reps_completed ? s.reps_completed : (s.duration_s ? `${Math.round(s.duration_s)}s` : '?'));
      const weights = sets.map(s => (s.weight == null ? null : Number(s.weight)));
      const sameWeight = weights.every(w => w === weights[0]);
      if (sameWeight) {
        const w = weights[0] == null ? weightText(ex.weight, unit) : weightText(trimNum(weights[0]), unit);
        return `${w ? `${w} <i>×</i> ` : ''}${sets.map(reps).map(esc).join(', ')}`;
      }
      // Weight changed between sets: write each set out
      const perSet = sets.map((s, i) => `${esc(reps(s))}<i>×</i>${weights[i] == null ? '–' : esc(trimNum(weights[i]))}`);
      return `${perSet.join(', ')}${unit ? ` <i class="nb-unit">${esc(unit)}</i>` : ''}`;
    }

    const w = weightText(ex.weight, unit);
    const setCount = ex.sets_completed || ex.target_sets;
    const repText = ex.target_reps;
    let volume = '';
    if (setCount && repText) volume = `${esc(setCount)} <i>×</i> ${esc(repText)}`;
    else if (setCount) volume = `${esc(setCount)} sets`;
    else if (repText) volume = esc(repText);
    return [w, volume].filter(Boolean).join(' <i>·</i> ') || '—';
  }

  /**
   * Walk every loaded session oldest-first and work out, per lift, whether it
   * is the first time it appears, how the weight moved since the time before,
   * and whether it beat the previous best. Keyed by "sessionId|exercise name".
   */
  function findBests(allSessions) {
    const best = {};
    const last = {};
    const marks = new Map();
    const ordered = allSessions
      .filter(s => s._sessionType !== 'cardio')
      .slice()
      .sort((a, b) => sessionDate(a) - sessionDate(b));
    for (const s of ordered) {
      for (const ex of s.exercises_performed || []) {
        if (ex.is_skipped) continue;
        const key = ex.exercise_name;
        const w = num(ex.weight);
        const info = { first: !(key in last), pr: false, delta: null };
        if (w !== null) {
          if (key in best && w > best[key]) info.pr = true;
          if (last[key] != null) info.delta = w - last[key];
          if (!(key in best) || w > best[key]) best[key] = w;
        }
        last[key] = w;
        marks.set(`${s.id}|${key}`, info);
      }
    }
    return marks;
  }

  /** Margin mark for a lift. Empty unless something is worth noticing. */
  function liftMark(ex, session, bests) {
    if (ex.is_skipped) return '';
    const info = bests.get(`${session.id}|${ex.exercise_name}`) || {};
    const parts = [];
    if (info.pr) parts.push('PR');

    // Prefer the change recorded with the session; fall back to the loaded history
    const recorded = ex.weight_change === null || ex.weight_change === undefined ? null : num(ex.weight_change);
    const change = recorded !== null ? recorded : info.delta;
    if (change) parts.push(`${change > 0 ? '+' : '−'}${trimNum(Math.abs(change))}`);
    else if (info.first && !ex.previous_weight && !info.pr) parts.push('new');

    if (!parts.length && ex.next_weight_direction === 'up') parts.push('go up');
    if (!parts.length && ex.next_weight_direction === 'down') parts.push('go down');
    return parts.join(' ');
  }

  function renderLift(ex, index, session, bests) {
    const mark = liftMark(ex, session, bests);
    const asides = [];
    if (ex.is_skipped && ex.skip_reason) asides.push(ex.skip_reason);
    if (ex.notes) asides.push(ex.notes);
    return `
      <div class="nb-lift${ex.is_skipped ? ' nb-skipped' : ''}">
        <button type="button" class="nb-lift-name" aria-expanded="false"
                title="Show recent entries for this lift"
                onclick="toggleNotebookLedger(this, '${session.id}', ${index})">${esc(ex.exercise_name)}</button>
        <span class="nb-dots" aria-hidden="true"></span>
        <span class="nb-nums">${liftNumbers(ex)}</span>
        <span class="nb-mark">${esc(mark)}</span>
      </div>
      ${asides.map(a => `<div class="nb-lift-aside">${esc(a)}</div>`).join('')}`;
  }

  /* ---------- ledger: recent entries for one lift ---------- */

  function toggleNotebookLedger(button, sessionId, index) {
    const row = button.closest('.nb-lift');
    const next = row.nextElementSibling;
    if (next && next.classList.contains('nb-ledger')) {
      next.remove();
      button.setAttribute('aria-expanded', 'false');
      return;
    }

    const all = window.ffn.workoutHistory.sessions || [];
    const session = all.find(s => s.id === sessionId);
    const lifts = sortedExercises(session);
    const ex = lifts[index];
    if (!session || !ex) return;

    const name = ex.exercise_name;
    const upTo = sessionDate(session).getTime();
    const entries = [];
    for (const s of all) {
      if (s._sessionType === 'cardio') continue;
      const match = (s.exercises_performed || []).find(e => e.exercise_name === name && !e.is_skipped);
      if (match) entries.push({ session: s, ex: match });
    }
    entries.sort((a, b) => sessionDate(b.session) - sessionDate(a.session));

    const weights = entries.map(e => num(e.ex.weight)).filter(w => w !== null);
    const best = weights.length ? Math.max(...weights) : null;
    const shown = entries.filter(e => sessionDate(e.session).getTime() <= upTo).slice(0, LEDGER_ROWS);

    const rows = shown.map(e => {
      const change = num(e.ex.weight_change);
      const delta = change ? `${change > 0 ? '+' : '−'}${trimNum(Math.abs(change))}` : '';
      return `<tr><td>${esc(shortDate(sessionDate(e.session)))}</td><td>${liftNumbers(e.ex)}</td><td>${delta}</td></tr>`;
    }).join('');

    const count = `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`;
    const ledger = document.createElement('div');
    ledger.className = 'nb-ledger';
    ledger.innerHTML = `
      <table>${rows}</table>
      <div class="nb-ledger-foot">
        <span>${best !== null ? `Best ${esc(trimNum(best))}${unitOf(ex) ? ` ${esc(unitOf(ex))}` : ''} · ` : ''}${count}</span>
        <a href="javascript:void(0);" onclick="document.getElementById('exercises-tab')?.click();">Exercise stats</a>
      </div>`;
    row.after(ledger);
    button.setAttribute('aria-expanded', 'true');
  }

  /* ---------- entries ---------- */

  function sortedExercises(session) {
    return ((session && session.exercises_performed) || [])
      .slice()
      .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
  }

  function entryMenu(session, isCardio) {
    const edit = isCardio ? 'openEditCardioSessionModal' : 'openEditSessionModal';
    return `
      <div class="dropdown nb-menu">
        <button class="btn btn-sm btn-icon nb-menu-btn" type="button" data-bs-toggle="dropdown"
                aria-expanded="false" title="Session options" aria-label="Session options">
          <i class="bx bx-dots-horizontal-rounded"></i>
        </button>
        <ul class="dropdown-menu dropdown-menu-end">
          <li><a class="dropdown-item" href="javascript:void(0);" onclick="${edit}('${session.id}');">
            <i class="bx bx-edit-alt me-2"></i>Edit Session</a></li>
          ${isCardio ? '' : `<li><a class="dropdown-item" href="javascript:void(0);" onclick="createTemplateFromSession('${session.id}');">
            <i class="bx bx-copy-alt me-2"></i>Save as Template</a></li>`}
          ${window.garminUndoItem ? window.garminUndoItem(session, isCardio ? 'cardio' : 'workout') : ''}
          <li><hr class="dropdown-divider"></li>
          <li><a class="dropdown-item text-danger" href="javascript:void(0);" onclick="enterDeleteModeWithSelection('${session.id}');">
            <i class="bx bx-trash me-2"></i>Delete</a></li>
        </ul>
      </div>`;
  }

  function cardioLine(session) {
    const parts = [];
    if (session.distance) parts.push(`${esc(session.distance)} <i>${esc(session.distance_unit || 'mi')}</i>`);
    if (session.pace_per_unit) parts.push(esc(session.pace_per_unit));
    if (session.avg_heart_rate) parts.push(`${esc(session.avg_heart_rate)} <i>bpm</i>`);
    if (session.elevation_gain) parts.push(`${esc(session.elevation_gain)} <i>${esc(session.elevation_unit || 'ft')} gain</i>`);
    if (session.calories) parts.push(`${esc(session.calories)} <i>kcal</i>`);
    if (session.rpe) parts.push(`<i>RPE</i> ${esc(session.rpe)}`);
    return parts.join(' <i>·</i> ');
  }

  /** A cardio entry: its line of numbers, a sketch of the route, and its charts one tap away. */
  function cardioBody(session) {
    const cc = window.cardioCharts;
    const line = cardioLine(session);
    const sketch = cc && session.charts ? cc.thumb(session.charts.thumb, 'Route') : '';
    const charts = cc && (cc.hasCharts(session) || cc.mayHaveCharts(session));
    if (!line && !charts) return '';
    const names = [];
    if (session.charts) {
      if (session.charts.thumb) names.push('route');
      if (session.charts.laps) names.push(session.charts.laps_source === 'distance' ? 'splits' : 'laps');
      if (session.charts.zones || session.charts.has_samples) names.push('heart rate');
    }
    return `
      <div class="nb-cardio">${line ? `<div class="nb-oneline">${line}</div>` : ''}${sketch}</div>
      ${charts ? `<button type="button" class="nb-cardio-more" aria-expanded="false"
                onclick="cardioCharts.toggle(this, '${session.id}')">${names.length ? names.join(', ') : 'charts from the watch'}</button>
        <div class="cc-panel" hidden></div>` : ''}`;
  }

  function renderEntry(session, showDate, bests) {
    const isCardio = session._sessionType === 'cardio';
    const date = sessionDate(session);
    const registry = window.ActivityTypeRegistry;
    const name = isCardio
      ? (session.activity_name || (registry ? registry.getName(session.activity_type) : session.activity_type) || 'Cardio')
      : (session.workout_name || 'Workout');
    const minutes = Number(session.duration_minutes) || 0;
    const duration = minutes > 0 && minutes <= 240 ? `${minutes} min` : '';

    let body;
    if (isCardio) {
      body = cardioBody(session);
    } else {
      body = sortedExercises(session).map((ex, i) => renderLift(ex, i, session, bests)).join('');
    }

    const notes = [];
    if (session.notes) notes.push(session.notes);
    (Array.isArray(session.session_notes) ? session.session_notes : []).forEach(n => {
      const text = typeof n === 'string' ? n : (n && (n.content || n.text || n.note));
      if (text) notes.push(text);
    });

    return `
      <article class="nb-entry" id="session-entry-${session.id}" data-session-id="${session.id}">
        <div class="nb-date">${showDate ? `<small>${date.toLocaleDateString('en-US', { weekday: 'short' })}</small><b>${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</b>` : ''}</div>
        <div class="nb-body">
          <h3 class="nb-title">
            <span>${esc(name)}</span>
            ${duration ? `<small>${duration}</small>` : ''}
            ${window.garminBadge ? window.garminBadge(session) : ''}
            ${entryMenu(session, isCardio)}
          </h3>
          ${body}
          ${notes.map(n => `<p class="nb-note">${esc(n)}</p>`).join('')}
        </div>
      </article>`;
  }

  /* ---------- page ---------- */

  function renderNotebook() {
    const state = window.ffn.workoutHistory;
    const container = document.getElementById('sessionHistoryContainer');
    const all = state.sessions || [];

    let html = window.renderSessionFilterBar();

    let filtered = all;
    if (state.isAllMode) {
      filtered = window.sortSessions(window.applySessionFilters(all));
    }

    if (filtered.length === 0) {
      container.innerHTML = html + `
        <div class="text-center py-4">
          <p class="mt-3 text-muted">Nothing written here for these filters.</p>
          <button class="btn btn-sm btn-outline-secondary mt-2" onclick="resetSessionFilters()">Clear Filters</button>
        </div>`;
      return;
    }

    // Pagination (same rules as classic view)
    let page = filtered;
    let totalPages = 1;
    if (state.isAllMode && state.pageSize !== 'all') {
      const size = parseInt(state.pageSize);
      totalPages = Math.ceil(filtered.length / size);
      if (state.currentPage > totalPages) state.currentPage = totalPages;
      const start = (state.currentPage - 1) * size;
      page = filtered.slice(start, start + size);
    }

    // Week summaries count the whole week, even when it is split across pages
    const byWeek = {};
    filtered.forEach(s => {
      const key = weekStart(sessionDate(s)).getTime();
      (byWeek[key] = byWeek[key] || []).push(s);
    });

    if (state.isAllMode && window.cardioCharts) html += window.cardioCharts.weeks(all);

    const bests = findBests(all);
    let currentWeek = null;
    let currentDay = null;
    let open = false;

    html += '<div class="nb-page">';
    page.forEach(session => {
      const date = sessionDate(session);
      const week = weekStart(date);
      const weekKey = week.getTime();
      if (weekKey !== currentWeek) {
        if (open) html += '</section>';
        html += `
          <section class="nb-week">
            <header class="nb-week-head">
              <h2>${weekTitle(week)} <span>${weekRange(week)}</span></h2>
              <p>${weekSummary(byWeek[weekKey] || [])}</p>
            </header>`;
        open = true;
        currentWeek = weekKey;
        currentDay = null;
      }
      const dayKey = dayStart(date).getTime();
      html += renderEntry(session, dayKey !== currentDay, bests);
      currentDay = dayKey;
    });
    if (open) html += '</section>';
    html += '</div>';

    if (state.isAllMode && state.pageSize !== 'all' && totalPages > 1) {
      html += window.renderPaginationControls(state.currentPage, totalPages, filtered.length);
    }

    container.innerHTML = html;
  }

  /* ---------- wiring ---------- */

  const classicRender = window.renderSessionHistory;
  window.renderSessionHistory = function () {
    const state = window.ffn && window.ffn.workoutHistory;
    // Delete mode keeps the classic checkbox list
    if (!isNotebook() || !state || !state.sessions || state.sessions.length === 0 || state.deleteMode) {
      return classicRender.apply(this, arguments);
    }
    return renderNotebook();
  };

  window.toggleNotebookLedger = toggleNotebookLedger;
  window.setHistoryView = setView;

  document.addEventListener('click', event => {
    const btn = event.target.closest('[data-history-view]');
    if (btn) setView(btn.dataset.historyView);
  });

  applyView(getView());
})();
