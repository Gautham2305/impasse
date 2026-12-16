// Which owner actions a commitment offers. Pure, so it is tested with node; the
// services (src/services/commitments.js) enforce the same rules on the server.

/**
 * @param {any} c a caller-visible commitment from the client model
 * @param {string[]} [flags] reading flags from the scope's attention list
 */
export function ownerActions(c, flags = []) {
  const none = { confirm: false, dismiss: false, lever: false, promise: false, note: null };
  if (!c.mine || c.status === 'DISMISSED' || c.status === 'SOURCE_DELETED') return none;
  if (c.status !== 'CONFIRMED') {
    if (c.source?.type !== 'text') return none;
    const unit = flags.includes('UNSUPPORTED_UNIT');
    return { ...none, confirm: !unit, dismiss: true, note: unit ? 'This reading counts business days. Edit the page to state calendar days, then confirm.' : null };
  }
  return { ...none, dismiss: c.source?.type === 'text', lever: true, promise: c.kind === 'DEADLINE' };
}

/** Readings waiting on someone first, then the rest in a stable order. @param {any[]} commitments */
export function ownedByCaller(commitments) {
  return commitments
    .filter((c) => c.mine && c.status !== 'DISMISSED' && c.status !== 'SOURCE_DELETED')
    .sort((a, b) => Number(a.status === 'CONFIRMED') - Number(b.status === 'CONFIRMED') || (a.id < b.id ? -1 : 1));
}
