import React, { useCallback, useEffect, useState } from 'react';
import {
  fetchOverview,
  fetchCorridors,
  fetchSignals,
  fetchSourcesStatus,
  fetchConflicts,
  triggerRefresh,
} from './api.js';
import CommandBar from './components/CommandBar.jsx';
import ExecutiveStrip from './components/ExecutiveStrip.jsx';
import MultiSeriesChart from './components/MultiSeriesChart.jsx';
import DriverBreakdown from './components/DriverBreakdown.jsx';
import SignalsTable from './components/SignalsTable.jsx';
import SignalDrawer from './components/SignalDrawer.jsx';
import SourcesConflictsView from './components/SourcesConflictsView.jsx';
import SubmissionBriefModal from './components/SubmissionBriefModal.jsx';
import AiAssistantPanel from './components/AiAssistantPanel.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('intelligence'); // 'intelligence' | 'sources' | 'assistant'
  const [filters, setFilters] = useState({
    corridor: 'all',
    cadence: 'all',
    tier: 'all',
    from: '',
    to: '',
    include_outliers: true,
  });

  const [corridors, setCorridors] = useState([]);
  const [overview, setOverview] = useState(null);
  const [signals, setSignals] = useState([]);
  const [sourcesData, setSourcesData] = useState(null);
  const [conflictsData, setConflictsData] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState(null);
  const [selectedSignal, setSelectedSignal] = useState(null);
  const [briefOpen, setBriefOpen] = useState(false);
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false);

  const showToast = useCallback((message, kind = 'info') => {
    setToast({ message, kind });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const loadAll = useCallback(async (activeFilters) => {
    setError(null);
    try {
      const [ov, cor, sig, src, cf] = await Promise.all([
        fetchOverview(activeFilters.corridor),
        fetchCorridors(),
        fetchSignals({
          corridor: activeFilters.corridor,
          cadence: activeFilters.cadence,
          tier: activeFilters.tier,
          from: activeFilters.from,
          to: activeFilters.to,
          include_outliers: activeFilters.include_outliers,
        }),
        fetchSourcesStatus(),
        fetchConflicts(),
      ]);
      setOverview(ov);
      setCorridors(cor.corridors || []);
      setSignals(sig.signals || []);
      setSourcesData(src);
      setConflictsData(cf);
    } catch (err) {
      setError(err.message || 'Failed to load data from RoutePulse API');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll(filters);
  }, [filters, loadAll]);

  function handleChangeFilter(key, val) {
    setFilters((prev) => ({ ...prev, [key]: val }));
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const res = await triggerRefresh();
      const sh = res.source_health;
      const summaryText = sh
        ? `Refresh done: ${sh.ok}/${sh.total} live OK (${sh.stale} stale, ${sh.blocked} blocked, ${sh.error} err), ${res.records_upserted} rows upserted, ${res.conflicts_detected} conflicts.`
        : `Refresh done: ${res.sources_ok} live OK, ${res.sources_failed} non-OK, ${res.records_upserted} rows upserted, ${res.conflicts_detected} conflicts.`;
      showToast(summaryText, 'ok');
      await loadAll(filters);
    } catch (err) {
      showToast(err.message || 'Refresh failed — existing DB data preserved.', err.status === 429 ? 'warn' : 'error');
    } finally {
      setRefreshing(false);
    }
  }

  const openConflicts = overview?.completeness?.open_conflicts || 0;
  const nonOkSources =
    (overview?.completeness?.sources_stale || 0) +
    (overview?.completeness?.sources_blocked || 0) +
    (overview?.completeness?.sources_error || 0);

  return (
    <div className="app-shell">
      <div className="demo-banner" role="note">
        <span>
          <strong>Public Read-Only Mode:</strong> No login required · Live public sources + explicit{' '}
          <code>tier</code> provenance · Zero fabricated lane freight rates
        </span>
      </div>

      {overview?.has_offline_fixture ? (
        <div className="fixture-warning-banner" role="alert">
          <strong>OFFLINE FIXTURE MODE ACTIVE:</strong> Database contains explicitly labeled{' '}
          <code>fixture_offline</code> records for local testing. Do NOT cite these test records as live Indian freight rates.
        </div>
      ) : null}

      <CommandBar
        corridors={corridors}
        filters={filters}
        onChangeFilter={handleChangeFilter}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        onOpenBrief={() => setBriefOpen(true)}
        lastRefreshAt={overview?.last_refresh_at}
      />

      {toast ? (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.message}
        </div>
      ) : null}

      <main className="main-container">
        {error ? (
          <div className="error-banner" role="alert">
            <strong>API Error:</strong> {error}
          </div>
        ) : null}

        <ExecutiveStrip overview={overview} />

        <nav className="view-tabs" aria-label="Dashboard views">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'intelligence' ? 'active' : ''}`}
            onClick={() => setActiveTab('intelligence')}
          >
            Intelligence &amp; Signals
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'sources' ? 'active' : ''}`}
            onClick={() => setActiveTab('sources')}
          >
            Source Health, Conflicts &amp; Caveats
            {openConflicts > 0 ? <span className="tab-count tab-count-conflict">{openConflicts}</span> : null}
            {nonOkSources > 0 ? <span className="tab-count">{nonOkSources} non-OK</span> : null}
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'assistant' ? 'active' : ''}`}
            onClick={() => setActiveTab('assistant')}
          >
            AI Query Assistant
            <span className="tab-count tab-count-ai">SQL</span>
          </button>
        </nav>

        {loading ? (
          <div className="panel loading-panel">
            Loading live provenance records from SQLite… (On Render free tier, first cold-start wake-up can take ~20–40 seconds.)
          </div>
        ) : activeTab === 'intelligence' ? (
          <div className="stack-lg">
            {overview?.coverage_caveats ? (
              <div className="caveat-strip" role="note">
                <strong>Honest Scope Caveat:</strong>{' '}
                Direct FTL lane rates (<code>INR/trip</code>) are <span className="badge badge-tier-missing">Missing</span> (gated/commercial feeds — zero scraping/fabrication).{' '}
                CV sales (<code>VAHAN</code>) are <strong>intentionally excluded</strong> (CAPTCHA).{' '}
                Mandi prices (<code>INR/quintal</code>) are raw commodity prices, <em>not</em> demand-volume or disruption proxies.
              </div>
            ) : null}

            <div className="intel-grid">
              <MultiSeriesChart
                signals={signals}
                onSelectSignalTab={() => setActiveTab('sources')}
              />
              <DriverBreakdown overview={overview} />
            </div>

            <SignalsTable
              signals={signals}
              onSelectRow={(row) => setSelectedSignal(row)}
              includeOutliers={filters.include_outliers}
              onToggleOutliers={(val) => handleChangeFilter('include_outliers', val)}
            />
          </div>
        ) : activeTab === 'sources' ? (
          <SourcesConflictsView
            sourcesData={sourcesData}
            conflictsData={conflictsData}
          />
        ) : (
          <AiAssistantPanel activeCorridor={filters.corridor} />
        )}
      </main>

      <footer className="app-footer">
        <span>
          RoutePulse India · Freight Tiger Assignment · Fuel/FX/Mandi attribution:{' '}
          <a href="https://bhavdekho.in/" target="_blank" rel="noreferrer">bhavdekho.in</a> · Routing: OSRM · Weather: Open-Meteo
        </span>
        <span>All numbers computed deterministically from SQLite snapshots · Zero silent mock fallbacks</span>
      </footer>

      <button
        type="button"
        className="fab-assistant"
        onClick={() => setAssistantDrawerOpen(true)}
        aria-label="Open AI Query Assistant"
      >
        Ask AI (SQL)
      </button>

      {assistantDrawerOpen ? (
        <div
          className="drawer-backdrop"
          onClick={() => setAssistantDrawerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="AI Query Assistant Drawer"
        >
          <div className="drawer drawer-wide" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <div>
                <div className="drawer-eyebrow">Bounded &amp; Grounded</div>
                <h3 className="drawer-title">Quick AI Query Assistant</h3>
              </div>
              <button
                type="button"
                className="icon-close"
                onClick={() => setAssistantDrawerOpen(false)}
                aria-label="Close assistant drawer"
              >
                ×
              </button>
            </div>
            <div className="drawer-body">
              <AiAssistantPanel activeCorridor={filters.corridor} compact />
            </div>
          </div>
        </div>
      ) : null}

      <SignalDrawer signal={selectedSignal} onClose={() => setSelectedSignal(null)} />
      {briefOpen ? (
        <SubmissionBriefModal overview={overview} onClose={() => setBriefOpen(false)} />
      ) : null}
    </div>
  );
}
