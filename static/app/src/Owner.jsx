// Owner actions on the caller's own commitments: confirm or dismiss a reading,
// declare a lever, mark a deadline as a promise. The server re-checks ownership.
import React, { useState } from 'react';
import { call } from './api.js';
import { ownerActions, ownedByCaller } from './owner.js';

function LeverForm({ c, busy, onSave }) {
  const [strength, setStrength] = useState(c.strength === 'NEGOTIABLE' ? 'NEGOTIABLE' : 'HARD');
  const [flex, setFlex] = useState(String(c.flex || 1));
  const [cost, setCost] = useState(String(c.cost ?? 1));
  const negotiable = strength === 'NEGOTIABLE';
  return (
    <form
      className="owner-lever"
      onSubmit={(e) => { e.preventDefault(); onSave(negotiable ? { strength, flex: Number(flex), cost: Number(cost) } : { strength }); }}
    >
      <label>
        Flexibility
        <select value={strength} onChange={(e) => setStrength(e.target.value)}>
          <option value="HARD">Fixed</option>
          <option value="NEGOTIABLE">Negotiable</option>
        </select>
      </label>
      {negotiable && (
        <>
          <label>Can move by (days)<input type="number" min="1" max="365" step="1" value={flex} onChange={(e) => setFlex(e.target.value)} required /></label>
          <label>Cost per day moved (1 to 100)<input type="number" min="1" max="100" step="1" value={cost} onChange={(e) => setCost(e.target.value)} required /></label>
        </>
      )}
      <button type="submit" className="btn subtle-btn" disabled={busy}>Save</button>
    </form>
  );
}

/**
 * @param {{commitments:any[], attention:any[], describe:(c:any)=>string, onChanged:()=>Promise<void>}} props
 */
export default function OwnerPanel({ commitments, attention, describe, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(/** @type {{cid:string, text:string}|null} */ (null));
  const mine = ownedByCaller(commitments);
  const waiting = commitments.filter((c) => !c.mine && c.status === 'UNCONFIRMED');
  if (mine.length === 0 && waiting.length === 0) return null;
  const reading = new Map((attention ?? []).map((a) => [a.cid, a]));

  const run = async (cid, fn, payload) => {
    setBusy(true);
    setError(null);
    const r = await call(fn, { cid, ...payload });
    if (r.ok) await onChanged(); else setError({ cid, text: r.summary ?? 'That could not be saved.' });
    setBusy(false);
  };

  return (
    <section className="block" aria-labelledby="own-title">
      <h2 id="own-title">Your commitments</h2>
      <p className="block-intro">Commitments you own in this analysis. Confirm readings from page text, say how far a commitment can move, or mark a date as the promise.</p>
      {mine.length === 0 && <p className="subtle">You don't own any commitments you can view in this scope.</p>}
      <ul className="owned">
        {mine.map((c) => {
          const a = reading.get(c.id);
          const can = ownerActions(c, a?.flags ?? []);
          return (
            <li key={c.id}>
              <div className="option-title">{describe(c)}</div>
              {c.source?.label && <div className="subtle">{c.source.label}</div>}
              {c.status === 'UNCONFIRMED' && <div className="subtle">Read from page text. Confirm it before it counts as agreed.</div>}
              {a?.quote && c.status === 'UNCONFIRMED' && <blockquote className="subtle">{a.quote}</blockquote>}
              {can.note && <div className="subtle">{can.note}</div>}
              <div className="owner-row">
                {can.confirm && <button type="button" className="btn primary" disabled={busy} onClick={() => run(c.id, 'confirm-reading', { decision: 'confirm' })}>Confirm reading</button>}
                {can.dismiss && <button type="button" className="btn subtle-btn" disabled={busy} onClick={() => run(c.id, 'confirm-reading', { decision: 'dismiss' })}>Dismiss reading</button>}
                {can.lever && <LeverForm key={`${c.strength}-${c.flex}-${c.cost}`} c={c} busy={busy} onSave={(v) => run(c.id, 'declare-lever', v)} />}
                {can.promise && (
                  <label className="check">
                    <input type="checkbox" checked={!!c.promise} disabled={busy} onChange={(e) => run(c.id, 'mark-promise', { promise: e.target.checked })} />
                    This date is a promise
                  </label>
                )}
              </div>
              {error?.cid === c.id && <div className="banner error" role="alert">{error.text}</div>}
            </li>
          );
        })}
      </ul>
      {waiting.length > 0 && (
        <p className="subtle">
          Waiting for {[...new Set(waiting.map((c) => c.owner?.name ?? c.owner?.team ?? 'the page owner'))].join(', ')} to confirm {waiting.length} reading{waiting.length === 1 ? '' : 's'}.
        </p>
      )}
    </section>
  );
}
