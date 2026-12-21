import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { call } from './api.js';
import { Banner, Icon, TopBar } from './ui.jsx';
import { buildJql, parsePageRef } from './model.js';

/**
 * Search-as-you-type picker (combobox + listbox). Results come from read-only,
 * as-user resolvers, so it never offers anything the user couldn't open.
 */
/** @param {{label:string, placeholder:string, fn:string, toItems:(d:any)=>any[], onPick:(it:any)=>void, isPicked:(it:any)=>boolean, minChars?:number, hint?:string, emptyText?:string}} props */
function SearchPicker({ label, placeholder, fn, toItems, onPick, isPicked, minChars = 0, hint, emptyText }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [items, setItems] = useState(/** @type {any[]|null} */ (null));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [error, setError] = useState(/** @type {string|null} */ (null));
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return undefined;
    if (q.trim().length < minChars) { setItems(null); return undefined; }
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await call(fn, { query: q.trim() });
      if (n !== seq.current) return;
      if (r.ok) { setItems(toItems(r.data)); setError(null); setActive(0); } else { setItems([]); setError(r.summary ?? 'Search failed.'); }
    }, 250);
    return () => clearTimeout(t);
  }, [q, open, fn, minChars, toItems]);

  const pick = (it) => { onPick(it); setQ(''); setActive(0); };
  const key = (e) => {
    if (!items?.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(items.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && open) { e.preventDefault(); pick(items[active]); }
    if (e.key === 'Escape') setOpen(false);
  };
  const listId = `${id}-list`;
  const showList = open && (items !== null || error);
  return (
    <div className="picker" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <label htmlFor={`${id}-input`} className="field-label">{label}</label>
      <input
        id={`${id}-input`} className="text-input" value={q} placeholder={placeholder} autoComplete="off"
        role="combobox" aria-expanded={!!showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList && items?.length ? `${id}-opt-${active}` : undefined}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={key}
      />
      {hint && <p className="field-hint">{hint}</p>}
      {showList && (
        <ul className="listbox" id={listId} role="listbox" aria-label={`${label} results`}>
          {error && <li className="listbox-note" role="presentation">{error}</li>}
          {items?.length === 0 && !error && <li className="listbox-note" role="presentation">{emptyText ?? 'No matches you can open.'}</li>}
          {items?.map((it, i) => {
            const picked = isPicked(it);
            return (
              <li
                key={it.id} id={`${id}-opt-${i}`} role="option" aria-selected={i === active} aria-disabled={picked}
                className={`${i === active ? 'active' : ''}${picked ? ' picked' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); if (!picked) pick(it); }} onMouseEnter={() => setActive(i)}
              >
                <span className="opt-key">{it.primary}</span>
                {it.secondary && <span className="opt-text">{it.secondary}</span>}
                {picked && <span className="opt-state">Added</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Chips({ items, onRemove, label }) {
  if (!items.length) return null;
  return (
    <ul className="chips" aria-label={label}>
      {items.map((c) => (
        <li key={c.id} className={`chip${c.warn ? ' warn' : ''}`}>
          <span className="chip-key">{c.primary}</span>
          {c.secondary && <span className="chip-text" title={c.secondary}>{c.secondary}</span>}
          <button type="button" className="chip-x" onClick={() => onRemove(c.id)} aria-label={`Remove ${c.primary}${c.secondary ? ` ${c.secondary}` : ''}`}><Icon name="cross" /></button>
        </li>
      ))}
    </ul>
  );
}

const asProjects = (d) => d.map((p) => ({ id: p.key, primary: p.key, secondary: p.name }));
const asIssues = (d) => d.map((i) => ({ id: i.key, primary: i.key, secondary: i.summary }));
const asPages = (d) => d.pages.map((p) => ({ id: p.id, primary: p.title || `Page ${p.id}`, secondary: null }));

export default function NewAnalysis({ onHome, onCreated }) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState(/** @type {'guided'|'jql'} */ ('guided'));
  const [projects, setProjects] = useState(/** @type {any[]} */ ([]));
  const [issues, setIssues] = useState(/** @type {any[]} */ ([]));
  const [openOnly, setOpenOnly] = useState(true);
  const [jql, setJql] = useState('');
  const [pages, setPages] = useState(/** @type {any[]} */ ([]));
  const [paste, setPaste] = useState('');
  const [pasteError, setPasteError] = useState(/** @type {string|null} */ (null));
  const [subjectKey, setSubjectKey] = useState('');
  const [asOf, setAsOf] = useState(true);
  const [preview, setPreview] = useState(/** @type {any} */ (null));
  const [busy, setBusy] = useState(/** @type {null|'preview'|'create'} */ (null));
  const previewRef = useRef(/** @type {HTMLElement|null} */ (null));

  const generated = useMemo(() => buildJql({ projects: projects.map((p) => p.id), issues: issues.map((i) => i.id), openOnly }), [projects, issues, openOnly]);
  const query = mode === 'jql' ? jql.trim() : generated;
  const def = () => ({ name: name.trim(), jql: query, asOf, pages: pages.map((p) => ({ pageId: p.id, subjectKey: subjectKey.trim() || undefined })) });
  const stale = () => setPreview(null);

  const addPasted = async () => {
    const id = parsePageRef(paste);
    if (!id) { setPasteError('Paste a Confluence page link, or the number from its address.'); return; }
    setPasteError(null);
    if (pages.some((p) => p.id === id)) { setPaste(''); return; }
    const r = await call('page-titles', { ids: [id] });
    const found = r.ok ? r.data.find((p) => p.id === id) : null;
    setPages((ps) => [...ps, found ? { id, primary: found.title || `Page ${id}` } : { id, primary: `Page ${id}`, secondary: 'Not found, or you can’t view it', warn: true }]);
    setPaste('');
    stale();
  };

  const runPreview = async (e) => {
    e.preventDefault();
    setBusy('preview');
    const r = await call('discover-preview', def());
    setBusy(null);
    setPreview(r);
    requestAnimationFrame(() => previewRef.current?.focus());
  };
  const create = async () => {
    setBusy('create');
    const r = await call('create-scope', def());
    setBusy(null);
    if (r.ok) onCreated(r.data.scopeId); else setPreview(r);
  };

  const c = preview?.ok ? preview.data.counts : null;
  const canCreate = !!c && c.fits !== false && c.issues > 0;

  return (
    <main className="page narrow">
      <TopBar onHome={onHome} crumbs={['New analysis']} />
      <h1 className="title">New analysis</h1>
      <p className="lede small">Choose the work to check. Impasse reads it as you, so it only sees what you can open, and records nothing until you create the analysis.</p>

      <form className="flow" onSubmit={runPreview}>
        <section className="flow-step" aria-labelledby="s1">
          <h2 id="s1"><span className="step-n" aria-hidden="true">1</span>Name it</h2>
          <label className="field-label" htmlFor="an-name">Analysis name</label>
          <input id="an-name" className="text-input" value={name} onChange={(e) => { setName(e.target.value); }} placeholder="Spring launch" maxLength={80} required />
        </section>

        <section className="flow-step" aria-labelledby="s2">
          <h2 id="s2"><span className="step-n" aria-hidden="true">2</span>Choose sources</h2>
          <div className="segmented" role="tablist" aria-label="How to choose Jira work">
            <button type="button" role="tab" aria-selected={mode === 'guided'} className={mode === 'guided' ? 'on' : ''} onClick={() => { setMode('guided'); stale(); }}>Projects and work items</button>
            <button type="button" role="tab" aria-selected={mode === 'jql'} className={mode === 'jql' ? 'on' : ''} onClick={() => { if (!jql) setJql(generated); setMode('jql'); stale(); }}>JQL (advanced)</button>
          </div>

          {mode === 'guided' ? (
            <div className="source-grid">
              <div>
                <SearchPicker label="Jira projects" placeholder="Search projects by name or key" fn="find-projects" toItems={asProjects}
                  onPick={(it) => { setProjects((ps) => [...ps, it]); stale(); }} isPicked={(it) => projects.some((p) => p.id === it.id)} />
                <Chips label="Chosen projects" items={projects} onRemove={(id) => { setProjects((ps) => ps.filter((p) => p.id !== id)); stale(); }} />
                {projects.length > 0 && (
                  <label className="check">
                    <input type="checkbox" checked={openOnly} onChange={(e) => { setOpenOnly(e.target.checked); stale(); }} />
                    <span>Leave out work that is already done</span>
                  </label>
                )}
              </div>
              <div>
                <SearchPicker label="Specific work items" placeholder="Search by key or summary" fn="find-issues" toItems={asIssues} minChars={2}
                  hint="Add items from other projects, such as a release or a legal review."
                  onPick={(it) => { setIssues((xs) => [...xs, it]); stale(); }} isPicked={(it) => issues.some((x) => x.id === it.id)} />
                <Chips label="Chosen work items" items={issues} onRemove={(id) => { setIssues((xs) => xs.filter((x) => x.id !== id)); stale(); }} />
              </div>
            </div>
          ) : (
            <div>
              <label className="field-label" htmlFor="an-jql">JQL query</label>
              <textarea id="an-jql" className="text-input mono" rows={3} value={jql} onChange={(e) => { setJql(e.target.value); stale(); }} placeholder="project = KEY AND statusCategory != Done" />
              <p className="field-hint">Runs as you. Impasse reads at most the first {c?.maxIssues ?? 'few hundred'} matching items.</p>
            </div>
          )}
          {mode === 'guided' && generated && (
            <details className="disclosure inline">
              <summary>Query Impasse will run</summary>
              <code className="jql">{generated}</code>
            </details>
          )}

          <div className="subsection">
            <SearchPicker label="Confluence pages (optional)" placeholder="Search by title" fn="find-pages" toItems={asPages}
              hint="Pages whose sentences state rules, such as “at least 10 days after PLAT-101”. Finds an exact title, or a title word among the 100 most recently updated pages you can open; paste a link for any other page."
              emptyText="No matching pages among your recent ones. Paste the page link below."
              onPick={(it) => { setPages((ps) => [...ps, it]); stale(); }} isPicked={(it) => pages.some((p) => p.id === it.id)} />
            <div className="paste-row">
              <label className="field-label" htmlFor="an-paste">Or paste a page link</label>
              <div className="inline-field">
                <input id="an-paste" className="text-input" value={paste} onChange={(e) => { setPaste(e.target.value); setPasteError(null); }} placeholder="https://…/wiki/spaces/…/pages/123456/…"
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPasted(); } }} aria-invalid={!!pasteError} aria-describedby={pasteError ? 'an-paste-err' : undefined} />
                <button type="button" className="btn subtle-btn" onClick={addPasted} disabled={!paste.trim()}>Add page</button>
              </div>
              {pasteError && <p className="field-error" id="an-paste-err">{pasteError}</p>}
            </div>
            <Chips label="Chosen pages" items={pages} onRemove={(id) => { setPages((ps) => ps.filter((p) => p.id !== id)); stale(); }} />
            {pages.length > 0 && (
              <details className="disclosure inline">
                <summary>When a rule names no work item</summary>
                <label className="field-label" htmlFor="an-subject">Work item the pages’ rules are about</label>
                <input id="an-subject" className="text-input short" value={subjectKey} onChange={(e) => { setSubjectKey(e.target.value.toUpperCase()); stale(); }} placeholder="KEY-12" maxLength={30} />
              </details>
            )}
          </div>

          <label className="check assumption">
            <input type="checkbox" checked={asOf} onChange={(e) => { setAsOf(e.target.checked); stale(); }} />
            <span>
              Treat today’s Jira status as a fact
              <span className="field-hint">Work marked as not started can start today at the earliest; work in progress can finish today at the earliest. Recorded with today’s date. Leave this off to reproduce dates planned in the past.</span>
            </span>
          </label>
        </section>

        <section className="flow-step" aria-labelledby="s3">
          <h2 id="s3"><span className="step-n" aria-hidden="true">3</span>Check what Impasse finds</h2>
          <div className="actions start">
            <button type="submit" className="btn primary" disabled={!!busy || !name.trim() || !query}>{busy === 'preview' ? 'Reading your sources…' : preview ? 'Preview again' : 'Preview commitments'}</button>
            {!query && <span className="field-hint">Choose a project or work item first.</span>}
          </div>

          {preview && (
            <div className="preview" tabIndex={-1} ref={(el) => { previewRef.current = el; }} aria-live="polite">
              {!preview.ok && <Banner tone="error" title="Nothing was recorded">{preview.summary}</Banner>}
              {c && (
                <>
                  <p className="preview-total"><strong>{c.commitments ?? 0}</strong> commitments found in <strong>{c.issues}</strong> work {c.issues === 1 ? 'item' : 'items'}{pages.length ? ` and ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}` : ''}.</p>
                  <p className="subtle">Due dates, start dates, original estimates, “blocks” links and Impasse macros are used as recorded. What to know before you create it:</p>
                  <dl className="breakdown">
                    <div><dt>Need confirmation</dt><dd>{c.needConfirmation}</dd><p>Rules read from page text. They are candidates: the result marks them unconfirmed until the page owner confirms each one.</p></div>
                    <div><dt>Assumed from today’s status</dt><dd>{c.notDoneAsOf ?? 0}</dd><p>{c.asOf ? `Work not started or not finished in Jira as of ${c.asOf}.` : 'Off: today’s status is not used.'}</p></div>
                    <div><dt>Couldn’t be read</dt><dd>{c.couldNotRead ?? 0}</dd><p>Left out of the result. The analysis says so wherever it matters.</p></div>
                  </dl>
                  {preview.data.attention?.length > 0 && (
                    <details className="disclosure inline">
                      <summary>Sentences that need confirmation ({preview.data.attention.length})</summary>
                      <ul className="quotes">{preview.data.attention.slice(0, 8).map((a, i) => <li key={i}><blockquote>{a.quote}</blockquote></li>)}</ul>
                    </details>
                  )}
                  {c.truncated && <Banner tone="warning" title={`Only the first ${c.maxIssues} work items would be read`}>Narrow the sources so nothing that matters is left out.</Banner>}
                  {c.fits === false && <Banner tone="error" title="Too large for this site">This analysis would need {c.capacityAfterPct}% of the site’s commitment capacity ({c.capacityUsedPct}% is in use). Narrow the sources to create it.</Banner>}
                  {c.fits !== false && c.capacityAfterPct >= 75 && <Banner tone="warning">After this analysis the site’s commitment capacity will be {c.capacityAfterPct}% full.</Banner>}
                  {c.issues > 0 && (c.commitments ?? 0) === 0 && <Banner tone="warning" title="Nothing to check yet">These work items have no due dates, start dates, estimates or “blocks” links.</Banner>}
                  {c.issues === 0 && <Banner tone="warning" title="No work items found">The query matched nothing you can open. Choose other sources.</Banner>}
                </>
              )}
            </div>
          )}
        </section>

        <section className="flow-step" aria-labelledby="s4">
          <h2 id="s4"><span className="step-n" aria-hidden="true">4</span>Create</h2>
          <p className="subtle">Creating records these commitments so Impasse can keep the result current as Jira and Confluence change. It doesn’t change any work item or page.</p>
          <div className="actions start">
            <button type="button" className="btn primary" disabled={!canCreate || !!busy} onClick={create}>{busy === 'create' ? 'Creating…' : 'Create analysis'}</button>
            <button type="button" className="btn subtle-btn" onClick={onHome}>Cancel</button>
            {!preview && <span className="field-hint">Preview first to see what will be recorded.</span>}
          </div>
        </section>
      </form>
    </main>
  );
}
