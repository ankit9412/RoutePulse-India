import React from 'react';
import { getExportCsvUrl } from '../api.js';

const TIERS = ['all', 'reported', 'proxy', 'missing'];
const CADENCES = ['all', 'daily', 'fortnightly', 'monthly', 'quarterly', 'event'];

export default function CommandBar({
  corridors,
  filters,
  onChangeFilter,
  onRefresh,
  refreshing,
  onOpenBrief,
  lastRefreshAt,
}) {
  const csvUrl = getExportCsvUrl({
    corridor: filters.corridor,
    signal_type: filters.signal_type,
    tier: filters.tier,
    cadence: filters.cadence,
    from: filters.from,
    to: filters.to,
    include_outliers: filters.include_outliers,
  });

  return (
    <header className="command-bar" role="banner">
      <div className="command-bar-top">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">RP</div>
          <div>
            <h1 className="brand-title">RoutePulse India</h1>
            <p className="brand-subtitle">
              Honest road-freight signal intelligence · Zero fabricated rates
            </p>
          </div>
        </div>

        <div className="command-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onOpenBrief}
          >
            Founder Brief &amp; Cost
          </button>
          <a
            className="btn btn-secondary"
            href={csvUrl}
            download="routepulse-india-signals.csv"
          >
            Export CSV
          </a>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onRefresh}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing…' : 'Refresh Data'}
          </button>
        </div>
      </div>

      <div className="command-filters" role="region" aria-label="Dashboard filters">
        <label className="filter-field">
          <span>Corridor / Scope</span>
          <select
            value={filters.corridor}
            onChange={(e) => onChangeFilter('corridor', e.target.value)}
          >
            <option value="all">All Corridors + Macro</option>
            {corridors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}{c.highway && c.highway !== 'National Macro' ? ` (${c.highway})` : ''}
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>Cadence</span>
          <select
            value={filters.cadence}
            onChange={(e) => onChangeFilter('cadence', e.target.value)}
          >
            {CADENCES.map((cad) => (
              <option key={cad} value={cad}>
                {cad === 'all' ? 'All cadences' : cad.charAt(0).toUpperCase() + cad.slice(1)}
              </option>
            ))}
          </select>
        </label>

        <label className="filter-field">
          <span>From</span>
          <input
            type="date"
            value={filters.from}
            onChange={(e) => onChangeFilter('from', e.target.value)}
          />
        </label>

        <label className="filter-field">
          <span>To</span>
          <input
            type="date"
            value={filters.to}
            onChange={(e) => onChangeFilter('to', e.target.value)}
          />
        </label>

        <div className="filter-field tier-group">
          <span>Data Tier</span>
          <div className="pill-row" role="group" aria-label="Filter by provenance tier">
            {TIERS.map((t) => (
              <button
                key={t}
                type="button"
                className={`pill pill-tier-${t} ${filters.tier === t ? 'active' : ''}`}
                onClick={() => onChangeFilter('tier', t)}
                aria-pressed={filters.tier === t}
              >
                {t === 'all' ? 'All' : t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="last-sync-note">
          Last refresh: <code>{lastRefreshAt ? lastRefreshAt.slice(0, 16).replace('T', ' ') + 'Z' : 'never'}</code>
        </div>
      </div>
    </header>
  );
}
