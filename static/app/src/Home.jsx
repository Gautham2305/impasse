import React, { useCallback, useEffect, useState } from 'react';
import { call } from './api.js';
import { Banner, Icon, Lozenge, Mark, Skeleton } from './ui.jsx';
import { verdictSummary, shortDay, days } from './model.js';
import Unreadable from './Unreadable.jsx';

/** Runs fn over items with at most `limit` in flight. */
async function eachLimited(items, limit, fn) {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function StatusCell({ s }) {
  if (s === undefined) return <span className="subtle status-pending">Checking…</span>;
  if (!s || !s.ok) return <span className="subtle">Status unavailable</span>;
  const v = verdictSummary(s.data.verdict);
  const detail = v.state === 'conflict' ? `${days(v.short)} short` : v.state === 'feasible' && v.spare > 0 ? `${days(v.spare)} to spare` : null;
  return (
    <span className="status-cell">
      <Lozenge tone={v.tone}><Icon name={v.tone === 'success' ? 'check' : 'warn'} /> {v.status}</Lozenge>
      {detail && <span className="status-detail">{detail}</span>}
    </span>
  );
}

function context(a) {
  const parts = [];
  if (a.projects?.length) parts.push(`Jira ${a.projects.join(', ')}`);
  if (a.pageCount) parts.push(`${a.pageCount} Confluence ${a.pageCount === 1 ? 'page' : 'pages'}`);
  return parts.join(' and ');
}

export default function Home({ go }) {
  const [list, setList] = useState(/** @type {any[]|null} */ (null));
  const [error, setError] = useState(/** @type {string|null} */ (null));
  const [status, setStatus] = useState(/** @type {Record<string, any>} */ ({}));
  const [inbox, setInbox] = useState(/** @type {number|null} */ (null));

  const load = useCallback(async () => {
    setError(null);
    setList(null);
    const [a, i] = await Promise.all([call('analyses'), call('impasse-inbox')]);
    if (i.ok) setInbox(i.data.items.length);
    if (!a.ok) { setError(a.summary ?? 'Saved analyses could not be loaded.'); return; }
    setList(a.data);
    await eachLimited(a.data, 4, async (x) => {
      const r = await call('impasse-scope-status', { scopeId: x.id });
      setStatus((m) => ({ ...m, [x.id]: r }));
    });
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <main className="page home">
      <header className="home-top">
        <div className="lockup"><Mark size={32} /><span className="lockup-name">Impasse</span></div>
        <button type="button" className="btn subtle-btn" onClick={() => go({ name: 'inbox' })}>
          Approvals{inbox ? <span className="count" aria-label={`${inbox} waiting`}>{inbox}</span> : null}
        </button>
      </header>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title" className="display">Make promises your teams can keep.</h1>
          <p className="lede">
            Impasse reads the due dates, estimates and dependencies your teams already keep in Jira and Confluence,
            and proves whether they fit together before anyone commits. When they don’t, it shows why, and what would fix it.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn primary large" onClick={() => go({ name: 'new' })}>New analysis</button>
            <button type="button" className="btn subtle-btn large" onClick={() => go({ name: 'scope', sample: true, id: 'sample' })}>Explore the demo</button>
          </div>
          <p className="hint">The demo is a four-team launch with one promise that can’t be met. It runs in your browser and writes nothing to your site.</p>
        </div>
        <ol className="steps" aria-label="How Impasse works">
          <li><strong>Choose your sources</strong><span>Jira projects, specific work items, or Confluence pages with written rules.</span></li>
          <li><strong>Prove it</strong><span>Every date, estimate and dependency is checked together, with a proof you can follow.</span></li>
          <li><strong>Resolve it</strong><span>Simulate changes, propose them to their owners, and get a signed record when they agree.</span></li>
        </ol>
      </section>

      {inbox > 0 && (
        <Banner tone="info" title={`${inbox} ${inbox === 1 ? 'proposal is' : 'proposals are'} waiting for your approval`}
          actions={<button type="button" className="btn primary" onClick={() => go({ name: 'inbox' })}>Review approvals</button>} />
      )}

      <section className="analyses" aria-labelledby="analyses-title">
        <div className="section-head">
          <h2 id="analyses-title">Saved analyses</h2>
          {list?.length > 0 && <button type="button" className="btn subtle-btn" onClick={() => go({ name: 'new' })}><Icon name="plus" /> New analysis</button>}
        </div>
        {error && <Banner tone="error" title="Saved analyses couldn’t be loaded" actions={<button type="button" className="btn subtle-btn" onClick={load}>Try again</button>}>{error}</Banner>}
        {!list && !error && <Skeleton lines={3} label="Loading saved analyses" />}
        {list?.length === 0 && (
          <div className="empty-state">
            <p><strong>No saved analyses yet.</strong></p>
            <p className="subtle">Start one from a Jira project and the pages that describe its rules, or explore the demo to see a finished proof first.</p>
          </div>
        )}
        {list?.length > 0 && (
          <ul className="analysis-list">
            {list.map((a) => (
              <li key={a.id}>
                <button type="button" className="analysis-row" onClick={() => go({ name: 'scope', id: a.id })}>
                  <span className="analysis-main">
                    <span className="analysis-name">{a.name}</span>
                    <span className="analysis-meta">
                      {context(a) || 'Jira work items'}
                      {a.createdAt ? `. Created ${shortDay(a.createdAt)} (UTC)` : ''}
                      {a.yours ? '. Created by you' : ''}
                    </span>
                  </span>
                  <StatusCell s={status[a.id]} />
                  <span className="analysis-open" aria-hidden="true">Open</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="footnote">Lists the analyses whose every project and page you can open. Status covers only commitments you can view.</p>
      </section>

      <details className="disclosure">
        <summary>Sources Impasse can no longer read</summary>
        <Unreadable />
      </details>
    </main>
  );
}
