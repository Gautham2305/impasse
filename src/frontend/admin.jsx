import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, CodeBlock, DynamicTable, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const usd = (micros) => `$${(Number(micros || 0) / 1e6).toFixed(4)}`;

function App() {
  const [r, setR] = useState(/** @type {any} */ (null));
  const [msg, setMsg] = useState(null);
  const load = () => invoke('admin-overview').then(setR).catch(() => setR({ ok: false, summary: "Couldn't reach Impasse." }));
  useEffect(() => { load(); }, []);
  if (!r) return <Spinner label="Loading" />;
  if (!r.ok) return <SectionMessage appearance="error"><Text>{r.summary}</Text></SectionMessage>;
  const d = r.data;
  const act = async (fn, payload, done) => {
    const x = /** @type {any} */ (await invoke(fn, payload).catch(() => ({ ok: false, summary: "Couldn't reach Impasse." })));
    setMsg(x.ok ? done : x.summary);
    load();
  };
  return (
    <Stack space="space.300">
      <Heading size="large">Impasse administration</Heading>
      {msg && <SectionMessage appearance="information"><Text>{msg}</Text></SectionMessage>}

      <Stack space="space.100">
        <Heading size="small">Ledger</Heading>
        <Text>{d.ledger ? `Version ${d.ledger.version} · ${Math.round(d.ledger.bytes / 1024)} KiB of 200 KiB` : 'Empty: no commitments recorded yet.'}</Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Receipt signing keys</Heading>
        <Text>Receipts are signed with this site's key. To check a receipt outside Impasse, give the verifier the public key below: a signature alone proves a receipt is intact, not that this site issued it.</Text>
        <DynamicTable
          head={{ cells: [{ key: 'kid', content: 'Key id' }, { key: 'state', content: 'State' }, { key: 'alg', content: 'Algorithm' }] }}
          rows={(d.keys ?? []).map((k) => ({ key: k.kid, cells: [{ key: 'kid', content: k.kid }, { key: 'state', content: <Lozenge appearance={k.active ? 'success' : 'default'}>{k.active ? 'Active' : k.revokedAt ? 'Revoked' : 'Retired'}</Lozenge> }, { key: 'alg', content: k.alg }] }))}
          emptyView={<Text>No key yet. One is created when the first receipt is issued.</Text>}
        />
        {(d.keys ?? []).filter((k) => k.publicKey && !k.revokedAt).map((k) => (
          <Stack key={k.kid} space="space.050">
            <Text>{k.active ? 'Active' : 'Retired'} key {k.kid}: public key (base64 SPKI) for tools/verify-receipt.mjs --pubkey{k.active ? '' : '. Receipts signed before the last rotation use this one.'}</Text>
            <CodeBlock language="text" text={k.publicKey} showLineNumbers={false} />
          </Stack>
        ))}
        <Inline><Button onClick={() => act('admin-rotate-key', {}, 'Key rotated. Earlier receipts still verify with retired keys.')}>Rotate key</Button></Inline>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">AI extraction budget</Heading>
        <Text>{d.llm ? `${usd(d.llm.spentMicros)} spent, ${usd(d.llm.reservedMicros)} reserved, of ${usd(d.llm.capMicros)}${d.llm.killed ? ' · switched off' : ''}` : 'Off on this site. Discovery uses the deterministic extractor.'}</Text>
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Jobs that stopped retrying</Heading>
        {d.deadJobs.length === 0 && <Text>None.</Text>}
        {d.deadJobs.map((j) => (
          <Inline key={j.key} space="space.100" alignBlock="center">
            <Text>{j.type} · {j.attempt} attempts</Text>
            <Button appearance="subtle" onClick={() => act('admin-retry-job', { key: j.key }, 'Queued again.')}>Retry</Button>
          </Inline>
        ))}
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Agents (external MCP)</Heading>
        <Text>A site admin enables external MCP for Impasse in Atlassian Administration. Agents then connect to the Impasse MCP endpoint with OAuth and act with their user's permissions.</Text>
      </Stack>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
