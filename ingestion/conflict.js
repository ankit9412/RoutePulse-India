import crypto from 'node:crypto';

const DEFAULT_TOLERANCE_PCT = {
  freight_rate: 0.01,   // 1% spread between lane rate sources
  fuel: 0.005,          // 0.5% spread between fuel sources
  macro_index: 0.0005,  // 0.05% spread (catches real ECB vs Open ER USD/INR differences!)
  vehicle_sales: 0.02,  // 2% spread
  demand_proxy: 0.05,   // 5% spread
  toll_policy: 0.005,
};

export function makeConflictGroupId(scopeKey, observedAt, idA, idB) {
  const ordered = [idA, idB].sort().join('|');
  const hash = crypto
    .createHash('sha1')
    .update(`${scopeKey}|${observedAt}|${ordered}`)
    .digest('hex')
    .slice(0, 12);
  return `cfg_${hash}`;
}

/**
 * Pairwise conflict detector across distinct sources reporting the same
 * (corridor_or_scope, signal_type, normalized_unit, observed_at date).
 * Never averages or overwrites conflicting values: links both records with conflict_group_id.
 */
export function detectConflicts(signals, customTolerances = {}) {
  const updatedSignals = signals.map((s) => ({ ...s, conflict_group_id: s.conflict_group_id || null }));
  const byKey = new Map();

  for (let i = 0; i < updatedSignals.length; i += 1) {
    const s = updatedSignals[i];
    if (s.tier === 'missing' || s.normalized_value === null || s.normalized_value === undefined) {
      continue;
    }
    const val = Number(s.normalized_value);
    if (!Number.isFinite(val)) continue;
    const dateKey = String(s.observed_at || '').slice(0, 10);
    if (!dateKey) continue;
    const scopeKey = `${s.corridor_or_scope}|${s.signal_type}|${s.normalized_unit}`;
    const bucketKey = `${scopeKey}|${dateKey}`;
    if (!byKey.has(bucketKey)) {
      byKey.set(bucketKey, { scopeKey, observedAt: dateKey, signalType: s.signal_type, items: [] });
    }
    byKey.get(bucketKey).items.push(i);
  }

  const conflicts = [];
  const tolerances = { ...DEFAULT_TOLERANCE_PCT, ...customTolerances };

  for (const bucket of byKey.values()) {
    const { scopeKey, observedAt, signalType, items } = bucket;
    if (items.length < 2) continue;

    // Sort deterministically by source_id then signal id
    items.sort((iA, iB) => {
      const a = updatedSignals[iA];
      const b = updatedSignals[iB];
      return `${a.source_id}:${a.id}`.localeCompare(`${b.source_id}:${b.id}`);
    });

    const tol = tolerances[signalType] ?? 0.01;
    for (let x = 0; x < items.length; x += 1) {
      for (let y = x + 1; y < items.length; y += 1) {
        const idxA = items[x];
        const idxB = items[y];
        const a = updatedSignals[idxA];
        const b = updatedSignals[idxB];
        if (a.source_id === b.source_id) continue;

        const valA = Number(a.normalized_value);
        const valB = Number(b.normalized_value);
        const deltaAbs = Number((valB - valA).toFixed(4));
        const base = Math.max(Math.abs(valA), 1e-9);
        const relDiff = Math.abs(valB - valA) / Math.max(Math.abs(valA), Math.abs(valB), 1e-9);
        if (relDiff < tol) continue;

        const deltaPct = Number((((valB - valA) / base) * 100).toFixed(4));
        const conflictGroupId = makeConflictGroupId(scopeKey, observedAt, a.id, b.id);

        updatedSignals[idxA].conflict_group_id = conflictGroupId;
        updatedSignals[idxB].conflict_group_id = conflictGroupId;

        conflicts.push({
          conflict_group_id: conflictGroupId,
          scope_key: scopeKey,
          observed_at: observedAt,
          signal_a_id: a.id,
          signal_b_id: b.id,
          delta_abs: deltaAbs,
          delta_pct: deltaPct,
          resolution_note: `Both observations preserved (no silent averaging). ${a.source_id} reported ${valA} ${a.normalized_unit} vs ${b.source_id} reported ${valB} ${b.normalized_unit} (spread ${deltaPct >= 0 ? '+' : ''}${deltaPct}%).`,
        });
      }
    }
  }

  return { signals: updatedSignals, conflicts };
}
