const UNIT_ALIASES = {
  '₹/l': 'INR/L',
  'rs/l': 'INR/L',
  'inr/l': 'INR/L',
  'inr/litre': 'INR/L',
  'inr/liter': 'INR/L',
  'usd/bbl': 'USD/bbl',
  'usd/barrel': 'USD/bbl',
  'inr/usd': 'INR/USD',
  'usd_inr': 'INR/USD',
  'inr/trip': 'INR/trip',
  '₹/trip': 'INR/trip',
  'inr/mt': 'INR/MT',
  'inr/tonne': 'INR/MT',
  'inr/mt-km': 'INR/MT-km',
  'inr/t-km': 'INR/MT-km',
  'inr/km': 'INR/km',
  '%': '%',
  'pct': '%',
  'percent': '%',
  'score_1_5': 'score_1_5',
  'index': 'index',
  'vehicles': 'vehicles',
  'mm': 'mm',
  'mm/day': 'mm/day',
  'disruption_idx': 'disruption_idx',
  'none': 'none',
};

export function canonicalUnit(rawUnit) {
  if (!rawUnit || typeof rawUnit !== 'string') return 'unknown';
  const key = rawUnit.trim().toLowerCase();
  return UNIT_ALIASES[key] || rawUnit.trim();
}

export function roundNum(value, decimals = 4) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Deterministic unit normalizer.
 * Converts raw freight, fuel, FX, weather, and macro values into canonical units.
 * Never fabricates missing distance/payload assumptions silently: logs conversion_note.
 */
export function normalizeSignalValue({
  signal_type,
  value,
  unit,
  tier = 'reported',
  distance_km = null,
  payload_mt = 16,
}) {
  const cUnit = canonicalUnit(unit);

  if (tier === 'missing' || value === null || value === undefined || value === '') {
    return {
      normalized_value: null,
      normalized_unit: cUnit === 'unknown' ? 'INR/MT-km' : cUnit,
      conversion_note: 'No numeric observation (tier=missing)',
      error: null,
    };
  }

  const num = Number(value);
  if (!Number.isFinite(num)) {
    return {
      normalized_value: null,
      normalized_unit: cUnit,
      conversion_note: null,
      error: `Non-numeric value "${value}" for signal_type=${signal_type}`,
    };
  }

  if (signal_type === 'freight_rate') {
    if (cUnit === 'INR/MT-km') {
      return {
        normalized_value: roundNum(num, 4),
        normalized_unit: 'INR/MT-km',
        conversion_note: 'Already in canonical INR/MT-km',
        error: null,
      };
    }
    if (cUnit === 'INR/trip') {
      if (!distance_km || distance_km <= 0 || !payload_mt || payload_mt <= 0) {
        return {
          normalized_value: roundNum(num, 2),
          normalized_unit: 'INR/trip',
          conversion_note: 'Retained INR/trip (distance_km or payload_mt unavailable for INR/MT-km normalization)',
          error: null,
        };
      }
      const mtKm = num / (distance_km * payload_mt);
      return {
        normalized_value: roundNum(mtKm, 4),
        normalized_unit: 'INR/MT-km',
        conversion_note: `Converted INR/trip ÷ (${distance_km} km × ${payload_mt} MT assumed FTL payload)`,
        error: null,
      };
    }
    if (cUnit === 'INR/MT') {
      if (!distance_km || distance_km <= 0) {
        return {
          normalized_value: roundNum(num, 2),
          normalized_unit: 'INR/MT',
          conversion_note: 'Retained INR/MT (distance_km unavailable)',
          error: null,
        };
      }
      return {
        normalized_value: roundNum(num / distance_km, 4),
        normalized_unit: 'INR/MT-km',
        conversion_note: `Converted INR/MT ÷ ${distance_km} km`,
        error: null,
      };
    }
    if (cUnit === 'INR/km') {
      if (!payload_mt || payload_mt <= 0) {
        return {
          normalized_value: roundNum(num, 2),
          normalized_unit: 'INR/km',
          conversion_note: 'Retained INR/km (payload_mt unavailable)',
          error: null,
        };
      }
      return {
        normalized_value: roundNum(num / payload_mt, 4),
        normalized_unit: 'INR/MT-km',
        conversion_note: `Converted INR/km ÷ ${payload_mt} MT assumed FTL payload`,
        error: null,
      };
    }
  }

  if (cUnit === 'INR/L') {
    return {
      normalized_value: roundNum(num, 2),
      normalized_unit: 'INR/L',
      conversion_note: 'Canonical retail diesel unit (INR/L)',
      error: null,
    };
  }

  if (cUnit === 'USD/bbl') {
    return {
      normalized_value: roundNum(num, 2),
      normalized_unit: 'USD/bbl',
      conversion_note: 'Canonical Brent crude unit (USD/bbl)',
      error: null,
    };
  }

  if (cUnit === 'INR/USD') {
    return {
      normalized_value: roundNum(num, 4),
      normalized_unit: 'INR/USD',
      conversion_note: 'Canonical FX unit (INR per 1 USD)',
      error: null,
    };
  }

  if (cUnit === 'disruption_idx') {
    const clamped = Math.max(0, Math.min(100, num));
    return {
      normalized_value: roundNum(clamped, 1),
      normalized_unit: 'disruption_idx',
      conversion_note: 'Bounded weather disruption proxy index (0=clear, 100=severe rain/wind)',
      error: null,
    };
  }

  return {
    normalized_value: roundNum(num, 4),
    normalized_unit: cUnit,
    conversion_note: `Canonicalized unit label to ${cUnit}`,
    error: null,
  };
}

/**
 * Deterministic corridor weather disruption index (0..100).
 * Combines daily precipitation (mm) and peak wind speed (km/h).
 */
export function computeWeatherDisruptionIndex(precipMm = 0, maxWindKmh = 0) {
  const rain = Math.max(0, Number(precipMm) || 0);
  const wind = Math.max(0, Number(maxWindKmh) || 0);
  // Up to 70 pts from rainfall (saturates near 70mm/day heavy monsoon downpour)
  const rainScore = Math.min(70, (rain / 70) * 70);
  // Up to 30 pts from wind speed above 20 km/h (saturates near 65 km/h)
  const windScore = Math.min(30, (Math.max(0, wind - 20) / 45) * 30);
  return roundNum(rainScore + windScore, 1);
}
