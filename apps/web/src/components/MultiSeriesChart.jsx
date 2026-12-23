import React, { useMemo, useState } from 'react';

const SERIES_DEFS = [
  {
    key: 'brent',
    label: 'Brent Crude (USD/bbl)',
    color: '#0f766e',
    tier: 'reported',
    cadence: 'daily',
    match: (s) => s.signal_type === 'fuel' && s.normalized_unit === 'USD/bbl' && s.tier !== 'missing',
    aggregate: 'last',
  },
  {
    key: 'fx',
    label: 'USD/INR (ECB Ref)',
    color: '#1d4ed8',
    tier: 'reported',
    cadence: 'daily',
    match: (s) => s.source_id === 'frankfurter_usd_inr' && s.normalized_unit === 'INR/USD' && s.tier !== 'missing',
    aggregate: 'last',
  },
  {
    key: 'weather',
    label: 'NH Weather Proxy (0–100)',
    color: '#b45309',
    tier: 'proxy',
    cadence: 'daily',
    match: (s) => (s.signal_type === 'weather_disruption' || s.signal_type === 'demand_proxy') && s.normalized_unit === 'disruption_idx' && s.tier !== 'missing',
    aggregate: 'avg',
  },
  {
    key: 'freight',
    label: 'FTL Lane Rate (INR/MT-km)',
    color: '#7c3aed',
    tier: 'proxy',
    cadence: 'daily',
    match: (s) => s.signal_type === 'freight_rate' && s.tier !== 'missing' && s.normalized_value !== null,
    aggregate: 'avg',
  },
];

function buildDailyMap(signals, def) {
  const byDate = new Map();
  for (const s of signals) {
    if (!def.match(s) || s.normalized_value === null || s.normalized_value === undefined) continue;
    const d = String(s.observed_at || '').slice(0, 10);
    if (!d) continue;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(Number(s.normalized_value));
  }
  const out = new Map();
  for (const [d, vals] of byDate.entries()) {
    const val =
      def.aggregate === 'avg'
        ? vals.reduce((a, b) => a + b, 0) / vals.length
        : vals[vals.length - 1];
    out.set(d, Number(val.toFixed(4)));
  }
  return out;
}

export default function MultiSeriesChart({ signals, onSelectSignalTab }) {
  const [enabled, setEnabled] = useState({
    brent: true,
    fx: true,
    weather: true,
    freight: true,
  });
  const [mode, setMode] = useState('indexed'); // 'indexed' (base 100) so mixed units overlay honestly
  const [hoverIdx, setHoverIdx] = useState(null);

  const chartData = useMemo(() => {
    const dateSet = new Set();
    const maps = {};
    for (const def of SERIES_DEFS) {
      const m = buildDailyMap(signals, def);
      maps[def.key] = m;
      for (const d of m.keys()) {
        // Keep last ~90 days timeline readable by skipping multi-year annual World Bank points on this daily axis
        dateSet.add(d);
      }
    }

    const dates = [...dateSet].sort();
    const activeSeries = SERIES_DEFS.filter((d) => maps[d.key].size > 0);
    const hasDirectFreight = maps.freight.size > 0;
    const missingFreightCount = signals.filter((s) => s.signal_type === 'freight_rate' && s.tier === 'missing').length;

    // Normalize each series relative to its first observed value (Index = 100) for clean comparison
    const normalized = {};
    let yMin = 100;
    let yMax = 100;

    for (const def of activeSeries) {
      const m = maps[def.key];
      const firstDate = dates.find((d) => m.has(d));
      const baseVal = firstDate ? m.get(firstDate) : null;
      const pts = [];
      for (let i = 0; i < dates.length; i += 1) {
        const d = dates[i];
        if (!m.has(d)) continue;
        const raw = m.get(d);
        const yVal =
          mode === 'indexed'
            ? def.key === 'weather'
              ? raw // Keep 0-100 index directly on 0-100 scale
              : baseVal && baseVal !== 0
              ? (raw / baseVal) * 100
              : 100
            : raw;
        pts.push({ i, date: d, raw, yVal });
        if (enabled[def.key]) {
          if (yVal < yMin) yMin = yVal;
          if (yVal > yMax) yMax = yVal;
        }
      }
      normalized[def.key] = { baseVal, pts };
    }

    if (yMin === yMax) {
      yMin -= 5;
      yMax += 5;
    } else {
      const pad = (yMax - yMin) * 0.14;
      yMin = Math.max(0, yMin - pad);
      yMax += pad;
    }

    // Identify missing gaps > 3 days in the primary Brent/FX daily series for shaded bands
    const gaps = [];
    for (let i = 1; i < dates.length; i += 1) {
      const t0 = new Date(`${dates[i - 1]}T00:00:00Z`).getTime();
      const t1 = new Date(`${dates[i]}T00:00:00Z`).getTime();
      if ((t1 - t0) / 86400000 > 4) {
        gaps.push({ startIdx: i - 1, endIdx: i, days: Math.round((t1 - t0) / 86400000) });
      }
    }

    return { dates, activeSeries, normalized, maps, yMin, yMax, gaps, hasDirectFreight, missingFreightCount };
  }, [signals, enabled, mode]);

  const W = 820;
  const H = 290;
  const padL = 52;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const xPos = (idx) => {
    if (chartData.dates.length <= 1) return padL + innerW / 2;
    return padL + (idx / (chartData.dates.length - 1)) * innerW;
  };
  const yPos = (val) => {
    const ratio = (val - chartData.yMin) / (chartData.yMax - chartData.yMin || 1);
    return padT + innerH - ratio * innerH;
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => chartData.yMin + (chartData.yMax - chartData.yMin) * t);
  const xTickStep = Math.max(1, Math.floor(chartData.dates.length / 6));

  return (
    <section className="panel chart-panel" aria-label="Multi-series signal intelligence chart">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Synchronized Signal Overlay</h2>
          <p className="panel-subtitle">
            Mixed-cadence daily view indexed to start=100 (disruption proxy on raw 0–100 scale) · Shaded bands mark gaps
          </p>
        </div>
        <div className="chart-controls">
          <button
            type="button"
            className={`pill ${mode === 'indexed' ? 'active' : ''}`}
            onClick={() => setMode('indexed')}
          >
            Indexed (Base 100)
          </button>
          <button
            type="button"
            className={`pill ${mode === 'raw' ? 'active' : ''}`}
            onClick={() => setMode('raw')}
          >
            Raw Units
          </button>
        </div>
      </div>

      {!chartData.hasDirectFreight && chartData.missingFreightCount > 0 ? (
        <div className="inline-gap-banner" role="note">
          <span>
            <strong>Shaded gap notice:</strong> Direct Indian FTL lane rates (<code>INR/MT-km</code>) are currently{' '}
            <span className="badge badge-tier-missing">Missing</span> ({chartData.missingFreightCount} gated corridor slots).
            No synthetic rate line is drawn.
          </span>
          {onSelectSignalTab ? (
            <button type="button" className="link-btn" onClick={onSelectSignalTab}>
              See why →
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="series-toggles">
        {SERIES_DEFS.map((def) => {
          const count = chartData.maps[def.key]?.size || 0;
          const isMissing = count === 0;
          return (
            <button
              key={def.key}
              type="button"
              disabled={isMissing}
              className={`series-chip ${enabled[def.key] && !isMissing ? 'active' : ''} ${isMissing ? 'missing' : ''}`}
              onClick={() => setEnabled((prev) => ({ ...prev, [def.key]: !prev[def.key] }))}
            >
              <span className="series-dot" style={{ backgroundColor: isMissing ? '#9ca3af' : def.color }} />
              <span>{def.label}</span>
              <span className="series-count">{isMissing ? 'missing' : `${count}d`}</span>
            </button>
          );
        })}
      </div>

      {chartData.dates.length === 0 ? (
        <div className="empty-state">
          No time-series observations match the current filter. Try resetting filters or clicking <strong>Refresh Data</strong>.
        </div>
      ) : (
        <div className="svg-chart-wrap" onMouseLeave={() => setHoverIdx(null)}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="signal-svg"
            role="img"
            aria-label="Synchronized multi-series chart of freight cost-push, FX, and disruption proxies"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((e.clientX - rect.left) / rect.width) * W;
              const clamped = Math.max(padL, Math.min(W - padR, relX));
              const ratio = (clamped - padL) / innerW;
              const idx = Math.round(ratio * (chartData.dates.length - 1));
              setHoverIdx(Math.max(0, Math.min(chartData.dates.length - 1, idx)));
            }}
            onTouchStart={(e) => {
              const touch = e.touches?.[0];
              if (!touch) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((touch.clientX - rect.left) / rect.width) * W;
              const clamped = Math.max(padL, Math.min(W - padR, relX));
              const ratio = (clamped - padL) / innerW;
              const idx = Math.round(ratio * (chartData.dates.length - 1));
              setHoverIdx(Math.max(0, Math.min(chartData.dates.length - 1, idx)));
            }}
            onTouchMove={(e) => {
              const touch = e.touches?.[0];
              if (!touch) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = ((touch.clientX - rect.left) / rect.width) * W;
              const clamped = Math.max(padL, Math.min(W - padR, relX));
              const ratio = (clamped - padL) / innerW;
              const idx = Math.round(ratio * (chartData.dates.length - 1));
              setHoverIdx(Math.max(0, Math.min(chartData.dates.length - 1, idx)));
            }}
          >
            <defs>
              <pattern id="gapHatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                <line x1="0" y1="0" x2="0" y2="6" stroke="#fda4af" strokeWidth="1.5" />
              </pattern>
            </defs>

            {/* Missing gap shaded bands */}
            {chartData.gaps.map((g, gi) => (
              <rect
                key={gi}
                x={xPos(g.startIdx)}
                y={padT}
                width={Math.max(4, xPos(g.endIdx) - xPos(g.startIdx))}
                height={innerH}
                fill="url(#gapHatch)"
                opacity="0.35"
              />
            ))}

            {/* If no direct freight rate exists, add subtle dashed top/bottom lane-missing band cue */}
            {!chartData.hasDirectFreight ? (
              <rect
                x={padL}
                y={padT}
                width={innerW}
                height={18}
                fill="#ffe4e6"
                opacity="0.55"
              />
            ) : null}
            {!chartData.hasDirectFreight ? (
              <text x={padL + 8} y={padT + 12} className="chart-gap-label">
                FTL spot/contract lane-rate layer gated (missing) — zero mock values plotted
              </text>
            ) : null}

            {/* Horizontal grid & Y axis labels */}
            {yTicks.map((t, i) => (
              <g key={i}>
                <line x1={padL} x2={W - padR} y1={yPos(t)} y2={yPos(t)} stroke="#e5e7eb" strokeWidth="1" />
                <text x={padL - 8} y={yPos(t) + 4} textAnchor="end" className="chart-axis-label">
                  {t.toFixed(1)}
                </text>
              </g>
            ))}

            {/* X axis labels */}
            {chartData.dates.map((d, idx) => {
              if (idx % xTickStep !== 0 && idx !== chartData.dates.length - 1) return null;
              return (
                <text key={d} x={xPos(idx)} y={H - 10} textAnchor="middle" className="chart-axis-label">
                  {d.slice(5)}
                </text>
              );
            })}

            {/* Series lines and markers */}
            {chartData.activeSeries.map((def) => {
              if (!enabled[def.key]) return null;
              const pts = chartData.normalized[def.key]?.pts || [];
              if (pts.length === 0) return null;
              const dPath = pts
                .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${xPos(p.i).toFixed(1)} ${yPos(p.yVal).toFixed(1)}`)
                .join(' ');
              return (
                <g key={def.key}>
                  <path
                    d={dPath}
                    fill="none"
                    stroke={def.color}
                    strokeWidth="2.1"
                    strokeDasharray={def.tier === 'proxy' ? '5 3' : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {pts.length <= 20
                    ? pts.map((p) => (
                        <circle
                          key={`${def.key}-${p.date}`}
                          cx={xPos(p.i)}
                          cy={yPos(p.yVal)}
                          r="3.2"
                          fill="#ffffff"
                          stroke={def.color}
                          strokeWidth="1.8"
                        />
                      ))
                    : null}
                </g>
              );
            })}

            {/* Hover crosshair */}
            {hoverIdx !== null ? (
              <line
                x1={xPos(hoverIdx)}
                x2={xPos(hoverIdx)}
                y1={padT}
                y2={padT + innerH}
                stroke="#111827"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            ) : null}
          </svg>

          {hoverIdx !== null ? (
            <div className="chart-tooltip" role="status">
              <div className="chart-tooltip-date">{chartData.dates[hoverIdx]}</div>
              {chartData.activeSeries.map((def) => {
                if (!enabled[def.key]) return null;
                const raw = chartData.maps[def.key].get(chartData.dates[hoverIdx]);
                return (
                  <div key={def.key} className="chart-tooltip-row">
                    <span className="series-dot" style={{ backgroundColor: def.color }} />
                    <span className="tt-label">{def.label}:</span>
                    <span className="tt-val">{raw !== undefined ? raw : 'gap'}</span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
