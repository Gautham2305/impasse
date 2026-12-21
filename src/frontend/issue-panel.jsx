import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const tone = (f) => (f === 'HOLDS' ? 'success' : f === 'IMPOSSIBLE' ? 'removed' : 'moved');

function Approval({ a, onDone }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const decide = async (decision) => {
    setBusy(true);
    const r = await invoke('impasse-approve', { proposalId: a.proposalId, decision, bindingHash: decision === 'approve' ? a.bindingHash : undefined }).catch(() => ({ ok: false, summary: "Couldn't reach Impasse." }));
    setBusy(false);
    setResult(r);
    onDone();
  };
  return (
    <Box padding="space.150" backgroundColor="color.background.discovery">
      <Stack space="space.100">
        <Strong>Your approval is needed: proposal revision {a.revision}</Strong>
        {a.changes.map((c, i) => <Text key={i}>{c.op === 'edit' ? `${c.label}: ${c.from} → ${c.value}` : `New ${String(c.kind).toLowerCase()} commitment`}</Text>)}
        {a.includesChangesYouCannotView && <Text>Includes changes you can't view.</Text>}
        <Text>{a.notice}</Text>
        {a.canApprove === false && a.cannotApproveReason && <SectionMessage appearance="warning"><Text>{a.cannotApproveReason}</Text></SectionMessage>}
        {a.bindingCode && <Text>Binding code {a.bindingCode}</Text>}
        {result ? <Text>{result.summary}</Text> : (
          <Inline space="space.100">
            {a.canApprove !== false && <Button appearance="primary" isDisabled={busy} onClick={() => decide('approve')}>Approve revision {a.revision}</Button>}
            <Button isDisabled={busy} onClick={() => decide('decline')}>Decline</Button>
          </Inline>
        )}
      </Stack>
    </Box>
  );
}

function App() {
  const [r, setR] = useState(null);
  const load = () => invoke('issue-commitments').then(setR).catch(() => setR({ ok: false }));
  useEffect(() => { load(); }, []);
  if (!r) return <Spinner label="Loading commitments" />;
  if (!r.ok) return <SectionMessage appearance="error"><Text>{r.summary ?? "Couldn't load commitments."}</Text></SectionMessage>;
  const d = r.data;
  return (
    <Stack space="space.200">
      {d.approvals.map((a) => <Approval key={a.proposalId} a={a} onDone={load} />)}
      {d.scopes.map((s) => (
        <Inline key={s.id} space="space.100" alignBlock="center">
          <Lozenge appearance={tone(s.feasibility)}>{s.feasibility === 'HOLDS' ? 'Holds' : s.feasibility === 'IMPOSSIBLE' ? 'Impossible' : s.feasibility}</Lozenge>
          <Text>{s.name}: {s.headline}</Text>
        </Inline>
      ))}
      <Stack space="space.075">
        <Heading size="xsmall">Commitments on this issue</Heading>
        {d.commitments.length === 0 && <Text>No commitments you can view involve this issue.</Text>}
        {d.commitments.map((c) => (
          <Inline key={c.cid} space="space.100" alignBlock="center">
            <Lozenge appearance={c.strength === 'NEGOTIABLE' ? 'inprogress' : 'default'}>{c.strength === 'NEGOTIABLE' ? 'Negotiable' : 'Hard'}</Lozenge>
            <Text>{c.text}</Text>
            {c.status === 'UNCONFIRMED' && <Lozenge appearance="moved">Unconfirmed</Lozenge>}
          </Inline>
        ))}
      </Stack>
      <Text>Covers commitments you can view.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
