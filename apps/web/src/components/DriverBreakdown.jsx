import React from 'react';
import { formatLag, tierLabel } from '../utils/format.js';

export default function DriverBreakdown({ overview }) {
  if (!overview) return null;
  const { drivers = [], macro_context = {}, top_movers = [] } = overview;

  return (
    <aside className="panel driver-panel" aria-label="Why rates are moving attribution">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Why Rates Are Moving</h2>
          <p className="panel-subtitle">Deterministic attribution from live SQL rows (zero hallucinated prose)</p>
        </div>
      </div>

      <ul className="driver-list">
        {drivers.map((d, i) => (
          <li key={i} className={`driver-item driver-dir-${d.direction}`}>
            <div className="driver-top">
              <span className="driver-cat">{d.category}</span>
              <span className={`badge badge-tier-${d.tier}`}>{tierLabel(d.tier)}</span>
            </div>
            <div className="driver-metric">{d.metric}</div>
            <p className="driver-text">{d.explanation}</p>
            <div className="driver-meta">
              <span>{d.source_id}</span>
              <span>·</span>
              <span>{d.cadence}</span>
              <span>·</span>
              <span>{d.observed_at ? `${d.observed_at} (${formatLag(d.lag_days)})` : 'no observation'}</span>
            </div>
          </li>
        ))}
      </ul>

      {(macro_context.cpi_pct || macro_context.gdp_pct || macro_context.lpi_score) ? (
        <div className="macro-strip">
          <div className="macro-strip-title">Annual Macro Context (World Bank Open Data)</div>
          <div className="macro-pills">
            {macro_context.cpi_pct ? (
              <div className="macro-chip">
                <span>India CPI ({macro_context.cpi_pct.year})</span>
                <strong>{macro_context.cpi_pct.value}%</strong>
                <small>{formatLag(macro_context.cpi_pct.lag_days)}</small>
              </div>
            ) : null}
            {macro_context.gdp_pct ? (
              <div className="macro-chip">
                <span>Real GDP ({macro_context.gdp_pct.year})</span>
                <strong>{macro_context.gdp_pct.value}%</strong>
                <small>{formatLag(macro_context.gdp_pct.lag_days)}</small>
              </div>
            ) : null}
            {macro_context.lpi_score ? (
              <div className="macro-chip">
                <span>Logistics LPI ({macro_context.lpi_score.year})</span>
                <strong>{macro_context.lpi_score.value}/5</strong>
                <small>{formatLag(macro_context.lpi_score.lag_days)}</small>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {top_movers.length > 0 ? (
        <div className="movers-box">
          <div className="macro-strip-title">Corridor Weather Disruption Movers (Proxy)</div>
          <div className="movers-grid">
            {top_movers.slice(0, 4).map((m) => (
              <div key={m.corridor} className="mover-row">
                <span className="mover-name">{m.corridor}</span>
                <span className="mover-val">
                  {m.latest_value} <small>({m.delta_abs >= 0 ? '+' : ''}{m.delta_abs})</small>
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
