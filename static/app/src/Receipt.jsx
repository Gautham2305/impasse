import React, { useCallback, useEffect, useState } from 'react';
import { call } from './api.js';
import { Banner, Icon, Lozenge, Skeleton, TopBar } from './ui.jsx';
import { RECEIPT_CHECKS, shortDay } from './model.js';

const WB = {
  NOT_REQUESTED: ['Not applied to Jira', 'neutral'], APPLIED: ['Applied to Jira', 'success'], PARTIAL: ['Partly applied to Jira', 'warning'],
  FAILED: ['Not applied to Jira', 'warning'], AMBIGUOUS: ['Jira result unclear: check again', 'warning'],
};
const FIELD_NAME = { due: 'due date', start: 'start date', est: 'estimate' };
/** Fallback when the receipt carries no source label for a field. */
function fieldLabel(cid) {
  const m = /^j:\d+:(due|start|est)$/.exec(cid);
  return m ? FIELD_NAME[m[1]] : 'field';
}
const FIELD_TEXT = {
  APPLIED: 'Applied', CONFLICT: 'Changed in Jira since the agreement; left as is', FORBIDDEN: 'You can’t edit this work item', NOT_EDITABLE: 'This field can’t be edited here', FAILED: 'Not written; try again', AMBIGUOUS: 'Unclear; try again to check', APPLYING: 'In progress',
};

/** Extra detail for a failing check, from the status fields themselves. */
function why(key, status) {
  if (key === 'authorization' && status.needsReapprovalFrom?.length) return `Waiting for ${status.needsReapprovalFrom.length} ${status.needsReapprovalFrom.length === 1 ? 'person' : 'people'} to approve again.`;
  if (key === 'freshness' && status.staleBecause?.length) return `${status.staleBecause.length} ${status.staleBecause.length === 1 ? 'source has' : 'sources have'} changed.`;
  if (key === 'freshness' && status.freshness === 'UNKNOWN') return 'Some sources couldn’t be checked just now.';
  if (key === 'lifecycle' && status.lifecycle === 'SUPERSEDED') return 'A newer agreement replaced it.';
  if (key === 'lifecycle' && status.lifecycle === 'BROKEN') return 'The commitments no longer hold together.';
  return null;
}

export default function Receipt({ id, onHome }) {
  const [r, setR] = useState(/** @type {any} */ (null));
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(/** @type {any} */ (null));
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
  const [wbText, wbTone] = d ? (WB[d.status.writeBack] ?? [d.status.writeBack, 'neutral']) : [];
  const fields = applied?.data?.fields ?? d?.writeBackFields ?? [];
  return (
    <main className="page narrow">
      <TopBar onHome={onHome} crumbs={['Receipt']} />
      {!r && <Skeleton lines={5} label="Loading the receipt" />}
      {r && !r.ok && <Banner tone="error" title="Receipt not available">{r.summary ?? 'It doesn’t exist, or it covers commitments you can’t view.'}</Banner>}
      {d && (
        <>
          <section className={`verdict ${d.valid ? 'success' : 'danger'}`} aria-labelledby="rc-title">
            <div className="verdict-tags"><Lozenge tone={d.valid ? 'success' : 'danger'}><Icon name={d.valid ? 'check' : 'warn'} /> {d.valid ? 'Valid' : 'Not valid'}</Lozenge></div>
            <h1 id="rc-title" className="verdict-title">{d.valid ? 'This agreement is valid' : d.statusLine}</h1>
            <p className="verdict-sentence">
              {d.valid
                ? 'All five checks pass: it is intact, the schedule is proven, every owner approved, nothing has changed since, and it is still in force.'
                : 'A receipt is valid only when all five checks pass. The failing ones are marked below.'}
            </p>
            <p className="subtle">Issued {shortDay(d.issuedAt)} (UTC). Covers {d.commitments?.length ?? 0} commitments and {d.approvals?.length ?? 0} {d.approvals?.length === 1 ? 'approval' : 'approvals'}.</p>
          </section>

          <ul className="checks" aria-label="Receipt checks">
            {RECEIPT_CHECKS.map((c) => {
              const ok = c.pass(d.status[c.key]);
              const extra = ok ? null : why(c.key, d.status);
              return (
                <li key={c.key} className={ok ? 'pass' : 'fail'}>
                  <span className="check-icon"><Icon name={ok ? 'check' : 'cross'} label={ok ? 'Passes' : 'Fails'} /></span>
                  <span className="check-text"><strong>{c.label}</strong><span>{ok ? c.ok : c.bad}{extra ? ` ${extra}` : ''}</span></span>
                </li>
              );
            })}
          </ul>

          <section className="block" aria-labelledby="wb-title">
            <div className="section-head">
              <h2 id="wb-title">Jira</h2>
              <Lozenge tone={wbTone}>{wbText}</Lozenge>
            </div>
            <p className="subtle">Applying writes the agreed due dates, start dates and estimates to their work items, as you. Each field is written only if it still holds the value it had when the agreement was accepted; anything changed since is left alone. Applying never affects whether the agreement is valid.</p>
            {fields.length > 0 && (
              <ul className="field-list">{fields.map((f) => <li key={f.cid}><span>{d.labels?.[f.cid] ?? fieldLabel(f.cid)}</span><span>{FIELD_TEXT[f.state] ?? f.state}</span></li>)}</ul>
            )}
            {applied && !applied.ok && <Banner tone="error" title="Nothing was written">{applied.summary}</Banner>}
            {applied?.ok && applied.data.note && <Banner>{applied.data.note}</Banner>}
            <div className="actions start">
              <button type="button" className="btn primary" disabled={!d.valid || applying || d.status.writeBack === 'APPLIED'} onClick={apply}>{applying ? 'Applying…' : 'Apply to Jira'}</button>
              {!d.valid && <span className="field-hint">Only a valid agreement can be applied.</span>}
            </div>
          </section>

          <details className="disclosure">
            <summary>Check it yourself</summary>
            <p className="subtle">This is the signed receipt. The open-source verifier in the Impasse repository (<code>tools/verify-receipt.mjs</code>) checks it without Impasse. Give it the site’s public key, which a Jira admin can copy from the Impasse admin page: a signature on its own proves the receipt is intact, not who issued it. The verifier checks integrity and the schedule only, not whether sources have changed since.</p>
            <p className="subtle">Receipt <code>{d.receiptId}</code></p>
            <textarea className="export" readOnly rows={6} value={JSON.stringify(d.export)} aria-label="Receipt JSON" />
          </details>
        </>
      )}
    </main>
  );
}
