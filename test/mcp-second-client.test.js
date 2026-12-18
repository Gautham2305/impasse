// @ts-check
// The second test client against a stand-in authorization and MCP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const until = async (/** @type {() => any} */ check) => {
  for (let i = 0; i < 200; i++) {
    const v = await check();
    if (v) return v;
    await sleep(50);
  }
  throw new Error('timed out');
};

test('second client asks for the scopes Atlassian requires, offers a short start address, and renews an expired token', async () => {
  /** @type {any} */ let registration;
  const grants = [];
  let origin = '';
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const json = (/** @type {number} */ status, /** @type {any} */ v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      const path = new URL(req.url ?? '/', origin).pathname;
      if (path === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${origin}/mcp`, authorization_servers: [`${origin}/as`], scopes_supported: ['read:me', 'read:account', 'offline_access', 'read:jira-work'] });
      if (path === '/.well-known/oauth-authorization-server/as') return json(200, { authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register` });
      if (path === '/register') {
        registration = JSON.parse(body);
        return json(201, { client_id: 'mock-client' });
      }
      if (path === '/token') {
        const p = new URLSearchParams(body);
        grants.push(p.get('grant_type'));
        return json(200, { access_token: `secret-access-${grants.length}`, refresh_token: 'secret-refresh' });
      }
      const msg = JSON.parse(body);
      // The first access token stops working after connecting.
      if (msg.method === 'tools/list' && req.headers.authorization === 'Bearer secret-access-1') return json(401, {});
      if (msg.id === undefined) return res.writeHead(202).end();
      return json(200, { jsonrpc: '2.0', id: msg.id, result: msg.method === 'tools/list' ? { tools: [{ name: 'mock-tool' }] } : {} });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  origin = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  const free = createServer();
  await new Promise((r) => free.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {any} */ (free.address()).port;
  await new Promise((r) => free.close(r));

  const dir = mkdtempSync(join(tmpdir(), 'impasse-mcp-'));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../tools/mcp-second-client.mjs', import.meta.url))], { env: { ...process.env, IMPASSE_MCP_URL: `${origin}/mcp`, IMPASSE_MCP_DIR: dir, IMPASSE_MCP_PORT: String(port) } });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  try {
    await until(() => out.includes('/start'));
    assert.ok(out.includes(`http://127.0.0.1:${port}/start`), out);
    assert.ok(!out.includes('code_challenge'), 'the long address is not there to be copied by hand');
    const start = await fetch(`http://127.0.0.1:${port}/start`, { redirect: 'manual' });
    assert.equal(start.status, 302);
    const to = new URL(start.headers.get('location') ?? '');
    assert.equal(to.origin + to.pathname, `${origin}/authorize`);
    assert.deepEqual(to.searchParams.get('scope')?.split(' ').sort(), ['offline_access', 'read:account', 'read:jira-work', 'read:me']);
    assert.deepEqual(registration.grant_types, ['authorization_code', 'refresh_token']);
    assert.equal(registration.redirect_uris[0], to.searchParams.get('redirect_uri'));
    await fetch(`http://127.0.0.1:${port}/callback?code=abc&state=${to.searchParams.get('state')}`);
    await until(() => existsSync(join(dir, 'ready')));
    writeFileSync(join(dir, 'a.req.json'), JSON.stringify({ method: 'tools/list' }));
    await until(() => existsSync(join(dir, 'a.res.json')));
    assert.equal(JSON.parse(readFileSync(join(dir, 'a.res.json'), 'utf8')).response.result.tools[0].name, 'mock-tool');
    assert.deepEqual(grants, ['authorization_code', 'refresh_token']);
    assert.ok(!out.includes('secret-'), 'tokens are never printed');
  } finally {
    child.kill();
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
