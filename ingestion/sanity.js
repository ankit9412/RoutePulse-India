const VALID_TIERS = new Set(['reported', 'proxy', 'missing']);
const VALID_CADENCES = new Set(['daily', 'fortnightly', 'monthly', 'quarterly', 'event']);
const VALID_SIGNAL_TYPES = new Set([
  'freight_rate',
  'fuel',
  'commodity_price',
  'weather_disruption',
  'corridor_route',
  'toll_policy',
  'policy_news',
  'vehicle_sales',
  'demand_proxy',
  'macro_index',
]);

// Signal types that must never carry negative numbers
const NON_NEGATIVE_TYPES = new Set([
  'freight_rate',
  'fuel',
  'commodity_price',
  'weather_disruption',
  'corridor_route',
  'vehicle_sales',
]);

export function daysBetweenIso(observedAt, referenceDate = new Date()) {
  if (!observedAt) return null;
  const obs = new Date(observedAt.length === 10 ? `${observedAt}T00:00:00Z` : observedAt);
  if (Number.isNaN(obs.getTime())) return null;
  const diffMs = referenceDate.getTime() - obs.getTime();
  return Math.max(0, Math.floor(diffMs / 86400000));
}

export function validateSignalRecord(record, { expectedMaxLagDays = null, now = new Date() } = {}) {
  const errors = [];
  const warnings = [];

  if (!record || typeof record !== 'object') {
    return { valid: false, errors: ['Record must be an object'], warnings, lagDays: null };
  }

  if (!record.source_id) errors.push('Missing source_id');
  if (!record.corridor_or_scope) errors.push('Missing corridor_or_scope');
  if (!VALID_SIGNAL_TYPES.has(record.signal_type)) {
    errors.push(`Invalid signal_type: ${record.signal_type}`);
  }
  if (!VALID_TIERS.has(record.tier)) {
    errors.push(`Invalid tier: ${record.tier}`);
  }
  if (!VALID_CADENCES.has(record.cadence)) {
    errors.push(`Invalid cadence: ${record.cadence}`);
  }

  let lagDays = null;
  if (record.observed_at) {
    const parsedDate = new Date(
      record.observed_at.length === 10 ? `${record.observed_at}T00:00:00Z` : record.observed_at
    );
    if (Number.isNaN(parsedDate.getTime())) {
      errors.push(`Invalid observed_at date: ${record.observed_at}`);
    } else {
      lagDays = daysBetweenIso(record.observed_at, now);
      if (parsedDate.getTime() > now.getTime() + 2 * 86400000) {
        errors.push(`Future observed_at timestamp rejected: ${record.observed_at}`);
      }
      if (expectedMaxLagDays !== null && lagDays > expectedMaxLagDays) {
        warnings.push(`Stale observation: ${lagDays}d old (threshold ${expectedMaxLagDays}d)`);
      }
    }
  } else if (record.tier !== 'missing') {
    errors.push('Missing observed_at for non-missing signal');
  }

  if (record.tier !== 'missing') {
    const num = Number(record.value);
    if (record.value === null || record.value === undefined || !Number.isFinite(num)) {
      errors.push(`Invalid non-numeric value: ${record.value}`);
    } else if (NON_NEGATIVE_TYPES.has(record.signal_type) && num < 0) {
      errors.push(`Negative value rejected for ${record.signal_type}: ${num}`);
    } else if (record.signal_type === 'macro_index' && record.unit === 'INR/USD' && (num <= 20 || num >= 200)) {
      errors.push(`Implausible INR/USD FX rate rejected: ${num}`);
    } else if (record.signal_type === 'fuel' && record.unit === 'USD/bbl' && (num <= 5 || num >= 300)) {
      errors.push(`Implausible Brent crude USD/bbl rejected: ${num}`);
    } else if (record.signal_type === 'fuel' && record.unit === 'INR/L' && (num <= 30 || num >= 250)) {
      errors.push(`Implausible retail diesel INR/L rejected: ${num}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    lagDays,
  };
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

/**
 * Deterministic IQR + z-score outlier tagging.
 * Flags suspicious spikes/drops without ever deleting or silently altering the source observation.
 */
export function flagOutliers(signals) {
  const result = signals.map((s) => ({ ...s, is_outlier: s.is_outlier ? 1 : 0 }));
  const groups = new Map();

  // Skip outlier detection on discrete event-sentiment scores (-1/0/+1) and static route distances
  const SKIP_OUTLIER_TYPES = new Set(['policy_news', 'toll_policy', 'corridor_route']);

  for (let i = 0; i < result.length; i += 1) {
    const row = result[i];
    if (row.tier === 'missing' || row.normalized_value === null || row.normalized_value === undefined) {
      continue;
    }
    if (SKIP_OUTLIER_TYPES.has(row.signal_type)) continue;
    const val = Number(row.normalized_value);
    if (!Number.isFinite(val)) continue;
    // For commodity prices, group strictly by market + commodity (NEVER compare Garlic vs Paddy!)
    const entityKey =
      row.signal_type === 'commodity_price'
        ? `${row.corridor_or_scope}|${row.destination || row.origin || 'crop'}`
        : `${row.corridor_or_scope}|${row.normalized_unit}`;
    const key = `${row.signal_type}|${row.normalized_unit}|${entityKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }

  // Fallback pooling ONLY for homogeneous numeric series (never pool different crops or macro indicators!)
  const ALLOW_POOL_TYPES = new Set(['freight_rate', 'weather_disruption', 'demand_proxy']);
  const smallGroups = [];
  for (const [key, indices] of groups.entries()) {
    const sigType = key.split('|')[0];
    if (indices.length < 4 && ALLOW_POOL_TYPES.has(sigType)) {
      smallGroups.push([key, indices]);
    }
  }
  for (const [oldKey, indices] of smallGroups) {
    groups.delete(oldKey);
    const parts = oldKey.split('|');
    const pooledKey = `${parts[0]}|${parts[1]}|__POOLED__`;
    if (!groups.has(pooledKey)) groups.set(pooledKey, []);
    groups.get(pooledKey).push(...indices);
  }

  for (const indices of groups.values()) {
    if (indices.length < 4) continue;
    const values = indices.map((idx) => Number(result[idx].normalized_value));
    const sorted = [...values].sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lowerIqr = q1 - 1.5 * iqr;
    const upperIqr = q3 + 1.5 * iqr;

    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    const std = Math.sqrt(variance);

    for (const idx of indices) {
      const val = Number(result[idx].normalized_value);
      const reasons = [];
      if (iqr > 0 && (val < lowerIqr || val > upperIqr)) {
        reasons.push(`IQR fence [${lowerIqr.toFixed(2)}, ${upperIqr.toFixed(2)}]`);
      }
      if (indices.length >= 5 && std > 0) {
        const z = (val - mean) / std;
        if (Math.abs(z) >= 2.5) {
          reasons.push(`z-score=${z.toFixed(2)}`);
        }
      }
      if (reasons.length > 0) {
        result[idx].is_outlier = 1;
        const noteTag = `Outlier flagged (${reasons.join(', ')})`;
        if (!String(result[idx].confidence_note || '').includes(noteTag)) {
          result[idx].confidence_note = [result[idx].confidence_note, noteTag].filter(Boolean).join(' · ');
        }
      }
    }
  }

  return result;
}
