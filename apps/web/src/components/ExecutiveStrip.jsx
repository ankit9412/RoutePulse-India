import React from 'react';
import { formatNumber, formatLag, tierLabel } from '../utils/format.js';

function KpiCard({ title, value, unit, deltaPct, secondary, tier, cadence, observedAt, lagDays, footnote, accent }) {
  const hasDelta = deltaPct !== null && deltaPct !== undefined;
  const deltaClass = !hasDelta ? '' : deltaPct > 0 ? 'delta-up' : deltaPct < 0 ? 'delta-down' : 'delta-flat';

  return (
    <article className={`kpi-card ${accent ? `kpi-accent-${accent}` : ''}`}>
      <div className="kpi-header">
        <span className="kpi-title">{title}</span>
        <span className={`badge badge-tier-${tier || 'missing'}`}>{tierLabel(tier)}</span>
      </div>

      <div className="kpi-value-row">
        <span className="kpi-value">
          {value === null || value === undefined
            ? 'Missing'
            : typeof value === 'string'
            ? value
            : formatNumber(value, value >= 100 ? 1 : 2)}
        </span>
        {value !== null && value !== undefined && unit ? <span className="kpi-unit">{unit}</span> : null}
      </div>

      <div className="kpi-meta-row">
        {hasDelta ? (
          <span className={`kpi-delta ${deltaClass}`}>
            {deltaPct > 0 ? '▲' : deltaPct < 0 ? '▼' : '●'} {deltaPct > 0 ? '+' : ''}{deltaPct}%
          </span>
        ) : secondary ? (
          <span className="kpi-secondary">{secondary}</span>
        ) : (
          <span className="kpi-secondary">{footnote || 'No prior baseline'}</span>
        )}
        {secondary && hasDelta ? <span className="kpi-secondary">{secondary}</span> : null}
      </div>

      <div className="kpi-footer">
        <span>{observedAt ? `As of ${observedAt}` : 'No live obs'}</span>
        <span>·</span>
        <span>{cadence || 'n/a'}</span>
        <span>·</span>
        <span>{formatLag(lagDays)}</span>
      </div>
    </article>
  );
}

export default function ExecutiveStrip({ overview }) {
  if (!overview) return null;
  const { kpis, completeness } = overview;

  return (
    <section className="executive-strip" aria-label="Executive KPI summary">
      <KpiCard
        title={kpis.primary_signal.label}
        value={kpis.primary_signal.value}
        unit={kpis.primary_signal.unit}
        deltaPct={kpis.primary_signal.delta_pct}
        tier={kpis.primary_signal.tier}
        cadence={kpis.primary_signal.cadence}
        observedAt={kpis.primary_signal.observed_at}
        lagDays={kpis.primary_signal.lag_days}
        footnote={kpis.primary_signal.note}
        accent={kpis.primary_signal.tier === 'missing' ? 'missing' : undefined}
      />

      <KpiCard
        title={kpis.fuel_cost_push.label}
        value={kpis.fuel_cost_push.value}
        unit={kpis.fuel_cost_push.unit}
        deltaPct={kpis.fuel_cost_push.delta_pct}
        secondary={kpis.fuel_cost_push.secondary_label}
        tier={kpis.fuel_cost_push.tier}
        cadence={kpis.fuel_cost_push.cadence}
        observedAt={kpis.fuel_cost_push.observed_at}
        lagDays={kpis.fuel_cost_push.lag_days}
      />

      <KpiCard
        title={kpis.demand_proxy.label}
        value={kpis.demand_proxy.value}
        unit="/100"
        deltaPct={null}
        secondary="Weather transit risk"
        tier={kpis.demand_proxy.tier}
        cadence={kpis.demand_proxy.cadence}
        observedAt={kpis.demand_proxy.observed_at}
        lagDays={kpis.demand_proxy.lag_days}
      />

      <KpiCard
        title="Source Health & Freshness"
        value={`${completeness.sources_ok}/${completeness.sources_total}`}
        unit="live"
        deltaPct={null}
        secondary={`${completeness.sources_stale} stale · ${completeness.sources_blocked} blocked · ${completeness.sources_error} err`}
        tier={completeness.sources_ok >= 3 ? 'reported' : 'proxy'}
        cadence={`FTL ${completeness.direct_ftl_coverage_pct ?? 0}%`}
        observedAt={overview.last_refresh_at ? overview.last_refresh_at.slice(0, 10) : null}
        lagDays={completeness.fresh_lag_days}
        footnote={`Rows: ${completeness.reported} rep / ${completeness.proxy} proxy / ${completeness.missing} miss`}
      />

      <KpiCard
        title="Open Source Conflicts"
        value={completeness.open_conflicts}
        unit={completeness.open_conflicts === 1 ? 'pair' : 'pairs'}
        deltaPct={null}
        secondary={`${completeness.outliers_flagged} outliers flagged`}
        tier="reported"
        cadence="event"
        observedAt={kpis.open_conflicts.observed_at}
        lagDays={0}
        accent={completeness.open_conflicts > 0 ? 'conflict' : undefined}
      />
    </section>
  );
}
