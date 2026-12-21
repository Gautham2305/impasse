import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseDate, labelDate } from './solve.js';

// Lane and task names; narrower on phones so the timeline stays in view.
const gutterOf = (width) => (width < 520 ? 136 : 188);
const ROW = 48;
const AXIS = 40;
const BAR = 18;

const short = (d) => labelDate(d).replace(/, \d{4}$/, ''); // "Mon, Feb 1"

/** Cuts a task name to the gutter; the full name is in the element's title. */
const fit = (text, width) => {
  const max = width < 520 ? 18 : 26;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/**
 * x for the start of a day index (bars span whole days). Short plans get at least
 * 14 px a day; long ones shrink to fit and scroll sideways past that, so a plan of
 * years never draws thousands of day ticks or a page-wide image.
 */
function scale(min, max, width) {
  const gutter = gutterOf(width);
  const span = Math.max(1, max - min);
  const floor = span <= 60 ? 14 : span <= 180 ? 6 : span <= 730 ? 2 : 0.4;
  const tail = 120; // room after the last day for the "Earliest <date>" label
  const day = Math.max(floor, (width - gutter - tail) / span);
  return { day, contentWidth: Math.max(width, Math.ceil(gutter + span * day + tail)), x: (d) => gutter + (d - min) * day };
}

/** Days between axis labels: the smallest step that leaves about 64 px per label. */
const STEPS = [1, 2, 7, 14, 28, 91, 182, 365, 730, 1826];
const stepFor = (day) => STEPS.find((k) => k * day >= 64) ?? 3652;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Feb 2027" for coarse axes. */
const monthYear = (d) => {
  const t = new Date(d * 86400000);
  return `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
};

/** The most rows drawn; the proof's tasks and the promise come first. */
export const MAX_ROWS = 60;

/**
 * The Proof Canvas: lanes, task bars at their earliest provable dates, the
 * promise and the earliest provable date, the shaded gap, and the proof's
 * steps as numbered connectors that mirror the Proof Ledger.
 */
export default function Canvas({ canvas, proof, active, onActive }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(880);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const dated = useMemo(() => canvas.rows.filter((r) => r.start || r.finish), [canvas.rows]);
  const rows = useMemo(() => {
    if (dated.length <= MAX_ROWS) return dated;
    const first = new Set();
    for (const l of proof?.lines ?? []) {
      const e = canvas.edges.find((x) => x.cid === l.commitmentId);
      for (const ev of e ? [e.from, e.to] : []) { const m = /^e:(.+):/.exec(ev); if (m) first.add(m[1]); }
    }
    const pm = /^e:(.+):/.exec(canvas.promise?.milestone ?? '');
    if (pm) first.add(pm[1]);
    const keep = new Set(dated.filter((r) => first.has(r.id)).slice(0, MAX_ROWS).map((r) => r.id));
    for (const r of dated) { if (keep.size >= MAX_ROWS) break; keep.add(r.id); }
    return dated.filter((r) => keep.has(r.id));
  }, [dated, proof, canvas.edges, canvas.promise]);
  const layout = useMemo(() => {
    const ds = [];
    for (const r of rows) {
      if (r.start) ds.push(parseDate(r.start));
      if (r.finish) ds.push(parseDate(r.finish));
    }
    if (canvas.promise?.promised) ds.push(parseDate(canvas.promise.promised));
    if (canvas.promise?.earliest) ds.push(parseDate(canvas.promise.earliest));
    if (!ds.length) return null;
    const min = Math.min(...ds) - 2;
    const max = Math.max(...ds) + 3;
    return { min, max, ...scale(min, max, width) };
  }, [rows, canvas.promise, width]);

  if (!layout) {
    return (
      <div className="canvas-empty" ref={ref}>
        No dates to draw yet. {canvas.schedule === 'none' ? 'The commitments contradict each other even without the promise; see the proof below.' : ''}
      </div>
    );
  }

  const { min, max, day, x, contentWidth } = layout;
  const height = AXIS + rows.length * ROW + 16;
  /** @type {{x:number, y:number}[]} proof markers already drawn */
  const placed = [];
  const rowIndex = new Map(rows.map((r, i) => [r.id, i]));
  const yOf = (i) => AXIS + i * ROW + ROW / 2;

  // Where an event sits on the canvas: task start / finish edge of its bar.
  const pointOf = (ev) => {
    const m = /^e:(.+):(s|f)$/.exec(ev ?? '');
    if (!m || !rowIndex.has(m[1])) return null;
    const r = rows[rowIndex.get(m[1])];
    const d = m[2] === 's' ? r.start : r.finish;
    if (!d) return null;
    return { x: m[2] === 's' ? x(parseDate(d)) : x(parseDate(d)) + (r.start === r.finish ? 0 : 0), y: yOf(rowIndex.get(m[1])) };
  };

  const edgeByCid = new Map(canvas.edges.map((e) => [e.cid, e]));
  const steps = (proof?.lines ?? [])
    .map((l, i) => ({ n: i + 1, line: l, edge: l.commitmentId ? edgeByCid.get(l.commitmentId) : null }))
    .filter((s) => s.edge);
  const proofTasks = new Set();
  for (const s of steps) for (const ev of [s.edge.from, s.edge.to]) { const m = /^e:(.+):/.exec(ev); if (m) proofTasks.add(m[1]); }

  const labelEvery = stepFor(day);
  const shadeWeekends = day >= 8;
  const days = [];
  for (let d = min; d <= max; d++) {
    const wd = labelDate(d).slice(0, 3);
    if ((d - min) % labelEvery === 0 || (shadeWeekends && (wd === 'Sat' || wd === 'Sun'))) days.push(d);
  }
  const tickText = (d) => (labelEvery === 1 ? `${labelDate(d).slice(0, 3)} ${labelDate(d).split(' ')[2].replace(',', '')}` : labelEvery >= 28 ? monthYear(d) : short(d));
  const p = canvas.promise;
  const promisedX = p?.promised ? x(parseDate(p.promised)) : null;
  const earliestX = p?.earliest ? x(parseDate(p.earliest)) : null;
  const gap = p && p.gapDays > 0 && promisedX !== null && earliestX !== null;

  const summary = p
    ? gap
      ? `Promised ${labelDate(parseDate(p.promised))}; earliest provable ${labelDate(parseDate(p.earliest))}; ${p.gapDays} day gap.`
      : `Promised ${labelDate(parseDate(p.promised))}; it can hold.`
    : 'Timeline of the commitments.';

  return (
    // Scrolls sideways when the plan is long, so it has to be reachable by keyboard.
    <div className="canvas" ref={ref} tabIndex={0} role="region" aria-label="Timeline">
      <svg width={contentWidth} height={height} role="img" aria-label={`Proof Canvas. ${summary}`}>
        <g className="axis">
          {days.map((d) => {
            const wd = labelDate(d).slice(0, 3);
            const labelled = (d - min) % labelEvery === 0;
            return (
              <g key={d}>
                {shadeWeekends && (wd === 'Sat' || wd === 'Sun') && <rect className="weekend" x={x(d)} y={AXIS - 6} width={day} height={height - AXIS} />}
                {labelled && <line className="tick" x1={x(d)} x2={x(d)} y1={AXIS - 6} y2={height - 8} />}
                {labelled && <text className="tick-label" x={x(d) + 4} y={AXIS - 14}>{tickText(d)}</text>}
              </g>
            );
          })}
        </g>

        {rows.map((r, i) => (
          <g key={r.id} className="lane">
            {i > 0 && rows[i - 1].lane !== r.lane && <line className="lane-sep" x1={0} x2={contentWidth} y1={AXIS + i * ROW} y2={AXIS + i * ROW} />}
            <text className="lane-name" x={12} y={yOf(i) - 4}>{r.lane || ' '}</text>
            <text className="task-name" x={12} y={yOf(i) + 12}>{fit(r.label, width)}<title>{r.label}</title></text>
          </g>
        ))}

        {gap && (
          <g className="gap">
            <rect x={promisedX} y={AXIS - 6} width={earliestX - promisedX} height={height - AXIS} />
            <text x={(promisedX + earliestX) / 2} y={height - 14} textAnchor="middle">{p.gapDays} {p.gapDays === 1 ? 'day' : 'days'}</text>
          </g>
        )}

        {rows.map((r, i) => {
          const s = r.start ? parseDate(r.start) : parseDate(r.finish);
          const f = r.finish ? parseDate(r.finish) : s;
          const y = yOf(i);
          const inProof = proofTasks.has(r.id);
          if (f === s) {
            const cx = x(s);
            return <path key={r.id} className={`milestone${inProof ? ' in-proof' : ''}`} d={`M${cx} ${y - 9} L${cx + 9} ${y} L${cx} ${y + 9} L${cx - 9} ${y} Z`} />;
          }
          return (
            <g key={r.id}>
              <rect className={`bar${inProof ? ' in-proof' : ''}`} x={x(s)} y={y - BAR / 2} width={Math.max(4, (f - s) * day)} height={BAR} rx={4} />
              {r.slackDays > 0 && (
                <line className="slack" x1={x(f)} x2={x(f + r.slackDays)} y1={y} y2={y}>
                  <title>{`${r.slackDays} days of slack (individual, not additive)`}</title>
                </line>
              )}
            </g>
          );
        })}

        {promisedX !== null && (
          <g className="promise">
            <line x1={promisedX} x2={promisedX} y1={AXIS - 10} y2={height - 8} />
            <text x={promisedX - 6} y={AXIS - 0} textAnchor="end">Promised {short(parseDate(p.promised))}</text>
          </g>
        )}
        {gap && (
          <g className="earliest">
            <line x1={earliestX} x2={earliestX} y1={AXIS - 10} y2={height - 8} />
            <text x={earliestX + 6} y={AXIS - 0}>Earliest {short(parseDate(p.earliest))}</text>
          </g>
        )}

        {steps.map((s) => {
          const a = pointOf(s.edge.to);
          const b = pointOf(s.edge.from);
          const pts = [a, b].filter(Boolean);
          if (!pts.length) return null;
          const on = active === s.n;
          const [p1, p2] = pts.length === 2 ? pts : [pts[0], pts[0]];
          const mx = (p1.x + p2.x) / 2;
          let my = (p1.y + p2.y) / 2 - (p1.y === p2.y ? 14 : 0);
          // Steps that meet at one point (several rules on one milestone) stack upwards.
          while (placed.some((q) => Math.abs(q.x - mx) < 20 && Math.abs(q.y - my) < 20)) my -= 22;
          placed.push({ x: mx, y: my });
          return (
            <g
              key={s.n}
              className={`step${on ? ' on' : ''}`}
              onMouseEnter={() => onActive(s.n)}
              onMouseLeave={() => onActive(null)}
            >
              {pts.length === 2 && <path d={`M${p1.x} ${p1.y} C${p1.x} ${my}, ${p2.x} ${my}, ${p2.x} ${p2.y}`} />}
              <circle cx={mx} cy={my} r={10} />
              <text x={mx} y={my + 4} textAnchor="middle">{s.n}</text>
            </g>
          );
        })}
      </svg>
      {rows.length < dated.length && <p className="subtle canvas-note">Showing {rows.length} of {dated.length} items: the proof's items and the promise first. The full list is in the proof and the scope's commitments.</p>}
    </div>
  );
}
