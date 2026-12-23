import React, { useMemo, useState } from 'react';
import { formatNumber, formatLag, tierLabel, signalTypeLabel } from '../utils/format.js';

export default function SignalsTable({ signals, onSelectRow, includeOutliers, onToggleOutliers }) {
  const [search, setSearch] = useState('');
  const [unitMode, setUnitMode] = useState('raw'); // Default to RAW so INR/quintal, INR/L, INR/USD, USD/bbl are never conflated
  const [signalTypeFilter, setSignalTypeFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [sortCol, setSortCol] = useState('observed_at');
  const [sortDir, setSortDir] = useState('desc');

  const signalTypes = useMemo(() => {
    const s = new Set(signals.map((r) => r.signal_type));
    return ['all', ...Array.from(s).sort()];
  }, [signals]);

  const units = useMemo(() => {
    const u = new Set(
      signals
        .filter((r) => signalTypeFilter === 'all' || r.signal_type === signalTypeFilter)
        .map((r) => (unitMode === 'normalized' ? r.normalized_unit : r.unit))
        .filter(Boolean)
    );
    return ['all', ...Array.from(u).sort()];
  }, [signals, signalTypeFilter, unitMode]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = signals.filter((r) => {
      if (signalTypeFilter !== 'all' && r.signal_type !== signalTypeFilter) return false;
      const rowUnit = unitMode === 'normalized' ? r.normalized_unit : r.unit;
      if (unitFilter !== 'all' && rowUnit !== unitFilter) return false;
      if (!q) return true;
      return (
        String(r.corridor_or_scope || '').toLowerCase().includes(q) ||
        String(r.source_id || '').toLowerCase().includes(q) ||
        String(r.source_name || '').toLowerCase().includes(q) ||
        String(r.signal_type || '').toLowerCase().includes(q) ||
        String(r.unit || '').toLowerCase().includes(q) ||
        String(r.destination || '').toLowerCase().includes(q) ||
        String(r.confidence_note || '').toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let va = a[sortCol];
      let vb = b[sortCol];
      if (sortCol === 'value' || sortCol === 'normalized_value') {
        va = unitMode === 'normalized' ? Number(a.normalized_value ?? -Infinity) : Number(a.value ?? -Infinity);
        vb = unitMode === 'normalized' ? Number(b.normalized_value ?? -Infinity) : Number(b.value ?? -Infinity);
        return sortDir === 'asc' ? va - vb : vb - va;
      }
      va = String(va || '');
      vb = String(vb || '');
      return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
    });
    return list.slice(0, 200);
  }, [signals, search, signalTypeFilter, unitFilter, sortCol, sortDir, unitMode]);

  const activeDistinctUnits = useMemo(() => {
    return new Set(
      filtered
        .filter((r) => r.tier !== 'missing')
        .map((r) => (unitMode === 'normalized' ? r.normalized_unit : r.unit))
        .filter(Boolean)
    ).size;
  }, [filtered, unitMode]);

  function handleSort(col) {
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir(col === 'observed_at' ? 'desc' : 'asc');
    }
  }

  return (
    <section className="panel" aria-label="Corridor and signal provenance table">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">Corridor / Lane Matrix &amp; Signal Query Table</h2>
          <p className="panel-subtitle">
            Showing {filtered.length} of {signals.length} matching records · Click any row to inspect raw snapshot provenance
          </p>
        </div>

        <div className="table-controls">
          <input
            type="search"
            className="search-input"
            placeholder="Search corridor, source, note…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search signals"
          />

          <select
            value={signalTypeFilter}
            onChange={(e) => {
              setSignalTypeFilter(e.target.value);
              setUnitFilter('all');
            }}
            aria-label="Filter by signal type"
          >
            {signalTypes.map((t) => (
              <option key={t} value={t}>
                {t === 'all' ? 'All signal types' : signalTypeLabel(t)}
              </option>
            ))}
          </select>

          <select
            value={unitFilter}
            onChange={(e) => setUnitFilter(e.target.value)}
            aria-label="Filter by unit"
          >
            {units.map((u) => (
              <option key={u} value={u}>
                {u === 'all' ? 'All units (separated)' : u}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`pill ${unitMode === 'normalized' ? 'active' : ''}`}
            onClick={() => {
              setUnitMode((m) => (m === 'normalized' ? 'raw' : 'normalized'));
              setUnitFilter('all');
            }}
          >
            {unitMode === 'normalized' ? 'Mode: Normalized' : 'Mode: Raw Units'}
          </button>

          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={includeOutliers}
              onChange={(e) => onToggleOutliers(e.target.checked)}
            />
            Show outliers
          </label>
        </div>
      </div>

      {activeDistinctUnits > 1 ? (
        <div className="unit-sep-note" role="note">
          <strong>Mixed units separated explicitly:</strong> This view spans <strong>{activeDistinctUnits}</strong> distinct units
          (e.g., <code>INR/quintal</code> mandi prices, <code>INR/L</code> diesel, <code>INR/USD</code> FX, <code>USD/bbl</code> crude).
          Select a specific <strong>Signal Type</strong> or <strong>Unit</strong> filter above before comparing numeric magnitudes.
        </div>
      ) : null}

      <div className="mobile-scroll-hint" aria-hidden="true">← Swipe table horizontally to inspect all columns →</div>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th onClick={() => handleSort('observed_at')} className="sortable">
                Observed {sortCol === 'observed_at' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th onClick={() => handleSort('corridor_or_scope')} className="sortable">
                Corridor / Scope {sortCol === 'corridor_or_scope' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th onClick={() => handleSort('signal_type')} className="sortable">
                Signal Type {sortCol === 'signal_type' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
              </th>
              <th onClick={() => handleSort('normalized_value')} className="sortable num-col">
                {unitMode === 'normalized' ? 'Normalized Value' : 'Raw Value'}
              </th>
              <th>Unit</th>
              <th>Tier</th>
              <th>Cadence / Lag</th>
              <th>Flags</th>
              <th onClick={() => handleSort('source_id')} className="sortable">Source</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan="9" className="empty-cell">
                  No signal rows match your filters.
                </td>
              </tr>
            ) : (
              filtered.map((row) => {
                const displayVal = unitMode === 'normalized' ? row.normalized_value : row.value;
                const displayUnit = unitMode === 'normalized' ? row.normalized_unit : row.unit;
                return (
                  <tr
                    key={row.id}
                    className={`clickable-row ${row.tier === 'missing' ? 'row-missing' : ''}`}
                    onClick={() => onSelectRow(row)}
                  >
                    <td className="mono">{row.observed_at || '—'}</td>
                    <td>
                      <strong>{row.corridor_or_scope}</strong>
                      {row.signal_type === 'commodity_price' && row.destination ? (
                        <div className="muted small">{row.destination}</div>
                      ) : null}
                    </td>
                    <td>{signalTypeLabel(row.signal_type)}</td>
                    <td className="num-col mono">
                      {displayVal === null || displayVal === undefined
                        ? <span className="muted">—</span>
                        : formatNumber(displayVal, Math.abs(displayVal) >= 100 ? 2 : 4)}
                    </td>
                    <td><span className="unit-pill mono">{displayUnit}</span></td>
                    <td>
                      <span className={`badge badge-tier-${row.tier}`}>{tierLabel(row.tier)}</span>
                    </td>
                    <td className="muted small">
                      {row.cadence} · {formatLag(row.days_since_observation)}
                    </td>
                    <td>
                      <div className="flag-row">
                        {row.is_outlier ? <span className="badge badge-outlier">Outlier</span> : null}
                        {row.conflict_group_id ? (
                          <span
                            className="badge badge-conflict"
                            title={row.conflict ? `vs ${row.conflict.peer_source_id}: ${row.conflict.peer_value} ${row.conflict.peer_unit} (Δ ${row.conflict.delta_abs})` : row.conflict_group_id}
                          >
                            Conflict{row.conflict ? ` Δ${row.conflict.delta_pct >= 0 ? '+' : ''}${row.conflict.delta_pct}%` : ''}
                          </span>
                        ) : null}
                        {!row.is_outlier && !row.conflict_group_id ? <span className="muted">—</span> : null}
                      </div>
                    </td>
                    <td className="small">
                      <a
                        href={row.source_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="ext-link"
                      >
                        {row.source_id} ↗
                      </a>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
