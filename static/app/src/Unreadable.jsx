// Recovery after a missed delete event: the owner of a commitment whose source can
// no longer be read can take it out of force. The server re-checks everything.
import React, { useState } from 'react';
import { call } from './api.js';

export default function Unreadable() {
  const [items, setItems] = useState(/** @type {any[]|null} */ (null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(/** @type {string|null} */ (null));
  const [armed, setArmed] = useState(/** @type {string|null} */ (null)); // second click confirms

  const load = async () => {
    setBusy(true);
    setError(null);
    const r = await call('unreadable-commitments');
    if (r.ok) setItems(r.data); else setError(r.summary);
    setBusy(false);
  };
  const release = async (cid) => {
    if (armed !== cid) { setArmed(cid); return; }
    setArmed(null);
    setBusy(true);
    const r = await call('release-source', { cid, confirm: true });
    if (r.ok) await load(); else { setError(r.summary); setBusy(false); }
  };

  return (
    <section className="panel">
      <h2>Unreadable sources</h2>
      <p className="subtle">A commitment whose source cannot be read blocks acceptance.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      <button type="button" className="btn subtle-btn" disabled={busy} onClick={load}>Check yours</button>
      {items?.length === 0 && <p className="empty">None of yours.</p>}
      <ul className="owned">
        {items?.map((c) => (
          <li key={c.cid}>
            <div className="option-title">{c.kind.toLowerCase()} commitment <span className="subtle">{c.cid}</span></div>
            <button type="button" className="btn subtle-btn" disabled={busy} onClick={() => release(c.cid)}>{armed === c.cid ? 'Confirm release' : 'Source was deleted: release'}</button>
            {armed === c.cid && <div className="subtle">Only if the source was deleted. It stops counting in every plan.</div>}
          </li>
        ))}
      </ul>
    </section>
  );
}
