export function formatNumber(val, decimals = 2) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—';
  return Number(val).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

export function formatLag(days) {
  if (days === null || days === undefined) return 'no obs';
  if (days === 0) return 'today (0d lag)';
  if (days === 1) return '1d lag';
  return `${days}d lag`;
}

export function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function formatShortDate(iso) {
  if (!iso) return '—';
  return String(iso).slice(0, 10);
}

export function tierLabel(tier) {
  if (tier === 'reported') return 'Reported';
  if (tier === 'proxy') return 'Proxy';
  if (tier === 'missing') return 'Missing';
  return tier || 'Unknown';
}

export function signalTypeLabel(type) {
  const map = {
    freight_rate: 'FTL Freight Rate',
    fuel: 'Fuel / Energy',
    commodity_price: 'Mandi Commodity Price',
    weather_disruption: 'Weather Disruption Proxy',
    corridor_route: 'Corridor Road Distance',
    toll_policy: 'Toll / FASTag Policy',
    policy_news: 'Freight Policy / News',
    vehicle_sales: 'CV Sales / Registrations',
    demand_proxy: 'Demand Proxy',
    macro_index: 'Macro / FX Reference',
  };
  return map[type] || type;
}
