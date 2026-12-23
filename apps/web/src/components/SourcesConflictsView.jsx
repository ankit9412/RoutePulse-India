import React from 'react';
import { formatTimestamp, tierLabel } from '../utils/format.js';

const MISSING_COVERAGE_ITEMS = [
  {
    name: 'Direct Indian FTL Spot & Contract Lane Rates (₹/trip)',
    providers: 'Freight Tiger, BlackBuck, TruckSuvidha, Rivigo, CRISIL / ICRA trackers',
    reason: 'Paywalled commercial subscriptions or authenticated partner APIs. Public endpoints do not expose live lane-level quotes.',
    mitigation: 'Tracked explicitly as tier=missing across all 6 corridors. Upstream Brent crude, ECB USD/INR, and corridor weather disruption proxies are surfaced alongside without pretending they are freight rates.',
  },
  {
    name: 'MoRTH VAHAN Monthly Commercial Vehicle Registrations',
    providers: 'vahan.parivahan.gov.in',
    reason: 'Interactive JSF dashboard protected by dynamic session tokens and CAPTCHA gates.',
    mitigation: 'Automated scraping is intentionally skipped to respect access controls. Connector stays status=blocked until a manual CSV upload or authorized API feed is wired.',
  },
  {
    name: 'Granular District-Level Mandi Prices (data.gov.in)',
    providers: 'api.data.gov.in (Agmarknet resource 9ef84268-d588-465a-a308-a864a43d0070)',
    reason: 'Requires a free DATA_GOV_IN_API_KEY in .env for individual market/district min-max-modal rows.',
    mitigation: 'Metro retail diesel (PPAC), FBIL FX, and 10 crop All-India mandi summaries are already LIVE with attribution via bhavdekho.in. Granular mandi API activates instantly once DATA_GOV_IN_API_KEY is pasted.',
  },
  {
    name: 'NHAI / MoRTH Toll & FASTag Tariff Revisions',
    providers: 'nhai.gov.in / PIB press releases',
    reason: 'Public pages publish unstructured PDF/HTML notices rather than machine-readable toll-rate revision JSON/RSS feeds.',
    mitigation: 'Homepage availability is checked safely without guessing toll hike percentages from raw HTML.',
  },
];

export default function SourcesConflictsView({ sourcesData, conflictsData }) {
  const sources = sourcesData?.sources || [];
  const conflicts = conflictsData?.conflicts || [];
  const recentRuns = sourcesData?.recent_runs || [];

  return (
    <div className="stack-lg">
      {/* Side-by-side Conflict Inspector */}
      <section className="panel" aria-label="Conflict inspector">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Conflict Inspector ({conflicts.length})</h2>
            <p className="panel-subtitle">
              When two sources disagree on the same scope, signal &amp; date, BOTH values are preserved instead of silently averaged.
            </p>
          </div>
        </div>

        {conflicts.length === 0 ? (
          <div className="empty-state">
            No active cross-source conflicts detected right now. Run <strong>Refresh Data</strong> to compare live ECB vs. Open Exchange Rates USD/INR quotes.
          </div>
        ) : (
          <div className="conflict-list">
            {conflicts.map((c) => (
              <article key={c.conflict_group_id} className="conflict-card">
                <div className="conflict-card-head">
                  <div>
                    <span className="badge badge-conflict">{c.conflict_group_id}</span>
                    <strong className="conflict-scope">{c.scope_key}</strong>
                    <span className="muted small"> · {c.observed_at}</span>
                  </div>
                  <div className="conflict-spread mono">
                    Δ {c.delta_abs >= 0 ? '+' : ''}{c.delta_abs} ({c.delta_pct >= 0 ? '+' : ''}{c.delta_pct}%)
                  </div>
                </div>

                <div className="conflict-pair-grid">
                  <div className="conflict-side">
                    <div className="side-label">Source A</div>
                    <div className="side-source">{c.signal_a?.source_id || c.signal_a_id}</div>
                    <div className="side-value mono">
                      {c.signal_a?.normalized_value} <span className="unit-tag">{c.signal_a?.normalized_unit}</span>
                    </div>
                    <div className="side-meta">
                      <span className={`badge badge-tier-${c.signal_a?.tier || 'reported'}`}>
                        {tierLabel(c.signal_a?.tier)}
                      </span>
                      <span>Fetched {formatTimestamp(c.signal_a?.fetched_at)}</span>
                    </div>
                    {c.signal_a?.source_url ? (
                      <a href={c.signal_a.source_url} target="_blank" rel="noreferrer" className="ext-link small break-url">
                        {c.signal_a.source_url} ↗
                      </a>
                    ) : null}
                  </div>

                  <div className="conflict-vs" aria-hidden="true">VS</div>

                  <div className="conflict-side">
                    <div className="side-label">Source B</div>
                    <div className="side-source">{c.signal_b?.source_id || c.signal_b_id}</div>
                    <div className="side-value mono">
                      {c.signal_b?.normalized_value} <span className="unit-tag">{c.signal_b?.normalized_unit}</span>
                    </div>
                    <div className="side-meta">
                      <span className={`badge badge-tier-${c.signal_b?.tier || 'reported'}`}>
                        {tierLabel(c.signal_b?.tier)}
                      </span>
                      <span>Fetched {formatTimestamp(c.signal_b?.fetched_at)}</span>
                    </div>
                    {c.signal_b?.source_url ? (
                      <a href={c.signal_b.source_url} target="_blank" rel="noreferrer" className="ext-link small break-url">
                        {c.signal_b.source_url} ↗
                      </a>
                    ) : null}
                  </div>
                </div>

                <p className="conflict-note">{c.resolution_note}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Per-source health table */}
      <section className="panel" aria-label="Connector provenance and health table">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Source Health &amp; Provenance Registry</h2>
            <p className="panel-subtitle">{sourcesData?.no_mock_guarantee}</p>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Status</th>
                <th>Format / Access</th>
                <th>Cadence</th>
                <th className="num-col">Rows</th>
                <th>Last OK</th>
                <th>Robots / Access / Error Reason</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div><strong>{s.name}</strong></div>
                    <a href={s.source_url} target="_blank" rel="noreferrer" className="ext-link small mono">
                      {s.id} ↗
                    </a>
                  </td>
                  <td>
                    <span className={`badge badge-status-${s.status}`}>{s.status}</span>
                  </td>
                  <td className="small">
                    <div>{s.format}</div>
                    <div className="muted">{s.access_method}</div>
                  </td>
                  <td className="small">{s.cadence}</td>
                  <td className="num-col mono">{s.record_count}</td>
                  <td className="small mono">{formatTimestamp(s.last_ok_at)}</td>
                  <td className="small">
                    {s.error_reason ? <div className="error-note">{s.error_reason}</div> : null}
                    <div className="muted">{s.robots_or_access_note}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* What Is Missing & Why */}
      <section className="panel missing-panel" aria-label="What is missing and why">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">What Is Missing &amp; Why</h2>
            <p className="panel-subtitle">
              Explicit coverage disclosure for gated or unavailable Indian road-freight rate feeds
            </p>
          </div>
        </div>
        <div className="missing-grid">
          {MISSING_COVERAGE_ITEMS.map((item) => (
            <article key={item.name} className="missing-card">
              <div className="missing-card-head">
                <h3>{item.name}</h3>
                <span className="badge badge-tier-missing">Missing</span>
              </div>
              <p className="small"><strong>Providers:</strong> {item.providers}</p>
              <p className="small"><strong>Why missing:</strong> {item.reason}</p>
              <p className="small muted"><strong>How RoutePulse handles it:</strong> {item.mitigation}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Recent Ingestion Runs */}
      {recentRuns.length > 0 ? (
        <section className="panel" aria-label="Recent ingestion runs">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Ingestion Runs &amp; Cost Log</h2>
              <p className="panel-subtitle">Audit log of fetches, upserted rows, and bounded AI token estimates</p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run ID</th>
                  <th>Trigger</th>
                  <th>Started</th>
                  <th className="num-col">OK</th>
                  <th className="num-col">Blocked/Err</th>
                  <th className="num-col">Upserted</th>
                  <th className="num-col">AI Tokens</th>
                  <th className="num-col">Est. USD</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.map((r) => (
                  <tr key={r.run_id}>
                    <td className="mono small">{r.run_id}</td>
                    <td><span className="badge badge-neutral">{r.trigger_type}</span></td>
                    <td className="mono small">{formatTimestamp(r.started_at)}</td>
                    <td className="num-col mono">{r.sources_ok}</td>
                    <td className="num-col mono">{r.sources_failed}</td>
                    <td className="num-col mono">{r.records_upserted}</td>
                    <td className="num-col mono">{r.ai_tokens_est}</td>
                    <td className="num-col mono">${Number(r.ai_cost_usd_est || 0).toFixed(4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
