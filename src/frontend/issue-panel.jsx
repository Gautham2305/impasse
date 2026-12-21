import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, DynamicTable, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';

/** @returns {[string, any]} */
const verdict = (f) => (f === 'HOLDS' ? ['Feasible', 'success'] : f === 'IMPOSSIBLE' ? ['Conflict', 'removed'] : ['Out of range', 'moved']);
/** Day counts in words (a negative lag is an overlap); dates stay as recorded. */
const amount = (v) => (typeof v !== 'number' ? String(v) : v < 0 ? `${-v}-day overlap` : `${v} ${v === 1 ? 'day' : 'days'}`);

const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'border.radius.200', padding: 'space.200' });

function Approval({ a, onDone }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const decide = async (decision) => {
    setBusy(true);
    const r = await invoke('impasse-approve', { proposalId: a.proposalId, decision, bindingHash: decision === 'approve' ? a.bindingHash : undefined }).catch(() => ({ ok: false, summary: "Couldn't reach Impasse. Try again." }));
    setBusy(false);
    setResult(r);
    onDone();
  };
  const [after, afterTone] = a.preview ? verdict(a.preview.feasibility) : [null, null];
  return (
    <Box xcss={card}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="xsmall">Your approval is needed</Heading>
          <Lozenge>Revision {a.revision}</Lozenge>
        </Inline>
        <DynamicTable
          head={{ cells: [{ key: 'c', content: 'Commitment' }, { key: 'n', content: 'Now' }, { key: 'p', content: 'Proposed' }] }}
          rows={a.changes.map((c, i) => ({
            key: String(i),
            cells: c.op === 'edit'
              ? [{ key: 'c', content: c.label }, { key: 'n', content: amount(c.from) }, { key: 'p', content: <Strong>{amount(c.value)}</Strong> }]
              : [{ key: 'c', content: `New ${String(c.kind).toLowerCase()} commitment` }, { key: 'n', content: '—' }, { key: 'p', content: <Strong>{String(c.value)}</Strong> }],
          }))}
        />
        {a.includesChangesYouCannotView && <SectionMessage appearance="warning" title="Includes changes you can't view"><Text>They are part of the same agreement. Your approval covers the whole agreement.</Text></SectionMessage>}
        {after && (
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text>If accepted:</Text>
            <Lozenge appearance={afterTone}>{after}</Lozenge>
            <Text>{a.preview.headline}</Text>
          </Inline>
        )}
        <Text>{a.notice}</Text>
        {a.bindingCode && <Text>Binding code <Strong>{a.bindingCode}</Strong> identifies this exact revision.</Text>}
        {a.canApprove === false && a.cannotApproveReason && <SectionMessage appearance="warning" title="You can't approve this"><Text>{a.cannotApproveReason}</Text></SectionMessage>}
        {result ? (
          <SectionMessage appearance={result.ok ? 'success' : 'error'}><Text>{result.summary}</Text></SectionMessage>
        ) : (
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
  if (!r.ok) return <SectionMessage appearance="error" title="Commitments couldn't be loaded"><Text>{r.summary ?? 'Reload the work item to try again.'}</Text></SectionMessage>;
  const d = r.data;
  return (
    <Stack space="space.250">
      {d.approvals.map((a) => <Approval key={a.proposalId} a={a} onDone={load} />)}

      {d.scopes.length > 0 && (
        <Stack space="space.100">
          <Heading size="xsmall">Analyses that include this work item</Heading>
          {d.scopes.map((s) => {
            const [label, tone] = verdict(s.feasibility);
            return (
              <Inline key={s.id} space="space.100" alignBlock="center" shouldWrap>
                <Lozenge appearance={tone}>{label}</Lozenge>
                <Strong>{s.name}</Strong>
                <Text>{s.headline}</Text>
              </Inline>
            );
          })}
        </Stack>
      )}

      <Stack space="space.100">
        <Heading size="xsmall">Commitments on this work item</Heading>
        {d.commitments.length === 0 && <Text>None that you can view. Add this work item to an analysis in Apps, Impasse, to check its dates against other teams' commitments.</Text>}
        {d.commitments.map((c) => (
          <Inline key={c.cid} space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance={c.strength === 'NEGOTIABLE' ? 'inprogress' : 'default'}>{c.strength === 'NEGOTIABLE' ? `Negotiable${c.flex ? ` ±${c.flex}d` : ''}` : 'Fixed'}</Lozenge>
            <Text>{c.text}</Text>
            {c.status === 'UNCONFIRMED' && <Lozenge appearance="moved">Unconfirmed</Lozenge>}
          </Inline>
        ))}
      </Stack>
      <Text size="small" color="color.text.subtlest">Covers commitments you can view.</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
