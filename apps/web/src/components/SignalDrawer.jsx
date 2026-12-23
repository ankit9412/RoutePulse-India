import React from 'react';
import { formatLag, formatTimestamp, tierLabel, signalTypeLabel } from '../utils/format.js';

export default function SignalDrawer({ signal, onClose }) {
  if (!signal) return null;
  const conflicts = Array.isArray(signal.conflicts) && signal.conflicts.length > 0
    ? signal.conflicts
    : signal.conflict
    ? [signal.conflict]
    : [];

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Signal provenance details">
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="drawer-eyebrow">Provenance &amp; Raw Snapshot Metadata</div>
            <h3 className="drawer-title">
              {signal.corridor_or_scope} · {signalTypeLabel(signal.signal_type)}
            </h3>
          </div>
          <button type="button" className="icon-close" onClick={onClose} aria-label="Close drawer">×</button>
        </div>

        <div className="drawer-body">
          <div className="drawer-badges">
            <span className={`badge badge-tier-${signal.tier}`}>{tierLabel(signal.tier)}</span>
            <span className="badge badge-neutral">{signal.cadence}</span>
            {signal.is_outlier ? <span className="badge badge-outlier">IQR / z-score Outlier</span> : null}
            {signal.conflict_group_id ? (
              <span className="badge badge-conflict">Conflict: {conflicts.length} pair{conflicts.length === 1 ? '' : 's'}</span>
            ) : null}
          </div>

          <dl className="meta-grid">
            <div className="full-span">
              <dt>Source Name</dt>
              <dd><strong>{signal.source_name || signal.source_id}</strong> <span className="muted mono small">({signal.source_id})</span></dd>
            </div>
            <div>
              <dt>Signal ID</dt>
              <dd className="mono small">{signal.id}</dd>
            </div>
            <div>
              <dt>Origin / Item</dt>
              <dd>{signal.origin || '—'}{signal.destination && signal.destination !== signal.origin ? ` → ${signal.destination}` : ''}</dd>
            </div>
            <div>
              <dt>Raw Value &amp; Unit</dt>
              <dd className="mono">
                {signal.value === null || signal.value === undefined ? 'null (missing)' : `${signal.value} ${signal.unit}`}
              </dd>
            </div>
            <div>
              <dt>Normalized Value &amp; Unit</dt>
              <dd className="mono">
                {signal.normalized_value === null || signal.normalized_value === undefined
                  ? 'null (missing)'
                  : `${signal.normalized_value} ${signal.normalized_unit}`}
              </dd>
            </div>
            <div>
              <dt>Observed At / Lag</dt>
              <dd className="mono">{signal.observed_at || '—'} ({formatLag(signal.days_since_observation)})</dd>
            </div>
            <div>
              <dt>Fetched At</dt>
              <dd className="mono small">{formatTimestamp(signal.fetched_at)}</dd>
            </div>
            <div className="full-span">
              <dt>Source URL</dt>
              <dd>
                <a href={signal.source_url} target="_blank" rel="noreferrer" className="ext-link break-url">
                  {signal.source_url} ↗
                </a>
              </dd>
            </div>
            <div className="full-span">
              <dt>Raw Snapshot Path</dt>
              <dd className="mono break-url small">
                {signal.raw_snapshot_path || 'No local snapshot written (blocked/missing source or ephemeral host mode)'}
              </dd>
            </div>
            <div className="full-span">
              <dt>Transformation &amp; Confidence Notes</dt>
              <dd>{signal.confidence_note || '—'}</dd>
            </div>
          </dl>

          {conflicts.length > 0 ? (
            <div className="drawer-conflict-section">
              <div className="drawer-eyebrow">Structured Conflict Metadata (Preserved — No Silent Averaging)</div>
              {conflicts.map((cf) => (
                <div key={cf.conflict_group_id} className="drawer-conflict-card">
                  <div className="drawer-conflict-head">
                    <span className="badge badge-conflict">{cf.conflict_group_id}</span>
                    <span className="mono small">
                      Δ {cf.delta_abs >= 0 ? '+' : ''}{cf.delta_abs} ({cf.delta_pct >= 0 ? '+' : ''}{cf.delta_pct}%)
                    </span>
                  </div>
                  <div className="drawer-conflict-pair">
                    <div>
                      <div className="side-label">This Row</div>
                      <div className="mono"><strong>{signal.normalized_value} {signal.normalized_unit}</strong></div>
                      <div className="muted small">{signal.source_id} · {formatTimestamp(signal.fetched_at)}</div>
                    </div>
                    <div>
                      <div className="side-label">Conflicting Peer</div>
                      <div className="mono"><strong>{cf.peer_value} {cf.peer_unit}</strong></div>
                      <div className="muted small">
                        {cf.peer_source_id} · {formatTimestamp(cf.peer_fetched_at)}
                      </div>
                      {cf.peer_source_url ? (
                        <a href={cf.peer_source_url} target="_blank" rel="noreferrer" className="ext-link small break-url">
                          {cf.peer_source_url} ↗
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <p className="small muted" style={{ margin: '6px 0 0' }}>{cf.resolution_note}</p>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
