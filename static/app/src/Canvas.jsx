import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { parseDate, labelDate, taskOf, days } from './model.js';

// Geometry. The gutter holds team and work-item names; it narrows on phones.
const gutterOf = (width) => (width < 560 ? 128 : 208);
const MONTH_Y = 16;   // month and year
const DAY_Y = 34;     // day numbers
const MARK_Y = 56;    // promised / earliest labels (a second line, when needed, sits 15 px lower)
const PLOT_BASE = 68; // first row starts here (pushed down by the second label line)
const ROW = 44;
const BAR = 16;
const BOTTOM = 30;    // room for the shortfall label

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const civil = (d) => new Date(d * 86400000);
const shortDate = (d) => labelDate(d).replace(/, \d{4}$/, ''); // "Mon, Feb 1"

/** The most rows drawn; the proof's work and the promise come first. */
export const MAX_ROWS = 60;

/**
 * x for the start of a day index (bars span whole days). Short plans get at least
 * 14 px a day (3 on phones); long ones shrink to fit and scroll sideways past that, so a plan of
 * years never draws thousands of ticks or a page-wide image.
 */
function scale(min, max, width) {
  const gutter = gutterOf(width);
  const span = Math.max(1, max - min);
  // On phones a plan of up to three months fits the width, so the promise is in view at once.
  const narrow = width < 560;
  const floor = span <= 60 ? (narrow ? 3 : 14) : span <= 180 ? (narrow ? 1.5 : 6) : span <= 730 ? 2 : 0.4;
  const tail = 24;
  const day = Math.max(floor, (width - gutter - tail) / span);
  return { gutter, day, contentWidth: Math.max(width, Math.ceil(gutter + span * day + tail)), x: (d) => gutter + (d - min) * day };
}

/** Days between day labels: the smallest step leaving about 34 px per label. */
const STEPS = [1, 2, 7, 14];
const stepFor = (day) => STEPS.find((k) => k * day >= 34) ?? null;

/** Cuts text to fit a width in px (about 7 px per character at 13 px). */
const fit = (text, px) => {
  const max = Math.max(4, Math.floor(px / 7));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

function Legend({ items }) {
  return (
    <ul className="legend" aria-label="Legend">
      {items.map((it) => (
        <li key={it.key}>
          <svg width="28" height="14" aria-hidden="true" className="legend-swatch">{it.swatch}</svg>
          {it.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * The Proof Canvas: work on a timeline at its earliest feasible dates, the promise
 * and the earliest feasible date, the shortfall or spare days between them, the
 * dependencies, and the proof's steps as numbered markers that mirror the proof list.
 * Everything drawn comes from canvasData(); nothing is drawn for an infeasible
 * graph that has no schedule.
 */
export default function Canvas({ canvas, proof, active, onActive, before }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const ref = useRef(null);
  const [width, setWidth] = useState(880);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const dated = useMemo(() => canvas.rows.filter((r) => r.start || r.finish), [canvas.rows]);
  const edgeByCid = useMemo(() => new Map(canvas.edges.map((e) => [e.cid, e])), [canvas.edges]);
  const proofTasks = useMemo(() => {
    const s = new Set();
    for (const l of proof?.lines ?? []) {
      const e = l.commitmentId ? edgeByCid.get(l.commitmentId) : null;
      for (const ev of e ? [e.from, e.to] : []) { const t = taskOf(ev); if (t) s.add(t); }
    }
    return s;
  }, [proof, edgeByCid]);
  const rows = useMemo(() => {
    if (dated.length <= MAX_ROWS) return dated;
    const first = new Set(proofTasks);
    const pm = taskOf(canvas.promise?.milestone ?? '');
    if (pm) first.add(pm);
    const keep = new Set(dated.filter((r) => first.has(r.id)).slice(0, MAX_ROWS).map((r) => r.id));
    for (const r of dated) { if (keep.size >= MAX_ROWS) break; keep.add(r.id); }
    return dated.filter((r) => keep.has(r.id));
  }, [dated, proofTasks, canvas.promise]);

  const layout = useMemo(() => {
    const ds = [];
    for (const r of rows) {
      if (r.start) ds.push(parseDate(r.start));
      if (r.finish) ds.push(parseDate(r.finish));
    }
    const p = canvas.promise;
    if (p?.promised) ds.push(parseDate(p.promised));
    if (p?.earliest) ds.push(parseDate(p.earliest));
    if (before) ds.push(parseDate(before));
    if (!ds.length) return null;
    const min = Math.min(...ds) - 2;
    const max = Math.max(...ds) + 3;
    return { min, max, ...scale(min, max, width) };
  }, [rows, canvas.promise, width, before]);

  if (!layout) {
    return (
      <div className="canvas-empty" ref={ref}>
        <strong>No timeline to draw.</strong>{' '}
        {canvas.schedule === 'none'
          ? 'The commitments contradict each other even without the promise, so no schedule exists to show. The proof lists the commitments that collide.'
          : 'None of the work in this analysis has dates yet.'}
      </div>
    );
  }

  const { min, max, day, x, contentWidth, gutter } = layout;
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]));
  // Promise and earliest feasible, needed first: their labels decide how tall the header is.
  const p = canvas.promise;
  const pD = p?.promised ? parseDate(p.promised) : null;
  const eD = p?.earliest ? parseDate(p.earliest) : null;
  // Event times are points on the day index, the same coordinates as the bar ends.
  const promisedX = pD !== null ? x(pD) : null;
  const earliestX = eD !== null ? x(eD) : null;
  const gap = p?.gapDays ?? null;

  // Marker labels: the left line's label reads leftwards, the right one rightwards.
  const marks = [];
  if (promisedX !== null) marks.push({ key: 'p', x: promisedX, text: `Promised ${shortDate(pD)}`, cls: 'promise' });
  if (earliestX !== null && gap !== 0) marks.push({ key: 'e', x: earliestX, text: `Earliest feasible ${shortDate(eD)}`, cls: 'earliest' });
  if (earliestX !== null && gap === 0 && marks.length) marks[0] = { ...marks[0], text: `Promised = earliest feasible ${shortDate(pD)}` };
  marks.sort((a, b) => a.x - b.x);
  /** @type {{key:string, x:number, text:string, cls:string, anchor:'start'|'end', tx:number, ty:number}[]} */
  const markLabels = marks.map((m, i) => {
    const w = m.text.length * 6.6;
    /** @type {'start'|'end'} */
    let anchor = marks.length > 1 && i === 0 ? 'end' : 'start';
    let tx = anchor === 'end' ? m.x - 6 : m.x + 6;
    if (anchor === 'end' && tx - w < gutter) { anchor = 'start'; tx = m.x + 6; }
    if (anchor === 'start' && tx + w > contentWidth - 4) { anchor = 'end'; tx = m.x - 6; }
    return { ...m, anchor, tx, ty: MARK_Y };
  });
  // Two labels reading the same way would overlap: the second gets its own line below.
  const twoLines = markLabels.length === 2 && markLabels[0].anchor === markLabels[1].anchor;
  if (twoLines) markLabels[1].ty = MARK_Y + 15;
  const PLOT = PLOT_BASE + (twoLines ? 15 : 0);
  const height = PLOT + rows.length * ROW + BOTTOM;
  const yOf = (i) => PLOT + i * ROW + ROW / 2;
  const bottom = height - BOTTOM + 4;

  /** Where an event sits: the start or finish edge of its bar. */
  const pointOf = (ev) => {
    const m = /^e:(.+):(s|f)$/.exec(ev ?? '');
    if (!m || !rowIndex.has(m[1])) return null;
    const r = rows[rowIndex.get(m[1])];
    const d = m[2] === 's' ? r.start ?? r.finish : r.finish ?? r.start;
    if (!d) return null;
    return { x: x(parseDate(d)), y: yOf(rowIndex.get(m[1])), task: m[1] };
  };

  // Dependencies between two different drawn tasks.
  const deps = canvas.edges
    .filter((e) => (e.kind === 'PRECEDENCE' || e.kind === 'MAX_GAP') && taskOf(e.from) && taskOf(e.to) && taskOf(e.from) !== taskOf(e.to))
    .map((e) => ({ e, a: pointOf(e.to), b: pointOf(e.from) }))
    .filter((d) => d.a && d.b);
  const steps = (proof?.lines ?? [])
    .map((l, i) => ({ n: i + 1, line: l, edge: l.commitmentId ? edgeByCid.get(l.commitmentId) : null }))
    .filter((s) => s.edge);
  const proofCids = new Set(steps.map((s) => s.edge.cid));

  // Axis.
  const step = stepFor(day);
  const months = [];
  for (let d = min; d <= max; d++) {
    const t = civil(d);
    if (t.getUTCDate() === 1 || d === min) months.push({ d, text: `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`, boundary: t.getUTCDate() === 1 });
  }
  // Drop the leading partial-month label when the next month label would collide with it.
  if (months.length > 1 && !months[0].boundary && x(months[1].d) - x(months[0].d) < 72) months.shift();
  const ticks = [];
  if (step) for (let d = min; d <= max; d++) if ((d - min) % step === 0) ticks.push(d);
  const weekends = [];
  if (day >= 8) for (let d = min; d <= max; d++) { const w = civil(d).getUTCDay(); if (w === 0 || w === 6) weekends.push(d); }

  const short = gap !== null && gap > 0 && promisedX !== null && earliestX !== null;
  const spare = gap !== null && gap < 0 && promisedX !== null && earliestX !== null;
  const beforeX = before ? x(parseDate(before)) : null;

  const placed = [];
  const summary = p && pD !== null
    ? short ? `Promised ${labelDate(pD)}; earliest feasible ${labelDate(eD)}; ${days(gap)} short.`
      : eD !== null ? `Promised ${labelDate(pD)}; earliest feasible ${labelDate(eD)}${spare ? `; ${days(-gap)} to spare` : ''}.`
        : `Promised ${labelDate(pD)}.`
    : 'Timeline of the commitments.';

  const legend = [
    promisedX !== null && { key: 'p', text: 'Promised date', swatch: <line x1="14" x2="14" y1="0" y2="14" className="lg-promise" /> },
    earliestX !== null && gap !== 0 && { key: 'e', text: 'Earliest feasible date', swatch: <line x1="14" x2="14" y1="0" y2="14" className="lg-earliest" /> },
    short && { key: 's', text: 'Shortfall', swatch: <rect x="2" y="1" width="24" height="12" fill={`url(#hatch-${uid})`} className="lg-short" /> },
    spare && { key: 'sp', text: 'Spare days', swatch: <rect x="2" y="1" width="24" height="12" className="lg-spare" /> },
    proofTasks.size > 0 && { key: 'c', text: 'Work in the conflict', swatch: <><rect x="2" y="3" width="24" height="8" rx="2" className="lg-crit" /><rect x="2" y="3" width="24" height="8" rx="2" fill={`url(#stripes-${uid})`} /></> },
    { key: 'w', text: proofTasks.size ? 'Other work' : 'Work', swatch: <rect x="2" y="3" width="24" height="8" rx="2" className="lg-bar" /> },
    deps.length > 0 && { key: 'd', text: 'Dependency', swatch: <path d="M2 7 H22" className="lg-dep" markerEnd={`url(#arrow-${uid})`} /> },
    steps.length > 0 && { key: 'n', text: 'Proof step (see the proof)', swatch: <><circle cx="14" cy="7" r="6" className="lg-step" /><text x="14" y="10" textAnchor="middle" className="lg-step-n">1</text></> },
  ].filter(Boolean);

  return (
    <figure className="canvas-wrap">
      {/* Scrolls sideways when the plan is long, so it has to be reachable by keyboard. */}
      <div className="canvas" ref={ref} tabIndex={0} role="region" aria-label="Timeline (scrolls sideways)">
        <svg width={contentWidth} height={height} role="group" aria-label={`Timeline. ${summary}`}>
          <defs>
            <pattern id={`hatch-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" className="hatch-bg" />
              <line x1="0" y1="0" x2="0" y2="6" className="hatch-line" />
            </pattern>
            <pattern id={`stripes-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
              <line x1="0" y1="0" x2="0" y2="6" className="stripe-line" />
            </pattern>
            <marker id={`arrow-${uid}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L8 4 L0 8 z" className="arrow-head" />
            </marker>
            <marker id={`arrowc-${uid}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L8 4 L0 8 z" className="arrow-head crit" />
            </marker>
          </defs>

          {/* axis */}
          <g className="axis" aria-hidden="true">
            <rect className="axis-bg" x={0} y={0} width={contentWidth} height={PLOT - 4} />
            {weekends.map((d) => <rect key={`w${d}`} className="weekend" x={x(d)} y={PLOT - 4} width={day} height={height - PLOT - BOTTOM + 8} />)}
            {months.map((m) => (
              <g key={`m${m.d}`}>
                {m.boundary && <line className="month-line" x1={x(m.d)} x2={x(m.d)} y1={4} y2={bottom} />}
                <text className="month-label" x={Math.max(x(m.d), gutter) + 6} y={MONTH_Y}>{m.text}</text>
              </g>
            ))}
            {ticks.map((d) => (
              <g key={`t${d}`}>
                <line className="tick" x1={x(d)} x2={x(d)} y1={DAY_Y + 6} y2={bottom} />
                <text className="tick-label" x={x(d) + 3} y={DAY_Y}>{step === 1 && day >= 30 ? `${labelDate(d).slice(0, 2)} ${civil(d).getUTCDate()}` : civil(d).getUTCDate()}</text>
              </g>
            ))}
            <line className="axis-rule" x1={0} x2={contentWidth} y1={PLOT - 4} y2={PLOT - 4} />
          </g>

          {/* gutter: team and work-item names */}
          <g className="gutter">
            <rect className="gutter-bg" x={0} y={PLOT - 4} width={gutter - 8} height={height - PLOT} />
            {rows.map((r, i) => {
              const newLane = i === 0 || rows[i - 1].lane !== r.lane;
              return (
                <g key={r.id}>
                  {i > 0 && newLane && <line className="lane-sep" x1={0} x2={contentWidth} y1={PLOT + i * ROW} y2={PLOT + i * ROW} />}
                  {newLane && r.lane && <text className="lane-name" x={12} y={yOf(i) - 5}>{fit(r.lane, gutter - 28)}</text>}
                  <text className={`task-name${proofTasks.has(r.id) ? ' crit' : ''}`} x={12} y={newLane && r.lane ? yOf(i) + 12 : yOf(i) + 4}>
                    {fit(r.label, gutter - 28)}<title>{r.lane ? `${r.lane}: ${r.label}` : r.label}</title>
                  </text>
                </g>
              );
            })}
          </g>

          {/* shortfall or spare days */}
          {short && (
            <g className="gap short">
              <rect x={promisedX} y={PLOT - 4} width={earliestX - promisedX} height={height - PLOT - BOTTOM + 8} fill={`url(#hatch-${uid})`} />
              <text x={(promisedX + earliestX) / 2} y={height - 10} textAnchor="middle">{days(gap)} short</text>
            </g>
          )}
          {spare && (
            <g className="gap spare">
              <rect x={earliestX} y={PLOT - 4} width={promisedX - earliestX} height={height - PLOT - BOTTOM + 8} />
              <text x={(promisedX + earliestX) / 2} y={height - 10} textAnchor="middle">{days(-gap)} to spare</text>
            </g>
          )}

          {/* dependencies (behind the bars) */}
          <g className="deps" aria-hidden="true">
            {deps.map(({ e, a, b }) => {
              const crit = proofCids.has(e.cid);
              const mx = Math.max(a.x, b.x) === a.x ? a.x + 10 : (a.x + b.x) / 2;
              return (
                <path key={e.cid} className={`dep${crit ? ' crit' : ''}`} markerEnd={`url(#${crit ? 'arrowc' : 'arrow'}-${uid})`}
                  d={`M${a.x} ${a.y} C${mx} ${a.y}, ${Math.min(mx, b.x - 2)} ${b.y}, ${b.x - 1} ${b.y + (b.y > a.y ? -BAR / 2 - 1 : BAR / 2 + 1)}`} />
              );
            })}
          </g>

          {/* bars */}
          {rows.map((r, i) => {
            const s = r.start ? parseDate(r.start) : parseDate(r.finish);
            const f = r.finish ? parseDate(r.finish) : s;
            const y = yOf(i);
            const crit = proofTasks.has(r.id);
            const title = `${r.label}: ${r.start === r.finish || !r.start ? labelDate(f) : `${labelDate(s)} to ${labelDate(f)}`}${crit ? ' (part of the conflict)' : ''}`;
            if (f === s) {
              const cx = x(s);
              return (
                <path key={r.id} className={`milestone${crit ? ' crit' : ''}`} d={`M${cx} ${y - 9} L${cx + 9} ${y} L${cx} ${y + 9} L${cx - 9} ${y} Z`}>
                  <title>{title}</title>
                </path>
              );
            }
            return (
              <g key={r.id}>
                <rect className={`bar${crit ? ' crit' : ''}`} x={x(s)} y={y - BAR / 2} width={Math.max(4, (f - s) * day)} height={BAR} rx={3}><title>{title}</title></rect>
                {crit && <rect className="bar-stripes" x={x(s)} y={y - BAR / 2} width={Math.max(4, (f - s) * day)} height={BAR} rx={3} fill={`url(#stripes-${uid})`} aria-hidden="true" />}
                {r.slackDays > 0 && (
                  <line className="slack" x1={x(f)} x2={x(f + r.slackDays)} y1={y} y2={y}>
                    <title>{`${days(r.slackDays)} of slack on its own (slack is not additive across work)`}</title>
                  </line>
                )}
              </g>
            );
          })}

          {/* the previous earliest date while simulating */}
          {beforeX !== null && beforeX !== earliestX && (
            <line className="before-line" x1={beforeX} x2={beforeX} y1={PLOT - 4} y2={bottom}><title>{`Before this simulation: earliest feasible ${labelDate(parseDate(before))}`}</title></line>
          )}

          {/* promise and earliest feasible */}
          {promisedX !== null && <line className="promise-line" x1={promisedX} x2={promisedX} y1={PLOT - 8} y2={bottom} />}
          {earliestX !== null && gap !== 0 && <line className="earliest-line" x1={earliestX} x2={earliestX} y1={PLOT - 8} y2={bottom} />}
          {markLabels.map((m) => (
            <text key={m.key} className={`mark-label ${m.cls}`} x={m.tx} y={m.ty} textAnchor={m.anchor}>{m.text}</text>
          ))}

          {/* proof steps */}
          {steps.map((s) => {
            const a = pointOf(s.edge.to);
            const b = pointOf(s.edge.from);
            const pts = [a, b].filter(Boolean);
            if (!pts.length) return null;
            const on = active === s.n;
            const [p1, p2] = pts.length === 2 ? pts : [pts[0], pts[0]];
            // The promise itself ("on or before ...") sits on the promise line.
            const onPromise = pts.length === 1 && s.edge.kind === 'DEADLINE' && promisedX !== null && p1.task === taskOf(p?.milestone ?? '');
            const mx = onPromise ? promisedX : (p1.x + p2.x) / 2;
            let my = (p1.y === p2.y ? p1.y - BAR / 2 - 10 : (p1.y + p2.y) / 2);
            while (placed.some((q) => Math.abs(q.x - mx) < 22 && Math.abs(q.y - my) < 22)) my -= 22;
            my = Math.max(PLOT + 8, my);
            placed.push({ x: mx, y: my });
            return (
              <g
                key={s.n} className={`step${on ? ' on' : ''}`} tabIndex={0} role="button" aria-pressed={on}
                aria-label={`Proof step ${s.n}: ${s.line.text}`}
                onMouseEnter={() => onActive(s.n)} onMouseLeave={() => onActive(null)} onFocus={() => onActive(s.n)} onBlur={() => onActive(null)}
                onClick={() => onActive(on ? null : s.n)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActive(on ? null : s.n); } }}
              >
                <circle cx={mx} cy={my} r={11} />
                <text x={mx} y={my + 4} textAnchor="middle">{s.n}</text>
                <title>{s.line.text}</title>
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption>
        <Legend items={legend} />
        {rows.length < dated.length && <p className="canvas-note">Showing {rows.length} of {dated.length} work items: the work in the proof and the promise first. Every commitment is listed below.</p>}
        <details className="disclosure inline">
          <summary>Timeline as a table</summary>
          <div className="table-scroll">
            <table className="data-table">
              <caption className="sr-only">Work items at their earliest feasible dates</caption>
              <thead><tr><th scope="col">Team</th><th scope="col">Work item</th><th scope="col">Earliest start</th><th scope="col">Earliest finish</th><th scope="col">In the conflict</th></tr></thead>
              <tbody>
                {dated.map((r) => (
                  <tr key={r.id}>
                    <td>{r.lane || '—'}</td><td>{r.label}</td>
                    <td>{r.start ? labelDate(parseDate(r.start)) : '—'}</td><td>{r.finish ? labelDate(parseDate(r.finish)) : '—'}</td>
                    <td>{proofTasks.has(r.id) ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figcaption>
    </figure>
  );
}
