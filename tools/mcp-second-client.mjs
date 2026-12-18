// A second, independent MCP client for the two-principal live tests (L8, L17).
// Run it yourself, then approve in a browser signed in as the SECOND account.
//
//   node tools/mcp-second-client.mjs
//
// It registers a public OAuth client, waits for you to open the short /start
// address it prints (which forwards to Atlassian, so no long address is ever
// copied by hand), and after your approval serves
// requests dropped into .harness/mcp-b/ as <name>.req.json
// ({"method":"tools/list"|"tools/call", "params":{}, "notBefore":<epoch ms>}),
// writing <name>.res.json. Tokens stay in memory and are never written or printed.
// Atlassian rejects consent with "invalid_request" unless read:me, read:account
// and offline_access are all requested, so a refresh token is held, also in memory.
// It exits after two hours, or when .harness/mcp-b/stop exists.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url);
const MCP = process.env.IMPASSE_MCP_URL ?? JSON.parse(readFileSync(new URL('.mcp.json', root), 'utf8')).mcpServers.impasse.url;
const DIR = process.env.IMPASSE_MCP_DIR ?? join(process.cwd(), '.harness', 'mcp-b');
const PORT = Number(process.env.IMPASSE_MCP_PORT ?? 8976);
const SCOPES = 'read:me read:account offline_access read:jira-work write:jira-work read:page:confluence write:page:confluence read:space:confluence read:confluence-content.summary';
const LIFETIME_MS = 2 * 60 * 60 * 1000;

const b64 = (/** @type {Buffer} */ b) => b.toString('base64url');
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
/** Account ids and addresses never reach a result file. @param {string} s */
const scrub = (s) => s.replace(/\b(712020|557058):[0-9a-fA-F-]{8,}/g, '<account>').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>');

async function getJson(/** @type {string} */ url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`GET ${new URL(url).pathname} -> ${r.status}`);
  return r.json();
}

/** RFC 9728 then RFC 8414 discovery. */
async function discover() {
  const u = new URL(MCP);
  const res = await getJson(`${u.origin}/.well-known/oauth-protected-resource${u.pathname}`);
  const issuer = new URL(res.authorization_servers[0]);
  const meta = await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuer.pathname.replace(/\/$/, '')}`);
  return { resource: res.resource, scopes: SCOPES.split(' ').filter((s) => !res.scopes_supported || res.scopes_supported.includes(s)).join(' '), meta };
}

async function authorize() {
  const { resource, scopes, meta } = await discover();
  const redirect = `http://127.0.0.1:${PORT}/callback`;
  const reg = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Impasse second test client', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }),
  });
  if (!reg.ok) throw new Error(`client registration -> ${reg.status} ${scrub((await reg.text()).slice(0, 300))}`);
  const client = await reg.json();
  const verifier = b64(randomBytes(32));
  const state = b64(randomBytes(16));
  const url = new URL(meta.authorization_endpoint);
  for (const [k, v] of Object.entries({
    response_type: 'code', client_id: client.client_id, redirect_uri: redirect, state, scope: scopes, resource,
    code_challenge: b64(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', prompt: 'consent',
  })) url.searchParams.set(k, v);

  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const { pathname, searchParams: q } = new URL(req.url ?? '/', redirect);
      if (pathname === '/start') {
        res.writeHead(302, { location: url.href, 'cache-control': 'no-store' }).end();
        return;
      }
      if (pathname !== '/callback' || q.get('state') !== state) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' }).end(q.get('code') ? 'Approved. You can close this window.' : 'Not approved.');
      server.close();
      if (q.get('code')) resolve(q.get('code'));
      else reject(new Error(`authorization refused: ${scrub(String(q.get('error')))}`));
    });
    server.listen(PORT, '127.0.0.1', () => {
      console.log('\nOpen this address in a browser window signed in as the SECOND account (B), then approve:\n');
      console.log(`http://127.0.0.1:${PORT}/start\n`);
    });
    server.on('error', reject);
  });

  let refresh = '';
  const grant = async (/** @type {Record<string,string>} */ fields) => {
    const tok = await fetch(meta.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...fields, client_id: client.client_id, resource }),
    });
    if (!tok.ok) throw new Error(`token request (${fields.grant_type}) -> ${tok.status} ${scrub((await tok.text()).slice(0, 300))}`);
    const body = await tok.json();
    refresh = body.refresh_token ?? refresh;
    return String(body.access_token);
  };
  return {
    access: await grant({ grant_type: 'authorization_code', code: String(code), redirect_uri: redirect, code_verifier: verifier }),
    renew: () => grant({ grant_type: 'refresh_token', refresh_token: refresh }),
  };
}

/** Minimal streamable-HTTP MCP client. @param {{access:string, renew:()=>Promise<string>}} auth */
function mcp(auth) {
  let token = auth.access;
  let id = 0;
  let session = null;
  return async (/** @type {string} */ method, /** @type {any} */ params, notify = false) => {
    const msg = { jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notify ? {} : { id: ++id }) };
    const send = () =>
      fetch(MCP, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(session ? { 'mcp-session-id': session } : {}) },
        body: JSON.stringify(msg),
      });
    let r = await send();
    if (r.status === 401) {
      token = await auth.renew();
      r = await send();
    }
    session = r.headers.get('mcp-session-id') ?? session;
    const text = await r.text();
    if (notify) return null;
    if (!r.ok) return { httpStatus: r.status, body: text.slice(0, 500) };
    if (!(r.headers.get('content-type') ?? '').includes('text/event-stream')) return JSON.parse(text);
    const events = text.split(/\r?\n\r?\n/).map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join(''));
    return events.filter(Boolean).map((d) => JSON.parse(d)).find((m) => m.id === msg.id) ?? { error: 'no response in stream' };
  };
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  rmSync(join(DIR, 'stop'), { force: true });
  const call = mcp(await authorize());
  const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'impasse-second-client', version: '1.0.0' } });
  if (!init?.result) throw new Error(`initialize failed: ${scrub(JSON.stringify(init).slice(0, 300))}`);
  await call('notifications/initialized', undefined, true);
  writeFileSync(join(DIR, 'ready'), new Date().toISOString());
  console.log('Connected. Leave this window open; requests are served from .harness/mcp-b/.');
  const until = Date.now() + LIFETIME_MS;
  while (Date.now() < until && !existsSync(join(DIR, 'stop'))) {
    for (const f of readdirSync(DIR).filter((n) => n.endsWith('.req.json'))) {
      const path = join(DIR, f);
      const name = f.slice(0, -'.req.json'.length);
      let out;
      try {
        const req = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
        rmSync(path);
        if (req.method !== 'tools/list' && req.method !== 'tools/call') throw new Error('method must be tools/list or tools/call');
        if (req.notBefore) await sleep(Math.max(0, Math.min(120_000, req.notBefore - Date.now())));
        const sentAt = Date.now();
        out = { sentAt, response: await call(req.method, req.params ?? {}), receivedAt: Date.now() };
      } catch (e) {
        rmSync(path, { force: true });
        out = { error: String(/** @type {any} */ (e)?.message ?? e).slice(0, 300) };
      }
      writeFileSync(join(DIR, `${name}.tmp`), scrub(JSON.stringify(out, null, 2)));
      renameSync(join(DIR, `${name}.tmp`), join(DIR, `${name}.res.json`));
      console.log(`served ${name}`);
    }
    await sleep(250);
  }
  rmSync(join(DIR, 'ready'), { force: true });
  console.log('Second client stopped.');
}

main().catch((e) => {
  console.error(`Second client failed: ${scrub(String(e?.message ?? e))}`);
  process.exitCode = 1;
});
