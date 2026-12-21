import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useEffect } from 'react';
import { call } from './api.js';
import { compileModel, solve, leversOf, describeCommitment, relaxedValue } from './solve.js';
import { verdictSummary, chainOf, valueText, leverVerb, relaxOf, sameRelax, days, parseDate } from './model.js';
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

function Verdict({ base, live, baseCanvas, liveCanvas, sample, chain }) {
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
      <h1 id="verdict-title" className="verdict-title" key={title}>{title}</h1>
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
      {s.notes.map((n) => <p key={n} className="verdict-note"><Icon name="info" /> {n}</p>)}
      {s.tone === 'success' && <p className="verdict-note">Mathematically feasible means the dates can all hold together. It is not a forecast that the work will be delivered on time.</p>}
    </section>
  );
}

/* ---------- proof ---------- */

function Proof({ v, proof, chain, active, onActive, info }) {
  const s = verdictSummary(v);
  return (
    <section className="block" aria-labelledby="proof-title">
      <h2 id="proof-title">Why it can’t hold</h2>
      <p className="block-intro">
        {s.state === 'conflict'
          ? <>Follow the steps in order. Each one is a commitment you can view; together they push {s.label} to {s.earliest}, {days(s.short)} past the promise.</>
          : <>Follow the steps in order. Each one is a commitment you can view; together they ask for {days(proof.deficitDays)} more than the calendar allows.</>}
        {' '}It is a minimal set: drop any one commitment and the rest can hold. It is not necessarily the smallest such set.
      </p>
      <ol className="proof">
        {proof.lines.map((l, i) => {
          const c = l.commitmentId ? info.get(l.commitmentId) : null;
          return (
            <li key={i} className={`${active === i + 1 ? 'on' : ''}${l.closing ? ' closing' : ''}`}
              onMouseEnter={() => onActive(i + 1)} onMouseLeave={() => onActive(null)}>
              <span className="num" aria-hidden="true">{i + 1}</span>
              <div className="proof-text">
                <span>{l.text}</span>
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

function Solutions({ options, g, info, relax, onSimulate }) {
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
                {out && <Lozenge tone={out.tone}><Icon name={out.tone === 'success' ? 'check' : 'warn'} /> {out.text}</Lozenge>}
              </div>
              {r && Object.entries(r).map(([cid, d]) => <ChangeLine key={cid} cid={cid} d={d} info={info} />)}
              <p className="solution-note">
                {o.type === 'MOVE_PROMISE' && (o.withinFlex ? 'The earliest date every other commitment allows, within the promise’s declared flexibility.' : `The earliest date every other commitment allows. This is beyond the promise’s declared flexibility${flex ? ` of ${days(flex)}` : ''}.`)}
                {o.type === 'SINGLE_LEVER' && (o.sufficient ? `Needs ${days(o.requiredDays)}, within the ${days(o.flex)} its owner declared negotiable.` : `The conflict needs ${days(o.requiredDays)} here, but its owner declared only ${days(o.flex)} negotiable. Shown at that limit.`)}
                {o.type === 'COMBINED' && (o.feasible ? `${days(o.days)} negotiated in total. ${o.label}.` : 'Even every declared flexibility together isn’t enough. Move the promise, or ask owners for more flexibility.')}
              </p>
              {r && <button type="button" className={`btn ${on ? 'selected' : 'subtle-btn'}`} aria-pressed={!!on} onClick={() => onSimulate(on ? {} : r)}>{on ? 'Simulating' : 'Simulate'}</button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Lever({ lever, c, value, beyond, onChange }) {
  const max = beyond ? Math.max(lever.flex, 30) : lever.flex;
  const over = value > lever.flex;
  const id = `lever-${lever.cid.replace(/[^a-zA-Z0-9]/g, '-')}`;
  let to = null;
  try { to = relaxedValue(c.raw, value); } catch { to = null; }
  const set = (n) => onChange(Math.max(0, Math.min(max, n)));
  return (
    <div className={`lever${over ? ' over' : ''}${value > 0 ? ' moved' : ''}`}>
      <div className="lever-head">
        <label htmlFor={id}>{lever.text}</label>
        <span className="lever-owner">{[c.source, c.team && `Owner: ${c.team}`].filter(Boolean).join('. ')}</span>
      </div>
      <div className="lever-values">
        <span>Current <strong>{valueText(c.kind, c.raw.value)}</strong></span>
        <span>Simulated <strong>{value === 0 ? 'unchanged' : to === null ? '—' : valueText(c.kind, to)}</strong></span>
      </div>
      <div className="lever-row">
        <span className="lever-verb" id={`${id}-verb`}>{leverVerb(c.kind, c.raw.value)}</span>
        <button type="button" className="btn icon-btn" onClick={() => set(value - 1)} disabled={value <= 0} aria-label={`One day less (${lever.text})`}><Icon name="minus" /></button>
        <input id={id} type="range" min={0} max={max} step={1} value={value} aria-describedby={`${id}-verb ${id}-limit`}
          onChange={(e) => set(Number(e.target.value))}
          aria-valuetext={`${days(value)}; up to ${days(lever.flex)} negotiable`} />
        <button type="button" className="btn icon-btn" onClick={() => set(value + 1)} disabled={value >= max} aria-label={`One day more (${lever.text})`}><Icon name="plus" /></button>
        <output htmlFor={id} className="lever-out">{days(value)}</output>
      </div>
      <p className="lever-limit" id={`${id}-limit`}>{over ? <><Icon name="warn" /> {days(value - lever.flex)} beyond the {days(lever.flex)} its owner declared negotiable</> : `Valid range 0 to ${days(lever.flex)}, as its owner declared.`}</p>
    </div>
  );
}

/* ---------- commitments ---------- */

const STATUS = { CONFIRMED: ['Confirmed', 'success'], UNCONFIRMED: ['Unconfirmed', 'warning'], DISMISSED: ['Dismissed', 'neutral'], SOURCE_DELETED: ['Source deleted', 'neutral'] };

function Commitments({ model, info }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <caption className="sr-only">Commitments in this analysis that you can view</caption>
        <thead><tr><th scope="col">Commitment</th><th scope="col">Source</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col">Flexibility</th></tr></thead>
        <tbody>
          {model.commitments.map((c) => {
            const x = info.get(c.id);
            const [st, tone] = STATUS[c.status] ?? [c.status, 'neutral'];
            return (
              <tr key={c.id}>
                <td>{x?.text ?? c.label ?? c.id}{c.promise && <> <Lozenge tone="info">Promise</Lozenge></>}</td>
                <td>{c.source?.label ?? '—'}</td>
                <td>{c.owner?.team ?? c.owner?.name ?? '—'}</td>
                <td><Lozenge tone={tone}>{st}</Lozenge></td>
                <td>{c.strength === 'NEGOTIABLE' ? `Up to ${days(c.flex ?? 0)}` : 'Fixed'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- page ---------- */

export default function ScopeView({ id, sample, onHome }) {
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

  const propose = async () => {
    setBusy(true);
    const r = await call('propose-relax', { scopeId: id, relax: Object.fromEntries(changed), idempotencyKey: idem.current });
    setBusy(false);
    setProposal(r);
  };

  const explore = (conflict || levers.length > 0) && (
    <section className="block explore" aria-labelledby="explore-title">
      <h2 id="explore-title">Explore changes</h2>
      <p className="block-intro">Simulations run in your browser on the commitments you can view. Nothing changes in Jira or Impasse until a proposal is approved by every owner involved.</p>
      {conflict && base.options?.length > 0 && <Solutions options={base.options} g={g} info={info} relax={relax} onSimulate={(r) => { setRelax(r); setReview(false); setProposal(null); }} />}
      <div className="adjust">
        <h3>Adjust commitments</h3>
        {levers.length === 0 && (
          <p className="subtle">None of the commitments you can view is marked negotiable, so there is nothing to adjust here. {conflict ? 'Moving the promise is still possible. ' : ''}Owners can mark their own commitments negotiable{sample ? '' : ' under Your commitments'}.</p>
        )}
        {levers.map((l) => (
          <Lever key={l.cid} lever={l} c={info.get(l.cid)} beyond={beyond} value={relax[l.cid] ?? 0}
            onChange={(d) => { setRelax((r) => ({ ...r, [l.cid]: d })); setReview(false); setProposal(null); }} />
        ))}
        {levers.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={beyond} onChange={(e) => { setBeyond(e.target.checked); if (!e.target.checked) setRelax((r) => Object.fromEntries(Object.entries(r).map(([k, d]) => [k, Math.min(d, levers.find((x) => x.cid === k)?.flex ?? d)]))); }} />
            <span>Allow changes beyond what owners declared negotiable</span>
          </label>
        )}
      </div>
    </section>
  );

  return (
    <main className="page wide">
      <TopBar onHome={onHome} crumbs={crumbs} />
      {sample && <p className="sample-note"><Icon name="info" /> This is sample data, solved in your browser. Nothing is read from or written to your site.</p>}

      <Verdict base={base.verdict} live={live} baseCanvas={base.canvas} liveCanvas={live?.canvas} sample={sample} chain={chain} />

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

      <div className={explore && (proof || !conflict) ? 'columns' : 'stack'}>
        <div>
          {proof
            ? <Proof v={v} proof={proof} chain={chain} active={active} onActive={setActive} info={info} />
            : (
              <section className="block" aria-labelledby="commit-title">
                <h2 id="commit-title">Commitments evaluated</h2>
                <p className="block-intro">{base.model.commitments.length} {base.model.commitments.length === 1 ? 'commitment' : 'commitments'} you can view, all satisfied together by the timeline above.</p>
                <Commitments model={base.model} info={info} />
              </section>
            )}
        </div>
        {explore || null}
      </div>

      {proof && (
        <details className="disclosure">
          <summary>All commitments in this analysis ({base.model.commitments.length})</summary>
          <Commitments model={base.model} info={info} />
        </details>
      )}

      {!sample && !moved && <OwnerPanel commitments={base.model.commitments} attention={base.attention} describe={(c) => describeCommitment(g, c)} onChanged={reload} />}

      <p className="footnote"><Icon name="info" /> {base.note}</p>
    </main>
  );
}
