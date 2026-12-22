// Search-as-you-type state for the source pickers. Plain JS so node tests can drive
// it (test/picker-search.test.js). One rule matters most: a result is only ever shown
// for the text it answers. "No matches" may appear only after the search for exactly
// that text came back empty; until then the state is `pending`.

/**
 * @typedef {{status:'idle'}
 *   | {status:'pending', query:string}
 *   | {status:'results', query:string, items:any[]}
 *   | {status:'empty', query:string}
 *   | {status:'unavailable', query:string, message:string}
 *   | {status:'error', query:string, message:string}} SearchState
 */

/**
 * @param {{
 *   run: (query:string) => Promise<any>,
 *   toItems: (data:any) => any[],
 *   unavailable?: (data:any) => string|null,
 *   onState: (s:SearchState) => void,
 *   minChars?: number, debounceMs?: number,
 * }} o `unavailable` returns a message when the source could not be asked at all.
 */
export function createSearch({ run, toItems, unavailable = () => null, onState, minChars = 0, debounceMs = 250 }) {
  let seq = 0; // bumped on every change, so an answer to older text is always dropped
  /** @type {any} */
  let timer = null;

  const ask = async (/** @type {string} */ query, /** @type {number} */ n) => {
    let r;
    try {
      r = await run(query);
    } catch {
      r = null;
    }
    if (n !== seq) return;
    if (!r?.ok) { onState({ status: 'error', query, message: r?.summary ?? 'The search didn’t finish.' }); return; }
    const down = unavailable(r.data);
    if (down) { onState({ status: 'unavailable', query, message: down }); return; }
    const items = toItems(r.data);
    onState(items.length ? { status: 'results', query, items } : { status: 'empty', query });
  };

  return {
    /** New text (or the same text again, to refresh). `now` skips the typing delay. */
    set(/** @type {string} */ text, { now = false } = {}) {
      const query = text.trim();
      const n = ++seq;
      clearTimeout(timer);
      if (query.length < minChars) { onState({ status: 'idle' }); return; }
      onState({ status: 'pending', query });
      if (now) ask(query, n); else timer = setTimeout(() => ask(query, n), debounceMs);
    },
    /** Forget anything in flight (picker closed or unmounted). */
    stop() {
      seq++;
      clearTimeout(timer);
    },
  };
}

/** A complete work item key, alone or in a pasted Jira link; null otherwise. @param {string} text */
export function issueKeyIn(text) {
  const t = String(text ?? '').trim();
  const m = /^([A-Za-z][A-Za-z0-9_]{0,19}-\d{1,9})$/.exec(t) ?? /\/browse\/([A-Za-z][A-Za-z0-9_]{0,19}-\d{1,9})(?:[/?#]|$)/.exec(t);
  return m ? m[1].toUpperCase() : null;
}
