import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call } from './api.js';
import { compileModel, solve, leversOf, describeCommitment } from './solve.js';
import OwnerPanel from './Owner.jsx';
import Unreadable from './Unreadable.jsx';
import Canvas from './Canvas.jsx';

/* ---------- small pieces ---------- */

function Mark() {
  return <span className="mark" aria-hidden="true">≤</span>;
}

function Lozenge({ tone = 'neutral', children }) {
  return <span className={`lozenge ${tone}`}>{children}</span>;
}

function Banner({ tone = 'info', children }) {
  return <div className={`banner ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

function Skeleton({ lines = 3 }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => <div key={i} className="sk-line" />)}
    </div>
  );
}

/** Shows a skeleton only if loading takes longer than 400 ms. */
function useDelayed(flag, ms = 400) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!flag) { setOn(false); return undefined; }
    const t = setTimeout(() => setOn(true), ms);
    return () => clearTimeout(t);
  }, [flag, ms]);
  return on;
}

const tone = (f) => (f === 'HOLDS' ? 'success' : f === 'IMPOSSIBLE' ? 'danger' : 'warning');

/* ---------- verdict ---------- */

function Verdict({ v, sample }) {
  const p = v.promise;
  return (
    <section className="verdict" aria-live="polite">
      <div className="verdict-row">
        <Lozenge tone={tone(v.feasibility)}>{v.feasibility === 'OUT_OF_RANGE' ? 'Out of range' : v.feasibility === 'HOLDS' ? 'Holds' : 'Impossible'}</Lozenge>
        {sample && <Lozenge>Sample</Lozenge>}
      </div>
      <h1 className="headline" key={v.headline}>{v.headline}</h1>
      {p && (
        <p className="promise-line">
          {p.milestoneLabel}: promised <strong>{p.promised}</strong>
          {p.earliestProvable && p.gapDays > 0 && <> · earliest provable <strong>{p.earliestProvable}</strong></>}
        </p>
      )}
      {v.disclaimer && <p className="subtle">{v.disclaimer}</p>}
      {v.dependsOnUnconfirmed?.length > 0 && <p className="subtle">Depends on {v.dependsOnUnconfirmed.length} unconfirmed reading{v.dependsOnUnconfirmed.length === 1 ? '' : 's'}.</p>}
      {v.missingSources?.length > 0 && <p className="subtle">{v.missingSources.length} source{v.missingSources.length === 1 ? '' : 's'} couldn't be read.</p>}
    </section>
  );
}

function ProofLedger({ proof, active, onActive }) {
  if (!proof) return null;
  return (
    <section className="panel">
      <h2>Why it can't hold</h2>
      <p className="subtle">A minimal proof: remove any one line and the rest can hold. Each step adds up to a {proof.deficitDays}-day contradiction.</p>
      <ol className="ledger">
        {proof.lines.map((l, i) => (
          <li
            key={i}
            className={`${active === i + 1 ? 'on' : ''}${l.closing ? ' closing' : ''}`}
            onMouseEnter={() => onActive(i + 1)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(i + 1)}
            onBlur={() => onActive(null)}
            tabIndex={0}
          >
            <span className="num">{i + 1}</span>
            <span className="text">{l.text}{l.unconfirmed && <Lozenge tone="warning">Unconfirmed</Lozenge>}</span>
            <span className="bound">{l.bound}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- levers ---------- */

function Lever({ lever, value, beyond, onChange }) {
  const max = beyond ? Math.max(lever.flex, 30) : lever.flex;
  const over = value > lever.flex;
  const key = (e) => {
    if (!e.shiftKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(max, value + 7)); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value - 7)); }
  };
  const id = `lever-${lever.cid}`;
  return (
    <div className={`lever${over ? ' over' : ''}`}>
      <label htmlFor={id}>{lever.text}</label>
      <div className="lever-row">
        <input
          id={id}
          type="range"
          min={0}
          max={max}
          step={1}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onKeyDown={key}
          aria-valuetext={`${value} ${value === 1 ? 'day' : 'days'} of ${lever.flex} negotiable`}
        />
        <output htmlFor={id}>{value === 0 ? 'Unchanged' : `${value} ${value === 1 ? 'day' : 'days'}`}</output>
      </div>
      <div className="lever-meta">
        {lever.source && <span>{lever.source}</span>}
        <span>{over ? `${value - lever.flex} beyond the declared ${lever.flex}` : `Up to ${lever.flex} negotiable`}</span>
      </div>
    </div>
  );
}

/* ---------- options ---------- */

function relaxOf(o) {
  if (o.type === 'MOVE_PROMISE') return { [o.cid]: o.days };
  if (o.type === 'SINGLE_LEVER' && o.sufficient) return { [o.cid]: o.requiredDays };
  if (o.type === 'COMBINED' && o.feasible) return Object.fromEntries(o.changes.map((c) => [c.cid, c.days]));
  return null;
}

function Options({ options, onApply }) {
  if (!options?.length) return null;
  return (
    <section className="panel">
      <h2>Ways out</h2>
      <ul className="options">
        {options.map((o, i) => {
          const r = relaxOf(o);
          return (
            <li key={i} className={r ? '' : 'muted'}>
              <div>
                <div className="option-title">
                  {o.type === 'MOVE_PROMISE' && <>Move the promise to {o.to}</>}
                  {o.type === 'SINGLE_LEVER' && <>{o.what}: {o.requiredDays} days{o.sufficient ? '' : ` (only ${o.flex} negotiable)`}</>}
                  {o.type === 'COMBINED' && <>{o.changes.map((c) => `${c.what} −${c.days}`).join(' · ')}</>}
                </div>
                <div className="subtle">{o.label}{o.type === 'MOVE_PROMISE' && !o.withinFlex ? ' · beyond the declared flexibility' : ''}</div>
              </div>
              {r && <button type="button" className="btn subtle-btn" onClick={() => onApply(r)}>Try it</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- scope view ---------- */

function ScopeView({ id, sample, onBack }) {
  const [state, setState] = useState(/** @type {any} */ ({ loading: true }));
  const [relax, setRelax] = useState({});
  const [beyond, setBeyond] = useState(false);
  const [active, setActive] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [busy, setBusy] = useState(false);
  const idem = useRef(`ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    let live = true;
    (async () => {
      const r = sample ? await call('sample-status') : await call('scope-full', { scopeId: id });
      if (live) setState(r.ok ? { data: r.data } : { error: r });
    })();
    return () => { live = false; };
  }, [id, sample]);

  const g = useMemo(() => (state.data?.model ? compileModel(state.data.model) : null), [state.data]);
  const levers = useMemo(() => (g ? leversOf(g) : []), [g]);
  const moved = Object.values(relax).some((d) => d > 0);
  const live = useMemo(() => (g && moved ? solve(g, relax) : null), [g, relax, moved]);
  const showSkeleton = useDelayed(state.loading);
  // After an owner action the recorded network changed: drop the what-if and re-read.
  const reload = useCallback(async () => {
    const r = await call('scope-full', { scopeId: id });
    setRelax({});
    setProposal(null);
    idem.current = `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    setState(r.ok ? { data: r.data } : { error: r });
  }, [id]);

  if (state.error) {
    return (
      <main className="page">
        <button type="button" className="link" onClick={onBack}>← Impasse</button>
        <Banner tone="error">{state.error.summary ?? 'Something went wrong.'}</Banner>
      </main>
    );
  }
  if (!state.data) return <main className="page">{showSkeleton && <Skeleton lines={6} />}</main>;

  const base = state.data;
  const v = live ?? base.verdict;
  const canvas = live ? live.canvas : base.canvas;
  const proof = v.proofs?.[0] ?? null;

  const propose = async () => {
    setBusy(true);
    const r = await call('propose-relax', { scopeId: id, relax, idempotencyKey: idem.current });
    setBusy(false);
    setProposal(r);
  };

  return (
    <main className="page">
      <nav className="crumbs"><button type="button" className="link" onClick={onBack}>← Impasse</button><span>{base.scope.name}</span></nav>
      <Verdict v={v} sample={sample} />
      <Banner>{base.note}</Banner>
      {moved && <p className="whatif">What-if. Nothing is recorded until you propose it.{live && <span className="subtle"> Re-solved in {live.ms.toFixed(1)} ms.</span>}</p>}

      <Canvas canvas={canvas} proof={proof} active={active} onActive={setActive} />

      {!sample && !moved && <OwnerPanel commitments={base.model.commitments} attention={base.attention} describe={(c) => describeCommitment(g, c)} onChanged={reload} />}

      <div className="columns">
        <div>
          <ProofLedger proof={proof} active={active} onActive={setActive} />
          {!moved && <Options options={base.options} onApply={(r) => setRelax(r)} />}
        </div>
        <section className="panel">
          <h2>Levers</h2>
          {levers.length === 0 && <p className="subtle">No negotiable commitments you can view in this scope.</p>}
          {levers.map((l) => (
            <Lever key={l.cid} lever={l} beyond={beyond} value={relax[l.cid] ?? 0} onChange={(d) => setRelax((r) => ({ ...r, [l.cid]: d }))} />
          ))}
          {levers.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={beyond} onChange={(e) => { setBeyond(e.target.checked); if (!e.target.checked) setRelax((r) => Object.fromEntries(Object.entries(r).map(([k, d]) => [k, Math.min(d, levers.find((l) => l.cid === k)?.flex ?? d)]))); }} />
              Allow going beyond declared flexibility
            </label>
          )}
          <div className="actions">
            {moved && <button type="button" className="btn subtle-btn" onClick={() => setRelax({})}>Reset</button>}
            {sample ? (
              <p className="subtle">This is a sample. Nothing is recorded.</p>
            ) : (
              <button type="button" className="btn primary" disabled={!moved || busy || v.feasibility !== 'HOLDS'} onClick={propose}>
                {busy ? 'Proposing…' : 'Propose these changes'}
              </button>
            )}
          </div>
          {proposal && (proposal.ok
            ? <Banner tone="success">Proposed. {proposal.data?.requiredApprovers?.length ? `Waiting for ${proposal.data.requiredApprovers.length} approval${proposal.data.requiredApprovers.length === 1 ? '' : 's'}.` : 'Ready to accept.'}</Banner>
            : <Banner tone="error">{proposal.summary}</Banner>)}
        </section>
      </div>
    </main>
  );
}

/* ---------- inbox ---------- */

/** Day counts as words (a negative lag is an overlap); dates stay as recorded. */
const amount = (v) => (typeof v !== 'number' ? String(v) : v < 0 ? `${-v}-day overlap` : `${v} ${v === 1 ? 'day' : 'days'}`);

function Inbox({ onBack, openReceipt }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState({});
  const load = useCallback(async () => {
    const r = await call('impasse-inbox');
    if (r.ok) setItems(r.data.items); else setError(r.summary);
  }, []);
  useEffect(() => { load(); }, [load]);
  const decide = async (it, decision) => {
    const r = await call('impasse-approve', { proposalId: it.proposalId, decision, bindingHash: decision === 'approve' ? it.bindingHash : undefined });
    setDone((d) => ({ ...d, [it.proposalId]: r }));
  };
  return (
    <main className="page">
      <nav className="crumbs"><button type="button" className="link" onClick={onBack}>← Impasse</button><span>Approvals</span></nav>
      <h1 className="headline small">Waiting for you</h1>
      {error && <Banner tone="error">{error}</Banner>}
      {!items && !error && <Skeleton />}
      {items?.length === 0 && <p className="empty">Nothing needs your approval.</p>}
      {items?.map((it) => {
        const r = done[it.proposalId];
        return (
          <article key={it.proposalId} className="panel approval">
            <h2>Proposal revision {it.revision}</h2>
            <ul className="changes">
              {it.changes.map((c, i) => <li key={i}>{c.op === 'edit' ? <><strong>{c.label}</strong>: {amount(c.from)} → {amount(c.value)}</> : <>New {c.kind.toLowerCase()} commitment: {String(c.value)}</>}</li>)}
            </ul>
            {it.includesChangesYouCannotView && <p className="subtle">Includes changes you can't view.</p>}
            <p className="subtle">{it.notice}</p>
            {it.canApprove === false && it.cannotApproveReason && <Banner tone="warning">{it.cannotApproveReason}</Banner>}
            {it.bindingCode && <p className="code">Binding code <strong>{it.bindingCode}</strong></p>}
            {r ? (
              <>
                <Banner tone={r.ok ? 'success' : 'error'}>{r.summary}</Banner>
                {r.ok && r.data?.receiptId && <div className="actions"><button type="button" className="btn" onClick={() => openReceipt(r.data.receiptId)}>View receipt</button></div>}
              </>
            ) : (
              <div className="actions">
                <button type="button" className="btn subtle-btn" onClick={() => decide(it, 'decline')}>Decline</button>
                {it.canApprove !== false && <button type="button" className="btn primary" onClick={() => decide(it, 'approve')}>Approve revision {it.revision}</button>}
              </div>
            )}
          </article>
        );
      })}
    </main>
  );
}

/* ---------- receipt ---------- */

/** @type {[string, string, (v: any) => boolean][]} */
const DIMS = [
  ['integrity', 'Integrity', (v) => v === 'VALID'],
  ['math', 'Math', (v) => v === 'PROVEN'],
  ['authorization', 'Approvals', (v) => v === 'APPROVED'],
  ['freshness', 'Sources', (v) => v === 'CURRENT'],
  ['lifecycle', 'Lifecycle', (v) => v === 'ACTIVE'],
];
const WB_TEXT = {
  NOT_REQUESTED: 'Not applied to Jira', APPLIED: 'Applied to Jira', PARTIAL: 'Partly applied to Jira', FAILED: 'Not applied to Jira', AMBIGUOUS: 'Jira result unclear: check again',
};
const FIELD_NAME = { due: 'due date', start: 'start date', est: 'estimate' };
/** Fallback when the receipt carries no source label for a field. */
function fieldLabel(cid) {
  const m = /^j:\d+:(due|start|est)$/.exec(cid);
  return m ? FIELD_NAME[m[1]] : 'field';
}

const FIELD_TEXT = {
  APPLIED: 'Applied', CONFLICT: 'Changed in Jira since the agreement; left as is', FORBIDDEN: "You can't edit this issue", NOT_EDITABLE: "This field can't be edited here", FAILED: 'Not written; try again', AMBIGUOUS: 'Unclear; try again to check', APPLYING: 'In progress',
};

function ReceiptView({ id, onBack }) {
  const [r, setR] = useState(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(null);
  const load = useCallback(async () => setR(await call('receipt', { receiptId: id })), [id]);
  useEffect(() => { load(); }, [load]);
  const apply = async () => {
    setApplying(true);
    const x = await call('apply-to-jira', { receiptId: id });
    setApplying(false);
    setApplied(x);
    load();
  };
  const d = r?.ok ? r.data : null;
  return (
    <main className="page">
      <nav className="crumbs"><button type="button" className="link" onClick={onBack}>← Impasse</button><span>Receipt</span></nav>
      {!r && <Skeleton />}
      {r && !r.ok && <Banner tone="error">{r.summary ?? 'Receipt not found.'}</Banner>}
      {d && (
        <>
          <h1 className="headline small">{d.statusLine}</h1>
          <p className="subtle">Issued {new Date(d.issuedAt).toUTCString().slice(5, 16)} (UTC) · receipt <span className="code"><strong>{d.receiptId.slice(5, 17)}</strong></span></p>
          <ul className="dims" aria-label="Receipt checks">
            {DIMS.map(([k, label, ok]) => <li key={k}><Lozenge tone={ok(d.status[k]) ? 'success' : 'danger'}>{label}: {String(d.status[k]).toLowerCase().replace('_', ' ')}</Lozenge></li>)}
          </ul>
          <section className="panel">
            <h2>Jira</h2>
            <p><Lozenge tone={d.status.writeBack === 'APPLIED' ? 'success' : d.status.writeBack === 'NOT_REQUESTED' ? 'neutral' : 'warning'}>{WB_TEXT[d.status.writeBack] ?? d.status.writeBack}</Lozenge></p>
            <p className="subtle">Applying sets the agreed due dates, start dates and estimates on their issues, as you, after checking that each still holds the value it had when the agreement was accepted. Anything changed since is left alone. Whether it is applied never changes whether the agreement is valid.</p>
            {(applied?.data?.fields ?? d.writeBackFields ?? []).map((f) => <p key={f.cid} className="subtle">{d.labels?.[f.cid] ?? fieldLabel(f.cid)}: {FIELD_TEXT[f.state] ?? f.state}</p>)}
            {applied && !applied.ok && <Banner tone="error">{applied.summary}</Banner>}
            {applied?.ok && applied.data.note && <Banner>{applied.data.note}</Banner>}
            <div className="actions">
              <button type="button" className="btn primary" disabled={!d.valid || applying || d.status.writeBack === 'APPLIED'} onClick={apply}>{applying ? 'Applying…' : 'Apply to Jira'}</button>
            </div>
            {!d.valid && <p className="subtle">Only a valid agreement can be applied.</p>}
          </section>
          <details className="panel">
            <summary>Check it yourself</summary>
            <p className="subtle">This is the signed receipt. Anyone can check it without Impasse: the open-source verifier in the Impasse repository (<code>tools/verify-receipt.mjs</code>) confirms the signature, using the public key shown to your Jira admin on the Impasse admin page, and re-checks the schedule against every listed commitment. It checks integrity and math only, not whether the sources have changed since.</p>
            <textarea className="export" readOnly rows={6} value={JSON.stringify(d.export)} aria-label="Receipt JSON" />
          </details>
        </>
      )}
    </main>
  );
}

/* ---------- home ---------- */

function NewScope({ onCreated }) {
  const [name, setName] = useState('');
  const [jql, setJql] = useState('');
  const [pages, setPages] = useState('');
  const [subjectKey, setSubjectKey] = useState('');
  const [asOf, setAsOf] = useState(true);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const def = () => ({ name, jql, asOf, pages: pages.split(/[\s,]+/).filter(Boolean).map((pageId) => ({ pageId, subjectKey: subjectKey.trim() || undefined })) });
  const look = async (e) => {
    e.preventDefault();
    setBusy(true);
    setPreview(await call('discover-preview', def()));
    setBusy(false);
  };
  const create = async () => {
    setBusy(true);
    const r = await call('create-scope', def());
    setBusy(false);
    if (r.ok) onCreated(r.data.scopeId); else setPreview(r);
  };
  return (
    <form className="panel form" onSubmit={look}>
      <h2>New scope from your work</h2>
      <p className="subtle">
        Impasse reads each issue's due date, Start date, original estimate (8 hours count as one calendar day) and "blocks" links,
        plus dated rules written on Confluence pages, such as "at least 10 days after KEY-1". Nothing is recorded until you create the scope.
      </p>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Spring release" maxLength={80} required /></label>
      <label>Jira issues (JQL)<input value={jql} onChange={(e) => setJql(e.target.value)} placeholder='project = KEY AND statusCategory != Done' required /></label>
      <label><span>Confluence page ids <span className="subtle">(optional, comma separated; the number in the page address)</span></span><input value={pages} onChange={(e) => setPages(e.target.value)} inputMode="numeric" /></label>
      {pages.trim() && (
        <label><span>Issue the pages' rules are about <span className="subtle">(optional; used when a rule names no issue)</span></span><input value={subjectKey} onChange={(e) => setSubjectKey(e.target.value.toUpperCase())} placeholder="KEY-12" maxLength={30} /></label>
      )}
      <label className="check">
        <input type="checkbox" checked={asOf} onChange={(e) => { setAsOf(e.target.checked); setPreview(null); }} />
        <span>Work Jira shows as not started or in progress can't have started or finished before today <span className="subtle">(recorded with today's date)</span></span>
      </label>
      <div className="actions">
        <button type="submit" className="btn subtle-btn" disabled={busy || !name || !jql}>{busy && !preview ? 'Looking…' : 'Preview'}</button>
        {preview?.ok && preview.data.counts.fits !== false && <button type="button" className="btn primary" disabled={busy} onClick={create}>Create scope</button>}
      </div>
      {preview && (preview.ok
        ? (
          <>
            <p className="subtle">{preview.data.counts.issues} issues · {preview.data.counts.commitments ?? 0} commitments · {preview.data.counts.needConfirmation} need confirmation{preview.data.counts.couldNotRead ? ` · ${preview.data.counts.couldNotRead} couldn't be read` : ''}{preview.data.counts.notDoneAsOf ? ` · ${preview.data.counts.notDoneAsOf} not done as of ${preview.data.counts.asOf}` : ''}</p>
            {preview.data.counts.fits === false && <Banner tone="error">This scope would need {preview.data.counts.capacityAfterPct}% of the site's commitment ledger ({preview.data.counts.capacityUsedPct}% is in use). Narrow the query to create it.</Banner>}
            {preview.data.counts.fits !== false && preview.data.counts.capacityAfterPct >= 75 && <Banner tone="warning">After this scope the site's commitment ledger will be {preview.data.counts.capacityAfterPct}% full.</Banner>}
            {preview.data.counts.truncated && <Banner tone="warning">The query matches more than {preview.data.counts.maxIssues} issues. Only the first {preview.data.counts.maxIssues} would be read: narrow the query so nothing that matters is left out.</Banner>}
            {preview.data.counts.issues > 0 && (preview.data.counts.commitments ?? 0) === 0 && <Banner tone="warning">These issues have no due dates, start dates, estimates or "blocks" links, so there is nothing to check yet.</Banner>}
          </>
        )
        : <Banner tone="error">{preview.summary}</Banner>)}
    </form>
  );
}

function Home({ go }) {
  const [scopes, setScopes] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    (async () => {
      const [s, i] = await Promise.all([call('impasse-list-scopes'), call('impasse-inbox')]);
      if (s.ok) setScopes(s.data.scopes); else setError(s.summary);
      if (i.ok) setInbox(i.data.items.length);
    })();
  }, []);
  return (
    <main className="page">
      <header className="hero">
        <Mark />
        <div>
          <h1 className="headline">Impasse</h1>
          <p className="tagline">Prove it before you promise it.</p>
        </div>
      </header>
      <div className="cards">
        <button type="button" className="card" onClick={() => go({ name: 'scope', sample: true, id: 'sample' })}>
          <span className="card-title">Explore a sample</span>
          <span className="subtle">Four teams, four reasonable promises, one impossible launch. Nothing is written to your site.</span>
        </button>
        <button type="button" className="card" onClick={() => go({ name: 'inbox' })}>
          <span className="card-title">Approvals {inbox ? <Lozenge tone="brand">{inbox}</Lozenge> : null}</span>
          <span className="subtle">{inbox === null ? ' ' : inbox ? 'Proposals are waiting for your decision.' : 'Nothing needs your approval.'}</span>
        </button>
      </div>
      <section className="panel">
        <h2>Your scopes</h2>
        {error && <Banner tone="error">{error}</Banner>}
        {!scopes && !error && <Skeleton lines={2} />}
        {scopes?.length === 0 && <p className="empty">No scopes you can view yet. Create one below, or explore the sample.</p>}
        <ul className="scopes">
          {scopes?.map((s) => (
            <li key={s.id}><button type="button" className="link" onClick={() => go({ name: 'scope', id: s.id })}>{s.name}</button></li>
          ))}
        </ul>
        <p className="subtle">Covers scopes you can view.</p>
      </section>
      <NewScope onCreated={(id) => id && go({ name: 'scope', id })} />
      <Unreadable />
    </main>
  );
}

export default function App() {
  const [route, setRoute] = useState(/** @type {{name:string, id?:string, sample?:boolean}} */ ({ name: 'home' }));
  const home = () => setRoute({ name: 'home' });
  if (route.name === 'scope') return <ScopeView key={route.id} id={route.id} sample={!!route.sample} onBack={home} />;
  if (route.name === 'inbox') return <Inbox onBack={home} openReceipt={(id) => setRoute({ name: 'receipt', id })} />;
  if (route.name === 'receipt') return <ReceiptView id={route.id} onBack={home} />;
  return <Home go={setRoute} />;
}
