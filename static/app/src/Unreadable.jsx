// Recovery after a missed delete event: the owner of a commitment whose source can
// no longer be read can take it out of force. The server re-checks everything.
import React, { useState } from 'react';
import { call } from './api.js';

const KIND = { DEADLINE: 'A deadline', RELEASE: 'A start date', DURATION: 'A duration', PRECEDENCE: 'An order', MAX_GAP: 'A time limit' };
const FIELD = { due: 'due date', start: 'start date', est: 'estimate' };
/**
 * Where a commitment came from, said from its id alone. The server returns ids and
 * kinds only, because the caller may no longer be allowed to read what they say.
 */
export function whereFrom(cid) {
  let m;
  if ((m = /^j:(\d+):(due|start|est)$/.exec(cid))) return `the ${FIELD[m[2]]} of Jira issue ${m[1]}`;
  if ((m = /^jl:(\d+)/.exec(cid))) return 'a link between two Jira issues';
  if ((m = /^t:page:(\d+):/.exec(cid))) return `a sentence on Confluence page ${m[1]}`;
  if (/^n:/.test(cid)) return "a Jira issue's status when its scope was created";
  if (/^a:/.test(cid)) return 'an agreement made in Impasse';
  return 'a source Impasse can no longer read';
}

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
    <div className="disclosure-body">
      <p className="subtle">If a Jira work item or Confluence page behind one of your commitments was deleted and Impasse missed it, that commitment blocks every agreement it is part of. Check for yours and release them.</p>
      {error && <div className="banner error" role="alert">{error}</div>}
      <button type="button" className="btn subtle-btn" disabled={busy} onClick={load}>Check my commitments</button>
      {items?.length === 0 && <p className="empty">None of yours.</p>}
      <ul className="owned">
        {items?.map((c) => (
          <li key={c.cid}>
            <div className="option-title">{KIND[c.kind] ?? 'A commitment'} from {whereFrom(c.cid)}</div>
            <button type="button" className="btn subtle-btn" disabled={busy} onClick={() => release(c.cid)}>{armed === c.cid ? 'Confirm release' : 'Source was deleted: release'}</button>
            {armed === c.cid && <div className="subtle">Only if the source was deleted. It stops counting in every plan.</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}
