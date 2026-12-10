/**
 * Lift sketches: small ink figures that perform a lift, drawn in the notebook style.
 * One side-view figure per major lift, with two poses (start and end of the rep).
 * The figure moves between them for two reps when asked to, then rests.
 *
 *   window.liftSketch.kindOf('Barbell Back Squat')   -> 'squat' (or null for lifts without a sketch)
 *   window.liftSketch.svg('squat')                   -> SVG string, resting at the start pose
 *   window.liftSketch.play(element)                  -> perform two reps (does nothing when the
 *                                                       visitor has asked for reduced motion)
 *   window.liftSketch.wire(container)                -> play on hover and focus of [data-lift-play]
 *                                                       rows, and once when they scroll into view
 *
 * Style rules are in docs/STYLE.md ("Sketches and motion").
 * @version 1.0.0
 */
(function () {
    'use strict';

    const REP_SECONDS = 2.2;
    const REPS = 2;
    // Ease in and out of each end of the rep, like a controlled lift.
    const SPLINE = '0.45 0 0.55 1';

    /**
     * Joints for the two ends of each rep, in a 48 x 56 box (y from -8 to 48, floor at 45).
     * The figure faces right. plate: radius of the weight drawn at the hand.
     * props: fixed lines (bench, pull-up bar). Limb lengths match between the two poses.
     */
    const LIFTS = {
        squat: {
            label: 'Squat',
            plate: 4,
            plateAt: [[24, 10], [26, 25.5]],
            a: { ankle: [24, 45], knee: [25, 34], hip: [24, 23], shoulder: [25, 10], head: [25.5, 4.5],
                 elbow: [27.5, 15], hand: [26, 10.5] },
            b: { ankle: [24, 45], knee: [31, 37], hip: [20, 36], shoulder: [27, 25.5], head: [29.5, 20.5],
                 elbow: [29.5, 30.5], hand: [28, 26] },
        },
        deadlift: {
            label: 'Deadlift',
            plate: 5,
            a: { ankle: [24, 45], knee: [28, 35], hip: [18, 31], shoulder: [29, 24], head: [33.5, 21],
                 elbow: [28.5, 31.5], hand: [28, 39.5] },
            b: { ankle: [24, 45], knee: [24.5, 34], hip: [24, 23], shoulder: [24.5, 10], head: [25, 4.5],
                 elbow: [25.5, 17], hand: [26, 24] },
        },
        bench: {
            label: 'Bench press',
            plate: 4.5,
            props: ['M7 34.5H35', 'M11 34.5V45', 'M31 34.5V45'],
            a: { ankle: [39, 45], knee: [36, 34], hip: [29, 32], shoulder: [16, 31.5], head: [10.5, 30.5],
                 elbow: [21, 35], hand: [18, 28] },
            b: { ankle: [39, 45], knee: [36, 34], hip: [29, 32], shoulder: [16, 31.5], head: [10.5, 30.5],
                 elbow: [16.5, 24.5], hand: [17, 17.5] },
        },
        press: {
            label: 'Overhead press',
            plate: 3.5,
            a: { ankle: [24, 45], knee: [24.5, 34], hip: [24, 23], shoulder: [24.5, 10], head: [24, 4.5],
                 elbow: [27.5, 16], hand: [28, 9] },
            b: { ankle: [24, 45], knee: [24.5, 34], hip: [24, 23], shoulder: [24.5, 10], head: [23.5, 4.5],
                 elbow: [25.5, 3], hand: [25, -4] },
        },
        row: {
            label: 'Row',
            plate: 4.5,
            a: { ankle: [24, 45], knee: [27, 35], hip: [18, 29], shoulder: [30, 23], head: [34.5, 20.5],
                 elbow: [30, 30], hand: [30, 37] },
            b: { ankle: [24, 45], knee: [27, 35], hip: [18, 29], shoulder: [30, 23], head: [34.5, 20.5],
                 elbow: [23.5, 20.5], hand: [26, 27.5] },
        },
        pullup: {
            label: 'Pull-up',
            plate: 0,
            floor: false,
            props: ['M17 0H31'],
            a: { ankle: [22, 45], knee: [26, 37], hip: [24, 27], shoulder: [24, 14], head: [26, 9],
                 elbow: [24, 7], hand: [24, 0] },
            b: { ankle: [20.5, 35.5], knee: [24.5, 27.5], hip: [22.5, 17.5], shoulder: [22.5, 4.5], head: [24.5, -3.5],
                 elbow: [28.5, 5.5], hand: [24, 0] },
        },
    };

    /** Which sketch fits an exercise name. Order matters: "squat" would also match nothing else here. */
    const MATCHERS = [
        ['bench', /\bbench\b/],
        ['deadlift', /dead\s?lift|\brdl\b/],
        ['squat', /\bsquats?\b/],
        ['press', /overhead press|\bohp\b|military press|shoulder press|strict press|push press/],
        ['pullup', /pull[\s-]?ups?\b|chin[\s-]?ups?\b/],
        ['row', /\brows?\b/],
    ];

    function kindOf(name) {
        const lower = String(name || '').toLowerCase();
        const hit = MATCHERS.find(([, re]) => re.test(lower));
        return hit ? hit[0] : null;
    }

    const pts = list => list.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('');

    /** An attribute that rests at `from` and moves to `to` and back for each rep. */
    function anim(attr, from, to) {
        if (String(from) === String(to)) return '';
        return `<animate attributeName="${attr}" values="${from};${to};${from}" keyTimes="0;0.5;1"
                 calcMode="spline" keySplines="${SPLINE};${SPLINE}" dur="${REP_SECONDS}s"
                 repeatCount="${REPS}" begin="indefinite" fill="remove"/>`;
    }

    function limb(a, b) {
        return `<path d="${pts(a)}">${anim('d', pts(a), pts(b))}</path>`;
    }

    function circle(cls, r, a, b) {
        return `<circle class="${cls}" r="${r}" cx="${a[0]}" cy="${a[1]}">${anim('cx', a[0], b[0])}${anim('cy', a[1], b[1])}</circle>`;
    }

    function svg(kind, opts = {}) {
        const lift = LIFTS[kind];
        if (!lift) return '';
        const { a, b } = lift;
        const foot = j => [j.ankle, [j.ankle[0] + 4.5, j.ankle[1]]];
        const plateA = (lift.plateAt && lift.plateAt[0]) || a.hand;
        const plateB = (lift.plateAt && lift.plateAt[1]) || b.hand;
        const label = opts.label || `${lift.label}, sketched`;
        return `
          <svg class="lift-sketch lift-sketch-${kind}" viewBox="0 -8 48 56" role="img" aria-label="${label}" data-lift="${kind}">
            ${lift.floor === false ? '' : '<path class="ls-floor" d="M4 46.5H44"/>'}
            ${(lift.props || []).map(d => `<path class="ls-prop" d="${d}"/>`).join('')}
            <g class="ls-body">
              ${limb([...foot(a).reverse(), a.knee, a.hip], [...foot(b).reverse(), b.knee, b.hip])}
              ${limb([a.hip, a.shoulder], [b.hip, b.shoulder])}
              ${limb([a.shoulder, a.elbow, a.hand], [b.shoulder, b.elbow, b.hand])}
              ${circle('ls-head', 3.4, a.head, b.head)}
            </g>
            ${lift.plate ? circle('ls-plate', lift.plate, plateA, plateB) + circle('ls-hub', 0.9, plateA, plateB) : ''}
          </svg>`;
    }

    const calm = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /** Perform the reps. A figure already moving is left to finish. */
    function play(el) {
        const figure = el && (el.matches && el.matches('svg.lift-sketch') ? el : el.querySelector && el.querySelector('svg.lift-sketch'));
        if (!figure || calm()) return false;
        const until = Number(figure.dataset.busyUntil || 0);
        if (Date.now() < until) return false;
        figure.dataset.busyUntil = String(Date.now() + REP_SECONDS * REPS * 1000);
        figure.dataset.plays = String(Number(figure.dataset.plays || 0) + 1);
        figure.querySelectorAll('animate').forEach(node => { if (node.beginElement) node.beginElement(); });
        return true;
    }

    /** Rows marked data-lift-play perform on hover and focus, and once when first seen. */
    function wire(container) {
        if (!container) return;
        const rows = container.querySelectorAll('[data-lift-play]');
        rows.forEach(row => {
            row.addEventListener('pointerenter', () => play(row));
            row.addEventListener('focus', () => play(row));
        });
        if (!rows.length || calm() || !('IntersectionObserver' in window)) return;
        const seen = new IntersectionObserver(entries => {
            entries.forEach((entry, i) => {
                if (!entry.isIntersecting) return;
                seen.unobserve(entry.target);
                // One after another, so the page does not jump all at once.
                setTimeout(() => play(entry.target), 250 + i * 350);
            });
        }, { threshold: 0.6 });
        rows.forEach(row => seen.observe(row));
    }

    window.liftSketch = { kindOf, svg, play, wire, kinds: Object.keys(LIFTS) };
})();
