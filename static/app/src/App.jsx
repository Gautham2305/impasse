import React, { useEffect, useRef, useState } from 'react';
import Home from './Home.jsx';
import NewAnalysis from './NewAnalysis.jsx';
import ScopeView from './ScopeView.jsx';
import Inbox from './Inbox.jsx';
import Receipt from './Receipt.jsx';

/**
 * One page app inside the Jira global page. Routes: home, new analysis, an analysis
 * (or the demo), approvals and a receipt. Focus moves to the new page's heading so
 * keyboard and screen-reader users land where the content starts.
 */
export default function App() {
  const [route, setRoute] = useState(/** @type {{name:string, id?:string, sample?:boolean}} */ ({ name: 'home' }));
  const root = useRef(/** @type {HTMLDivElement|null} */ (null));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    window.scrollTo?.(0, 0);
    const h = root.current?.querySelector('h1');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }, [route]);
  const home = () => setRoute({ name: 'home' });
  let page;
  if (route.name === 'scope') page = <ScopeView key={route.id} id={route.id} sample={!!route.sample} onHome={home} openReceipt={(rid) => setRoute({ name: 'receipt', id: rid })} />;
  else if (route.name === 'new') page = <NewAnalysis onHome={home} onCreated={(id) => id && setRoute({ name: 'scope', id })} />;
  else if (route.name === 'inbox') page = <Inbox onHome={home} openReceipt={(id) => setRoute({ name: 'receipt', id })} />;
  else if (route.name === 'receipt') page = <Receipt id={route.id} onHome={home} />;
  else page = <Home go={setRoute} />;
  return <div ref={root}>{page}</div>;
}
