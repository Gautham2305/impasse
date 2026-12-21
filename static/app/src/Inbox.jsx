import React, { useCallback, useEffect, useState } from 'react';
import { call } from './api.js';
import { Banner, Icon, Lozenge, Skeleton, TopBar } from './ui.jsx';
import { PROPOSAL_STATE, amount, verdictSummary } from './model.js';

/** What a decision did, in words, from the resolver's answer. */
function outcome(result) {
  const code = result.data?.code ?? result.code;
  if (result.data?.receiptId) return { tone: 'success', title: 'Accepted. Every owner approved this revision.', state: 'ACCEPTED' };
  if (result.decision === 'decline' && result.ok) return { tone: 'info', title: 'Declined', state: 'DECLINED' };
  if (code === 'NEEDS_APPROVAL' || (result.ok && result.decision === 'approve')) return { tone: 'success', title: 'Your approval is recorded', state: result.data?.state ?? null };
  return { tone: 'error', title: 'Not recorded', state: result.data?.state ?? result.state ?? null };
}

function Proposal({ it, result, onDecide, openReceipt, busy }) {
  const out = result ? outcome(result) : null;
  const state = out?.state ?? it.state;
  const st = PROPOSAL_STATE[state] ?? { text: String(state ?? '').toLowerCase().replace(/_/g, ' '), tone: 'neutral' };
  const after = it.preview ? verdictSummary(it.preview) : null;
  return (
    <article className="block proposal" aria-labelledby={`p-${it.proposalId}`}>
      <div className="proposal-head">
        <h2 id={`p-${it.proposalId}`}>Change {it.changes.length} {it.changes.length === 1 ? 'commitment' : 'commitments'}</h2>
        <span className="proposal-tags">
          <Lozenge tone={st.tone}>{st.text}</Lozenge>
          <span className="subtle">Revision {it.revision}</span>
        </span>
      </div>
      <div className="table-scroll">
        <table className="data-table">
          <thead><tr><th scope="col">Commitment</th><th scope="col">Now</th><th scope="col">Proposed</th></tr></thead>
          <tbody>
            {it.changes.map((c, i) => c.op === 'edit'
              ? <tr key={i}><td>{c.label}</td><td>{amount(c.from)}</td><td><strong>{amount(c.value)}</strong></td></tr>
              : <tr key={i}><td>New {String(c.kind).toLowerCase()} commitment</td><td>—</td><td><strong>{String(c.value)}</strong></td></tr>)}
          </tbody>
        </table>
      </div>
      {it.includesChangesYouCannotView && <Banner tone="warning" title="Includes changes you can’t view">They are part of the same agreement. Your approval covers the whole agreement.</Banner>}
      {after && (
        <div className="consequence">
          <h3>If accepted</h3>
          <p><Lozenge tone={after.tone}><Icon name={after.tone === 'success' ? 'check' : 'warn'} /> {after.status}</Lozenge> {after.sentence}</p>
          <p className="subtle">Covers the commitments you can view. Acceptance re-checks everything, so it can still be refused.</p>
        </div>
      )}
      {it.assumptions?.length > 0 && <p className="subtle">Assumes: {it.assumptions.map((a) => a.text ?? String(a)).join('; ')}</p>}
      <p className="subtle">{it.notice}</p>
      {it.bindingCode && <p className="binding">Binding code <code>{it.bindingCode}</code> <span className="subtle">identifies this exact revision. If anything changes, you’ll be asked again.</span></p>}
      {it.canApprove === false && it.cannotApproveReason && <Banner tone="warning" title="You can’t approve this">{it.cannotApproveReason}</Banner>}
      {result ? (
        <>
          <Banner tone={out.tone} title={out.title}>{result.data?.receiptId ? 'A signed receipt records the agreement. Jira is not changed until someone applies it from the receipt.' : result.summary}</Banner>
          {result.ok && result.data?.receiptId && <div className="actions start"><button type="button" className="btn primary" onClick={() => openReceipt(result.data.receiptId)}>View receipt</button></div>}
        </>
      ) : (
        <div className="actions start">
          {it.canApprove !== false && <button type="button" className="btn primary" disabled={busy} onClick={() => onDecide(it, 'approve')}>Approve revision {it.revision}</button>}
          <button type="button" className="btn subtle-btn" disabled={busy} onClick={() => onDecide(it, 'decline')}>Decline</button>
        </div>
      )}
    </article>
  );
}

export default function Inbox({ onHome, openReceipt }) {
  const [items, setItems] = useState(/** @type {any[]|null} */ (null));
  const [error, setError] = useState(/** @type {string|null} */ (null));
  const [done, setDone] = useState(/** @type {Record<string, any>} */ ({}));
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    const r = await call('impasse-inbox');
    if (r.ok) setItems(r.data.items); else setError(r.summary);
  }, []);
  useEffect(() => { load(); }, [load]);
  const decide = async (it, decision) => {
    setBusy(true);
    const r = await call('impasse-approve', { proposalId: it.proposalId, decision, bindingHash: decision === 'approve' ? it.bindingHash : undefined });
    setBusy(false);
    setDone((d) => ({ ...d, [it.proposalId]: { ...r, decision } }));
  };
  return (
    <main className="page narrow">
      <TopBar onHome={onHome} crumbs={['Approvals']} />
      <h1 className="title">Approvals</h1>
      <p className="lede small">Proposals that change a commitment you own. Approving accepts that exact revision; nothing else.</p>
      {error && <Banner tone="error" title="Approvals couldn’t be loaded" actions={<button type="button" className="btn subtle-btn" onClick={load}>Try again</button>}>{error}</Banner>}
      {!items && !error && <Skeleton lines={4} label="Loading approvals" />}
      {items?.length === 0 && (
        <div className="empty-state">
          <p><strong>Nothing needs your approval.</strong></p>
          <p className="subtle">When someone proposes a change to a commitment you own, it appears here and on the work item in Jira.</p>
        </div>
      )}
      {items?.map((it) => <Proposal key={it.proposalId} it={it} result={done[it.proposalId]} onDecide={decide} openReceipt={openReceipt} busy={busy} />)}
    </main>
  );
}
