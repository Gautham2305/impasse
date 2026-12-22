import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useEffect } from 'react';
import { call } from './api.js';
import { compileModel, solve, leversOf, describeCommitment, relaxedValue, commitmentRows } from './solve.js';
import { verdictSummary, chainOf, valueText, leverLabel, relaxOf, sameRelax, days, parseDate, shortDay, KIND_TEXT } from './model.js';
import { Banner, Icon, Lozenge, Skeleton, TopBar, useDelayed } from './ui.jsx';
import OwnerPanel from './Owner.jsx';
import Canvas from './Canvas.jsx';

/* ---------- verdict ---------- */

/** Earliest feasible as a day index, from the canvas (ISO dates). */
const earliestOf = (canvas) => (canvas?.promise?.earliest ? parseDate(canvas.promise.earliest) : null);

function Figures({ s }) {
  if (!s.promised) return null;
  return (
    <dl className="figures">
      <div><dt>Promised</dt><dd>{s.promised}</dd></div>
      <div><dt>Earliest feasible</dt><dd>{s.earliest ?? 'None'}</dd></div>
      {s.state === 'conflict' && <div className="fig-short"><dt>Shortfall</dt><dd>{days(s.short)}</dd></div>}
      {s.state === 'feasible' && <div className="fig-spare"><dt>Spare</dt><dd>{s.spare ? days(s.spare) : 'None'}</dd></div>}
    </dl>
  );
}

function Verdict({ base, live, baseCanvas, liveCanvas, sample, chain, onBack }) {
  const b = verdictSummary(base);
  const s = live ? verdictSummary(live) : b;
  let title = s.title;
  let sentence = s.sentence;
  let change = null;
  if (live) {
    const movedPromise = live.promise?.promised && base.promise?.promised && live.promise.promised !== base.promise.promised;
    if (s.state === 'feasible') {
      title = movedPromise ? `Feasible with the promise moved to ${live.promise.promised}` : 'Your original deadline is mathematically feasible';
    } else if (s.state === 'conflict') {
      title = `Still ${days(s.short)} short`;
    }
    const e0 = earliestOf(baseCanvas);
    const e1 = earliestOf(liveCanvas);
    if (e0 !== null && e1 !== null && e0 !== e1) change = e0 - e1;
  }
  return (
    <section className={`verdict ${s.tone}${live ? ' simulating' : ''}`} aria-labelledby="verdict-title" aria-live="polite">
      <div className="verdict-tags">
        <Lozenge tone={s.tone}><Icon name={s.tone === 'success' ? 'check' : 'warn'} /> {s.status}</Lozenge>
        {live && <Lozenge tone="discovery"><Icon name="flask" /> Simulation</Lozenge>}
        {sample && <Lozenge>Sample data</Lozenge>}
      </div>
      <h1 id="verdict-title" className="verdict-title" key={title} tabIndex={-1}>{title}</h1>
      <p className="verdict-sentence">{sentence}</p>
      {!live && chain.length > 1 && s.state === 'conflict' && (
        <p className="verdict-chain">The conflict runs through <span className="chain">{chain.map((c, i) => <React.Fragment key={c}>{i > 0 && <span className="chain-sep" aria-hidden="true"> → </span>}<span>{c}</span></React.Fragment>)}</span>.</p>
      )}
      <Figures s={s} />
      {live && (
        <p className="verdict-compare">
          Before this simulation: {b.state === 'conflict' ? `${b.earliest}, ${days(b.short)} short` : b.earliest ?? b.status}.
          {change !== null && change > 0 && ` ${days(change)} recovered.`}
          {change !== null && change < 0 && ` ${days(-change)} later.`}
        </p>
      )}
      {live && onBack && <div className="actions start tight"><button type="button" className="btn subtle-btn" onClick={onBack}>Back to the changes</button></div>}
      {s.notes.map((n) => <p key={n} className="verdict-note"><Icon name="info" /> {n}</p>)}
      {s.tone === 'success' && <p className="verdict-note">Mathematically feasible means the dates can all hold together. It is not a forecast that the work will be delivered on time.</p>}
    </section>
  );
}

/* ---------- proof ---------- */

/**
 * The recorded conflict's steps. When a simulation resolves it, the steps stay in place
 * (`resolvedBy`) with the simulated values marked, so the page keeps its shape.
 */
function Proof({ v, proof, active, onActive, info, resolvedBy = null }) {
  const s = verdictSummary(v);
  const simValue = (cid) => {
    const d = resolvedBy?.[cid];
    const c = d ? info.get(cid) : null;
    return c ? valueText(c.kind, relaxedValue(c.raw, d)) : null;
  };
  return (
    <section className={`block${resolvedBy ? ' resolved' : ''}`} aria-labelledby="proof-title">
      <h2 id="proof-title">{resolvedBy ? 'The conflict this simulation resolves' : 'Why it can’t hold'}</h2>
      {resolvedBy ? <p className="block-intro">These are the recorded commitments and dates, before the simulation. With the marked changes, every step can hold.</p> : <p className="block-intro">
        {s.state === 'conflict'
          ? <>Follow the steps in order. Each one is a commitment you can view; together they push {s.label} to {s.earliest}, {days(s.short)} past the promise.</>
          : <>Follow the steps in order. Each one is a commitment you can view; together they ask for {days(proof.deficitDays)} more than the calendar allows.</>}
        {' '}It is a minimal set: drop any one commitment and the rest can hold. It is not necessarily the smallest such set.
      </p>}
      <ol className="proof">
        {proof.lines.map((l, i) => {
          const c = l.commitmentId ? info.get(l.commitmentId) : null;
          const sim = l.commitmentId ? simValue(l.commitmentId) : null;
          return (
            <li key={i} className={`${active === i + 1 ? 'on' : ''}${l.closing ? ' closing' : ''}`}
              onMouseEnter={() => onActive(i + 1)} onMouseLeave={() => onActive(null)}>
              <span className="num" aria-hidden="true">{i + 1}</span>
              <div className="proof-text">
                <span>{l.text}</span>
                {sim && <span className="sim-value"><Lozenge tone="discovery"><Icon name="flask" /> Simulated</Lozenge> <strong>{sim}</strong> <span className="subtle">instead of {valueText(c.kind, c.raw.value)}</span></span>}
                <span className="proof-meta">
                  {c?.source && <span>{c.source}</span>}
                  {c?.team && <span>Owner: {c.team}</span>}
                  {!l.commitmentId && <span>Follows from the calendar</span>}
                  {l.unconfirmed && <Lozenge tone="warning">Unconfirmed reading</Lozenge>}
                  {c?.negotiable && <Lozenge tone="info">Negotiable</Lozenge>}
                </span>
              </div>
              <span className="bound">{l.closing ? (s.state === 'conflict' ? `${days(s.short)} short` : l.bound) : l.bound}</span>
            </li>
          );
        })}
      </ol>
      <details className="disclosure inline">
        <summary>Proof details</summary>
        <div className="proof-details">
          <p>The steps form a cycle in the constraint graph whose bounds add up to a contradiction of {days(proof.deficitDays)}: each step sets the earliest date in the right-hand column, and the last one cannot be met. When an agreement is accepted, its receipt carries a schedule that the independent verifier re-checks against every listed commitment whenever the receipt is checked.</p>
          {v.proofs.length > 1 && <p>{v.proofs.length - 1} more {v.proofs.length - 1 === 1 ? 'conflict was' : 'conflicts were'} found; others may exist. Resolving this one may not resolve them.</p>}
          <table className="data-table compact">
            <thead><tr><th scope="col">Step</th><th scope="col">Commitment id</th><th scope="col">Bound</th></tr></thead>
            <tbody>{proof.lines.map((l, i) => <tr key={i}><td>{i + 1}</td><td><code>{l.commitmentId ?? '(calendar)'}</code></td><td>{l.bound}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

/* ---------- changes ---------- */

/** One change in words: which commitment, who owns it, its value now and simulated. */
function ChangeLine({ cid, d, info }) {
  const c = info.get(cid);
  if (!c) return null;
  let to = null;
  try { to = relaxedValue(c.raw, d); } catch { to = null; }
  return (
    <div className="change">
      <span className="change-what">{c.source ?? c.text}{c.team ? <span className="change-owner"> · {c.team}</span> : null}</span>
      <span className="change-values"><span className="from">{valueText(c.kind, c.raw.value)}</span><span className="arrow" aria-label="becomes"> → </span><strong>{to === null ? '—' : valueText(c.kind, to)}</strong></span>
    </div>
  );
}

function outcomeOf(r) {
  if (!r) return null;
  const s = verdictSummary(r);
  if (s.state === 'feasible' || s.state === 'consistent') return { tone: 'success', text: 'Resolves the conflict' };
  if (s.state === 'conflict') return { tone: 'warning', text: `Still ${days(s.short)} short` };
  return { tone: 'warning', text: 'Doesn’t resolve the conflict' };
}

/** Where a running simulation stands, next to the control that started it. */
function SimResult({ live, onVerdict, onReset }) {
  const s = verdictSummary(live);
  const out = outcomeOf(live);
  return (
    <div className="sim-result">
      <p><Lozenge tone={out.tone}><Icon name={out.tone === 'success' ? 'check' : 'warn'} /> {s.status}</Lozenge> {s.earliest ? <>Earliest feasible <strong>{s.earliest}</strong></> : s.title}{s.state === 'conflict' ? `, still ${days(s.short)} short` : ''}</p>
      <div className="actions start tight">
        <button type="button" className="btn selected" onClick={onVerdict}>See updated verdict</button>
        <button type="button" className="btn subtle-btn" onClick={onReset}>Reset simulation</button>
      </div>
    </div>
  );
}

function Solutions({ options, g, info, relax, live, onSimulate, onVerdict, onReset }) {
  const rows = useMemo(() => options.map((o) => {
    const r = relaxOf(o);
    return { o, r, result: r ? solve(g, r) : null };
  }), [options, g]);
  return (
    <div className="solutions">
      <h3>Possible solutions</h3>
      <ul className="solution-list">
        {rows.map(({ o, r, result }, i) => {
          const out = outcomeOf(result);
          const on = r && sameRelax(r, relax);
          const flex = info.get(o.cid)?.flex;
          return (
            <li key={i} className={`solution${on ? ' on' : ''}`}>
              <div className="solution-head">
                <strong>
                  {o.type === 'MOVE_PROMISE' && 'Move the promised date'}
                  {o.type === 'SINGLE_LEVER' && 'Change one commitment'}
                  {o.type === 'COMBINED' && (o.feasible ? `Combine ${o.changes.length} changes` : 'Combine every declared change')}
                </strong>
                {on && live && <Lozenge tone="discovery"><Icon name="flask" /> Simulation active</Lozenge>}
                {out && <Lozenge tone={out.tone}><Icon name={out.tone === 'success' ? 'check' : 'warn'} /> {out.text}</Lozenge>}
              </div>
              {r && Object.entries(r).map(([cid, d]) => <ChangeLine key={cid} cid={cid} d={d} info={info} />)}
              <p className="solution-note">
                {o.type === 'MOVE_PROMISE' && (o.withinFlex ? 'The earliest date every other commitment allows, within the promise’s declared flexibility.' : `The earliest date every other commitment allows. This is beyond the promise’s declared flexibility${flex ? ` of ${days(flex)}` : ''}.`)}
                {o.type === 'SINGLE_LEVER' && (o.sufficient ? `Needs ${days(o.requiredDays)}, within the ${days(o.flex)} its owner declared negotiable.` : `The conflict needs ${days(o.requiredDays)} here, but its owner declared only ${days(o.flex)} negotiable. Shown at that limit.`)}
                {o.type === 'COMBINED' && (o.feasible ? `${days(o.days)} negotiated in total. ${o.label}.` : 'Even every declared flexibility together isn’t enough. Move the promise, or ask owners for more flexibility.')}
              </p>
              {r && (on && live ? <SimResult live={live} onVerdict={onVerdict} onReset={onReset} /> : <button type="button" className="btn subtle-btn" onClick={() => onSimulate(r)}>Simulate</button>)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Lever({ lever, c, events, value, beyond, onChange }) {
  const max = beyond ? Math.max(lever.flex, 30) : lever.flex;
  const over = value > lever.flex;
  const id = `lever-${lever.cid.replace(/[^a-zA-Z0-9]/g, '-')}`;
  const { title, about } = leverLabel(c.raw, events);
  const names = about.map((a) => a.name).join(' → ');
  const what = names ? `${title}: ${names}` : lever.text;
  let to = null;
  try { to = relaxedValue(c.raw, value); } catch { to = null; }
  const set = (n) => onChange(Math.max(0, Math.min(max, n)));
  return (
    <div className={`lever${over ? ' over' : ''}${value > 0 ? ' moved' : ''}`}>
      <div className="lever-head">
        <label htmlFor={id}>{title}</label>
        <span className="lever-about">{names || lever.text}</span>
        <span className="lever-owner">{[about.map((a) => a.key).filter(Boolean).join(' → '), c.team && `Owner: ${c.team}`].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="lever-row">
        <button type="button" className="btn icon-btn" onClick={() => set(value - 1)} disabled={value <= 0} aria-label={`One day less (${what})`}><Icon name="minus" /></button>
        <input id={id} type="range" min={0} max={max} step={1} value={value} aria-label={what} aria-describedby={`${id}-values ${id}-limit`}
          onChange={(e) => set(Number(e.target.value))}
          aria-valuetext={`Changed by ${days(value)}; owner allows up to ${days(lever.flex)}`} />
        <button type="button" className="btn icon-btn" onClick={() => set(value + 1)} disabled={value >= max} aria-label={`One day more (${what})`}><Icon name="plus" /></button>
        <output htmlFor={id} className="lever-out">{value === 0 ? 'No change' : `By ${days(value)}`}</output>
      </div>
      <div className="lever-values" id={`${id}-values`}>
        <span>Now: <strong>{valueText(c.kind, c.raw.value)}</strong></span>
        {value > 0 && <span>In this simulation: <strong>{to === null ? '—' : valueText(c.kind, to)}</strong></span>}
      </div>
      <p className="lever-limit" id={`${id}-limit`}>{over ? <><Icon name="warn" /> {days(value - lever.flex)} more than the {days(lever.flex)} the owner allows</> : `Owner allows up to ${days(lever.flex)}.`}</p>
    </div>
  );
}

/* ---------- commitments ---------- */

const STATUS = { CONFIRMED: ['Confirmed', 'success'], UNCONFIRMED: ['Unconfirmed', 'warning'], DISMISSED: ['Dismissed', 'neutral'], SOURCE_DELETED: ['Source deleted', 'neutral'] };

const SOURCE_TYPE = { 'jira-field': 'Jira field', 'jira-status': 'Jira status', 'jira-link': 'Jira link', 'confluence-macro': 'Confluence macro', text: 'Confluence page text' };

/** Every commitment with the value in force: recorded, or simulated beside the recorded one. */
function Commitments({ rows }) {
  const simulating = rows.some((r) => r.simulated);
  return (
    <div className="table-scroll">
      <table className="data-table commitments">
        <caption className="sr-only">Commitments in this analysis that you can view{simulating ? ', with simulated values marked' : ''}</caption>
        <thead><tr><th scope="col">Commitment</th><th scope="col">{simulating ? 'Value used' : 'Value'}</th><th scope="col">Owner</th><th scope="col">Flexibility</th><th scope="col">Status</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const [st, tone] = STATUS[r.status] ?? [r.status, 'neutral'];
            return (
              <tr key={r.id} className={r.simulated ? 'simulated' : ''}>
                <th scope="row">
                  <span className="clamp" title={r.simulated?.text ?? r.text}>{r.simulated?.text ?? r.text}</span>
                  {r.promise && <Lozenge tone="info">Promise</Lozenge>}
                  <details className="row-details">
                    <summary>Source and details</summary>
                    <dl>
                      {r.simulated && <div><dt>Recorded as</dt><dd>{r.text}</dd></div>}
                      <div><dt>Source</dt><dd>{r.source ?? 'Not recorded'}{SOURCE_TYPE[r.sourceType] ? ` (${SOURCE_TYPE[r.sourceType]})` : ''}</dd></div>
                      <div><dt>Commitment id</dt><dd><code>{r.id}</code></dd></div>
                    </dl>
                  </details>
                </th>
                <td className="value">
                  <span className="value-kind">{KIND_TEXT[r.kind] ?? r.kind}</span>
                  {r.simulated
                    ? <><strong>{r.simulated.value}</strong><Lozenge tone="discovery"><Icon name="flask" /> Simulated</Lozenge><span className="recorded">Recorded: {r.value}</span></>
                    : <span>{r.value}</span>}
                </td>
                <td>{r.owner ?? '—'}</td>
                <td>{r.flex === null ? 'Fixed' : `Up to ${days(r.flex)}`}</td>
                <td><Lozenge tone={tone}>{st}</Lozenge></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- page ---------- */

/** Signed agreements already made in this analysis. Nothing is shown when there are none. */
function Agreements({ id, openReceipt }) {
  const [r, setR] = useState(/** @type {any} */ (null));
  const load = useCallback(async () => setR(await call('scope-receipts', { scopeId: id })), [id]);
  useEffect(() => { load(); }, [load]);
  if (!r || (r.ok && r.data.receipts.length === 0)) return null;
  return (
    <section className="block" aria-labelledby="agreements-title">
      <h2 id="agreements-title">Agreements</h2>
      {!r.ok && <Banner tone="error" title="Agreements couldn’t be loaded" actions={<button type="button" className="btn subtle-btn" onClick={load}>Try again</button>}>{r.summary}</Banner>}
      {r.ok && (
        <ul className="field-list">
          {r.data.receipts.map((/** @type {any} */ a) => (
            <li key={a.receiptId}>
              <span><Lozenge tone={a.valid ? 'success' : 'danger'}><Icon name={a.valid ? 'check' : 'warn'} /> {a.valid ? 'Valid' : 'Not valid'}</Lozenge> Accepted {shortDay(a.issuedAt)} (UTC){a.valid ? '' : `. ${a.statusLine}`}</span>
              <span><button type="button" className="btn subtle-btn" aria-label={`View receipt accepted ${shortDay(a.issuedAt)}`} onClick={() => openReceipt(a.receiptId)}>View receipt</button></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function ScopeView({ id, sample, onHome, openReceipt }) {
  const [state, setState] = useState(/** @type {any} */ ({ loading: true }));
  const [relax, setRelax] = useState(/** @type {Record<string, number>} */ ({}));
  const [beyond, setBeyond] = useState(false);
  const [active, setActive] = useState(/** @type {number|null} */ (null));
  const [review, setReview] = useState(false);
  const [proposal, setProposal] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(false);
  const idem = useRef(`ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

  const load = useCallback(async () => {
    const r = sample ? await call('sample-status') : await call('scope-full', { scopeId: id });
    setState(r.ok ? { data: r.data } : { error: r });
  }, [id, sample]);
  useEffect(() => { load(); }, [load]);

  const g = useMemo(() => (state.data?.model ? compileModel(state.data.model) : null), [state.data]);
  const levers = useMemo(() => (g ? leversOf(g) : []), [g]);
  /** Per commitment: what to call it, its owner team, kind, value and flexibility. */
  const info = useMemo(() => {
    const m = new Map();
    for (const c of state.data?.model?.commitments ?? []) {
      m.set(c.id, { raw: c, kind: c.kind, text: g ? describeCommitment(g, c) : c.label, source: c.source?.label ?? null, team: c.owner?.team ?? c.owner?.name ?? null, flex: c.flex ?? 0, negotiable: c.strength === 'NEGOTIABLE' });
    }
    return m;
  }, [state.data, g]);
  const moved = Object.values(relax).some((d) => d > 0);
  const live = useMemo(() => (g && moved ? solve(g, relax) : null), [g, relax, moved]);
  const rows = useMemo(() => (g ? commitmentRows(g, state.data.model.commitments, relax) : []), [g, state.data, relax]);
  const exploreRef = useRef(/** @type {HTMLElement|null} */ (null));
  /** Move the view and keyboard focus together, so the user can go to the verdict and back. */
  const goTo = (/** @type {HTMLElement|null|undefined} */ el) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start' });
  };
  const toVerdict = () => goTo(document.getElementById('verdict-title'));
  const adjustRef = useRef(/** @type {HTMLElement|null} */ (null));
  const showSkeleton = useDelayed(state.loading && !state.data);

  const reset = () => { setRelax({}); setReview(false); setProposal(null); };
  // After an owner action the recorded network changed: drop the simulation and re-read.
  const reload = useCallback(async () => {
    reset();
    idem.current = `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    await load();
  }, [load]);

  const crumbs = [sample ? 'Demo: Atlas launch' : state.data?.scope?.name ?? 'Analysis'];
  if (state.error) {
    return (
      <main className="page">
        <TopBar onHome={onHome} crumbs={['Analysis']} />
        <Banner tone="error" title={state.error.code === 'NOT_FOUND' ? 'This analysis isn’t available to you' : 'The analysis couldn’t be loaded'}
          actions={<button type="button" className="btn subtle-btn" onClick={() => { setState({ loading: true }); load(); }}>Try again</button>}>
          {state.error.code === 'NOT_FOUND' ? 'It may have been removed, or it includes a project or page you can’t open.' : state.error.summary}
        </Banner>
      </main>
    );
  }
  if (!state.data) return <main className="page"><TopBar onHome={onHome} crumbs={crumbs} />{showSkeleton && <Skeleton lines={8} label="Loading the analysis" />}</main>;

  const base = state.data;
  const v = live ?? base.verdict;
  const canvas = live ? live.canvas : base.canvas;
  const proof = v.proofs?.[0] ?? null;
  const baseProof = base.verdict.proofs?.[0] ?? null;
  const chain = chainOf(baseProof, base.canvas);
  const conflict = base.verdict.feasibility === 'IMPOSSIBLE';
  const liveOk = live && live.feasibility === 'HOLDS';
  const changed = Object.entries(relax).filter(([, d]) => d > 0);

  /** The change in play is one of the listed solutions, or else came from the sliders. */
  const fromOption = (base.options ?? []).some((o) => { const r = relaxOf(o); return r && sameRelax(r, relax); });
  const toChanges = () => goTo(fromOption ? exploreRef.current : adjustRef.current ?? exploreRef.current);

  const propose = async () => {
    setBusy(true);
    const r = await call('propose-relax', { scopeId: id, relax: Object.fromEntries(changed), idempotencyKey: idem.current });
    setBusy(false);
    setProposal(r);
  };

  const solutions = conflict && base.options?.length > 0 && (
    <section className="block explore" aria-labelledby="explore-title">
      <h2 id="explore-title" tabIndex={-1} ref={(el) => { exploreRef.current = el; }}>Explore changes</h2>
      <p className="block-intro">Simulations run in your browser on the commitments you can view. Nothing changes in Jira or Impasse until a proposal is approved by every owner involved.</p>
      <Solutions options={base.options} g={g} info={info} relax={relax} live={live} onVerdict={toVerdict} onReset={reset} onSimulate={(r) => { setRelax(r); setReview(false); setProposal(null); }} />
    </section>
  );
  // Full width under the proof and solutions: sliders need room, and a second long column would leave the first one blank.
  const adjust = (conflict || levers.length > 0) && (
    <section className="block adjust" aria-labelledby="adjust-title">
        <h2 id="adjust-title" tabIndex={-1} ref={(el) => { adjustRef.current = el; }}>Adjust commitments</h2>
        <p className="block-intro">{solutions ? 'Move a slider to try a change. The verdict and timeline update as you go.' : 'Simulations run in your browser on the commitments you can view. Nothing changes in Jira or Impasse until a proposal is approved by every owner involved.'}</p>
        {levers.length === 0 && (
          <p className="subtle">None of the commitments you can view is marked negotiable, so there is nothing to adjust here. {conflict ? 'Moving the promise is still possible. ' : ''}Owners can mark their own commitments negotiable{sample ? '' : ' under Your commitments'}.</p>
        )}
        <div className="levers">
        {levers.map((l) => (
          <Lever key={l.cid} lever={l} c={info.get(l.cid)} events={base.model.events} beyond={beyond} value={relax[l.cid] ?? 0}
            onChange={(d) => { setRelax((r) => ({ ...r, [l.cid]: d })); setReview(false); setProposal(null); }} />
        ))}
        </div>
        {levers.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={beyond} onChange={(e) => { setBeyond(e.target.checked); if (!e.target.checked) setRelax((r) => Object.fromEntries(Object.entries(r).map(([k, d]) => [k, Math.min(d, levers.find((x) => x.cid === k)?.flex ?? d)]))); }} />
            <span>Try more days than the owners allow</span>
          </label>
        )}
        {live && !fromOption && <SimResult live={live} onVerdict={toVerdict} onReset={reset} />}
    </section>
  );

  return (
    <main className="page wide">
      <TopBar onHome={onHome} crumbs={crumbs} />
      {sample && <p className="sample-note"><Icon name="info" /> This is sample data, solved in your browser. Nothing is read from or written to your site.</p>}

      <Verdict base={base.verdict} live={live} baseCanvas={base.canvas} liveCanvas={live?.canvas} sample={sample} chain={chain} onBack={adjust ? toChanges : undefined} />

      {moved && (
        <div className="sim-bar" role="region" aria-label="Simulation">
          <p><Icon name="flask" /> <strong>Simulation only.</strong> Nothing has changed. {changed.length} {changed.length === 1 ? 'commitment' : 'commitments'} adjusted{live ? `, re-solved in ${live.ms.toFixed(1)} ms` : ''}.</p>
          <div className="sim-actions">
            <button type="button" className="btn subtle-btn" onClick={reset}>Reset simulation</button>
            {!sample && <button type="button" className="btn primary" disabled={!liveOk} onClick={() => setReview(true)}>Review proposed changes</button>}
          </div>
          <ul className="sim-changes" aria-label="What this simulation changes">
            {changed.map(([cid, d]) => <li key={cid}><ChangeLine cid={cid} d={d} info={info} /></li>)}
          </ul>
          {sample && <p className="subtle">Proposals are turned off in the demo.</p>}
          {!sample && !liveOk && <p className="subtle">A proposal must resolve the conflict. Adjust further, or move the promise.</p>}
        </div>
      )}

      {review && !sample && (
        <section className="block review" aria-labelledby="review-title">
          <h2 id="review-title">Review proposed changes</h2>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th scope="col">Commitment</th><th scope="col">Owner</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead>
              <tbody>
                {changed.map(([cid, d]) => {
                  const c = info.get(cid);
                  let to = null;
                  try { to = relaxedValue(c.raw, d); } catch { to = null; }
                  return <tr key={cid}><td>{c.text}</td><td>{c.team ?? '—'}</td><td>{valueText(c.kind, c.raw.value)}</td><td><strong>{to === null ? '—' : valueText(c.kind, to)}</strong></td></tr>;
                })}
              </tbody>
            </table>
          </div>
          <p className="subtle">Sending creates a proposal. Every owner of a changed commitment must approve this exact revision before it is accepted. Acceptance re-checks every commitment, including ones you can’t view, so it can still be refused. Jira changes only if someone applies the accepted agreement.</p>
          {proposal ? (proposal.ok
            ? <Banner tone="success" title="Proposal sent">{proposal.data?.requiredApprovers?.length ? `Waiting for ${proposal.data.requiredApprovers.length} ${proposal.data.requiredApprovers.length === 1 ? 'approval' : 'approvals'}. Owners see it in their Impasse approvals and on the work items.` : 'No other approvals are needed. It can be accepted now.'}</Banner>
            : <Banner tone="error" title="The proposal wasn’t sent">{proposal.summary}</Banner>) : (
            <div className="actions start">
              <button type="button" className="btn primary" disabled={busy || !liveOk} onClick={propose}>{busy ? 'Sending…' : 'Send proposal for approval'}</button>
              <button type="button" className="btn subtle-btn" onClick={() => setReview(false)}>Back to simulation</button>
            </div>
          )}
        </section>
      )}

      <Canvas canvas={canvas} proof={proof} active={active} onActive={setActive} before={live ? base.canvas?.promise?.earliest : null} />

      {(proof || baseProof) ? (
        <div className={solutions ? 'columns' : 'stack'}>
          <div>
            {proof
              ? <Proof v={v} proof={proof} active={active} onActive={setActive} info={info} />
              : <Proof v={base.verdict} proof={baseProof} active={null} onActive={() => {}} info={info} resolvedBy={relax} />}
          </div>
          {solutions || null}
        </div>
      ) : solutions || null}
      {adjust || null}

      {proof ? (
        <details className="disclosure">
          <summary>All commitments in this analysis ({rows.length}){moved ? ', with simulated values' : ''}</summary>
          <Commitments rows={rows} />
        </details>
      ) : (
        <section className="block" aria-labelledby="commit-title">
          <div className="section-head tight">
            <h2 id="commit-title">Commitments evaluated</h2>
            {moved && <Lozenge tone="discovery"><Icon name="flask" /> Simulation, not recorded</Lozenge>}
          </div>
          <p className="block-intro">
            {moved
              ? <>With {changed.length === 1 ? 'the simulated value' : `the ${changed.length} simulated values`} marked below, the {rows.length} commitments you can view can all hold together, as the timeline shows. The recorded values {conflict ? 'can’t' : 'are unchanged'}{conflict ? ': they still conflict.' : '.'}</>
              : <>{rows.length} {rows.length === 1 ? 'commitment' : 'commitments'} you can view, all satisfied together by the timeline above.</>}
          </p>
          <Commitments rows={rows} />
        </section>
      )}

      {!sample && !moved && <Agreements id={id} openReceipt={openReceipt} />}
      {!sample && !moved && <OwnerPanel commitments={base.model.commitments} attention={base.attention} describe={(c) => describeCommitment(g, c)} onChanged={reload} />}

      {base.scope?.asOf && <p className="footnote"><Icon name="info" /> Status facts in this analysis, such as “not started”, were recorded for {base.scope.asOf.date} ({base.scope.asOf.basis}), the day it was created. They aren’t updated daily.</p>}
      <p className="footnote"><Icon name="info" /> {base.note}</p>
    </main>
  );
}
