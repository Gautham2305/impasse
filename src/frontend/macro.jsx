import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Inline, Label, Lozenge, RadioGroup, SectionMessage, Select, Stack, Strong, Text, Textfield, UserPicker, useConfig } from '@forge/react';
import { invoke } from '@forge/bridge';

const KINDS = [
  { label: 'Deadline: finish on or before a date', value: 'DEADLINE' },
  { label: 'Release: start no earlier than a date', value: 'RELEASE' },
  { label: 'Precedence: at least N days after another issue', value: 'PRECEDENCE' },
  { label: 'Maximum gap: at most N days after another issue', value: 'MAX_GAP' },
];
const POINTS = [{ label: 'finishes', value: 'finish' }, { label: 'starts', value: 'start' }];

/** Plain-language reading of the configured commitment (as the page reader sees it). */
function describe(c) {
  const to = `${c.subjectKey || '?'} ${c.toPoint === 'start' ? 'starts' : 'finishes'}`;
  const from = `${c.fromKey || '?'} ${c.fromPoint === 'start' ? 'starts' : 'finishes'}`;
  switch (c.kind) {
    case 'DEADLINE': return `${c.subjectKey || '?'} ${c.toPoint === 'start' ? 'starts' : 'finishes'} on or before ${c.value || '?'}`;
    case 'RELEASE': return `${c.subjectKey || '?'} ${c.toPoint === 'start' ? 'starts' : 'finishes'} no earlier than ${c.value || '?'}`;
    case 'PRECEDENCE': return `${to} at least ${c.value || '?'} days after ${from}`;
    case 'MAX_GAP': return `${to} at most ${c.value || '?'} days after ${from}`;
    default: return null;
  }
}

const tone = (f) => (f === 'HOLDS' ? 'success' : f === 'IMPOSSIBLE' ? 'removed' : 'moved');

function App() {
  const config = useConfig();
  const [status, setStatus] = useState(null);
  useEffect(() => {
    invoke('macro-status').then(setStatus).catch(() => setStatus({ ok: false }));
  }, [config]);
  const text = config ? describe(config) : null;
  if (!text) {
    return (
      <SectionMessage title="Configure this commitment" appearance="information">
        <Text>While editing the page, select the macro and choose the pencil icon to state the commitment.</Text>
      </SectionMessage>
    );
  }
  const s = status?.ok ? status.data : null;
  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance={config.strength === 'NEGOTIABLE' ? 'inprogress' : 'default'}>{config.strength === 'NEGOTIABLE' ? `Negotiable ±${config.flex || 0} days` : 'Hard'}</Lozenge>
          <Strong>{config.label || 'Commitment'}</Strong>
        </Inline>
        <Text>{text}</Text>
        {!status && <Text>Checking…</Text>}
        {status && !s && <Text>Couldn't check this commitment right now.</Text>}
        {s && !s.recorded && <Text>Not in an Impasse scope yet. Include this page in a scope to check it against other commitments.</Text>}
        {s && s.recorded && s.scopes.length === 0 && <Text>Recorded. Not in a scope you can view.</Text>}
        {s && s.scopes.map((sc) => (
          <Inline key={sc.id} space="space.100" alignBlock="center">
            <Lozenge appearance={tone(sc.feasibility)}>{sc.feasibility === 'HOLDS' ? 'Holds' : sc.feasibility === 'IMPOSSIBLE' ? 'Impossible' : sc.feasibility}</Lozenge>
            <Text>{sc.name}: {sc.headline}</Text>
          </Inline>
        ))}
        {s && <Text>Covers commitments you can view.</Text>}
      </Stack>
    </Box>
  );
}

function Config() {
  return (
    <>
      <Label labelFor="label">Name</Label>
      <Textfield name="label" placeholder="Legal review after engineering" />
      <Label labelFor="kind">Kind</Label>
      <Select name="kind" options={KINDS} defaultValue={KINDS[2]} />
      <Label labelFor="subjectKey">Issue this commitment is about</Label>
      <Textfield name="subjectKey" placeholder="LEGAL-7" />
      <Label labelFor="toPoint">That issue</Label>
      <RadioGroup name="toPoint" options={POINTS} defaultValue="start" />
      <Label labelFor="fromKey">Other issue (precedence and maximum gap)</Label>
      <Textfield name="fromKey" placeholder="PLAT-101" />
      <Label labelFor="fromPoint">Other issue</Label>
      <RadioGroup name="fromPoint" options={POINTS} defaultValue="finish" />
      <Label labelFor="value">Days, or a date as YYYY-MM-DD</Label>
      <Textfield name="value" placeholder="10" />
      <Label labelFor="strength">Strength</Label>
      <RadioGroup name="strength" options={[{ label: 'Hard', value: 'HARD' }, { label: 'Negotiable', value: 'NEGOTIABLE' }]} defaultValue="HARD" />
      <Label labelFor="flex">Negotiable by up to (days)</Label>
      <Textfield name="flex" placeholder="0" />
      <Label labelFor="ownerAccountId">Owner</Label>
      <UserPicker name="ownerAccountId" placeholder="Who answers for this commitment" />
    </>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
ForgeReconciler.addConfig(<Config />);
