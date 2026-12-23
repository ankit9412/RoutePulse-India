import React, { useEffect, useState } from 'react';
import { askAssistant, fetchAssistantHistory } from '../api.js';
import { formatTimestamp, tierLabel } from '../utils/format.js';

const STARTER_PROMPTS = [
  'Aaj ka diesel rate & Brent crude kya hai?',
  'Ahmedabad-Mumbai distance & fuel cost?',
  'Latest mandi onion/tomato/wheat prices',
  'Show USD/INR conflicts (FBIL vs Open ER)',
  'Mumbai-Delhi ka freight rate missing kyu hai?',
  'Latest NHAI / FASTag news',
  'Kaunse sources live vs blocked hain?',
  '5-line founder summary batao',
];

export default function AiAssistantPanel({ activeCorridor = 'all', compact = false }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [messages, setMessages] = useState([]);
  const [totals, setTotals] = useState({ count: 0, ai_tokens_est: 0, ai_cost_usd_est: 0 });

  useEffect(() => {
    let alive = true;
    fetchAssistantHistory()
      .then((data) => {
        if (!alive) return;
        setTotals(data.totals || { count: 0, ai_tokens_est: 0, ai_cost_usd_est: 0 });
        if (Array.isArray(data.queries) && data.queries.length > 0) {
          setMessages(
            data.queries
              .slice(0, 5)
              .reverse()
              .map((q) => ({
                id: q.id,
                question: q.question,
                answer_text: q.answer_text,
                mode: q.mode,
                intent: q.intent,
                citations: q.citations || [],
                sql_rows_checked: q.sql_rows_checked,
                verification: {
                  passed: q.verification_passed,
                  note: q.verification_note,
                },
                cost: {
                  ai_tokens_est: q.ai_tokens_est,
                  ai_cost_usd_est: q.ai_cost_usd_est,
                },
                created_at: q.created_at,
              }))
          );
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function handleSubmit(textOverride = null) {
    const q = (textOverride ?? question).trim();
    if (!q || loading) return;
    setError(null);
    setLoading(true);
    try {
      const reply = await askAssistant(q, activeCorridor);
      setMessages((prev) => [...prev, reply]);
      setTotals((prev) => ({
        count: prev.count + 1,
        ai_tokens_est: prev.ai_tokens_est + Number(reply.cost?.ai_tokens_est || 0),
        ai_cost_usd_est: Number((prev.ai_cost_usd_est + Number(reply.cost?.ai_cost_usd_est || 0)).toFixed(6)),
      }));
      if (!textOverride) setQuestion('');
    } catch (err) {
      setError(err.message || 'Could not query AI assistant.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className={`panel assistant-panel ${compact ? 'assistant-compact' : ''}`} aria-label="Grounded AI Query Assistant">
      <div className="panel-header">
        <div>
          <h2 className="panel-title">AI Query Assistant (SQL-Grounded · English &amp; Hinglish)</h2>
          <p className="panel-subtitle">
            Answers strictly from persisted SQLite rows with citation links, verification check &amp; cost log — zero hallucinated freight rates.
          </p>
        </div>
        <div className="assistant-cost-pill mono">
          {totals.count} queries · {totals.ai_tokens_est} tok · ${Number(totals.ai_cost_usd_est || 0).toFixed(4)}
        </div>
      </div>

      <div className="starter-row" role="group" aria-label="Starter questions">
        {STARTER_PROMPTS.slice(0, compact ? 4 : 8).map((p) => (
          <button
            key={p}
            type="button"
            className="starter-chip"
            disabled={loading}
            onClick={() => handleSubmit(p)}
          >
            {p}
          </button>
        ))}
      </div>

      <div className="chat-thread" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty-state">
            Ask anything about Brent crude, USD/INR FX conflicts, corridor weather proxies, live NHAI/FASTag/PIB news, or why Indian FTL lane rates are missing.
          </div>
        ) : (
          messages.map((m) => (
            <article key={m.id} className="chat-turn">
              <div className="chat-user-bubble">
                <strong>You:</strong> {m.question}
              </div>

              <div className="chat-ai-card">
                <div className="chat-ai-meta">
                  <span className={`badge ${m.verification?.passed ? 'badge-status-ok' : 'badge-status-stale'}`}>
                    {m.verification?.passed ? '✓ Grounding Verified' : '⚠ Reverted to SQL'}
                  </span>
                  <span className="badge badge-neutral">{m.mode}</span>
                  <span className="badge badge-tier-reported">intent: {m.intent}</span>
                  <span className="muted small mono">
                    {m.sql_rows_checked} SQL rows · {m.cost?.ai_tokens_est || 0} tok · ${Number(m.cost?.ai_cost_usd_est || 0).toFixed(4)}
                  </span>
                </div>

                <pre className="chat-answer-text">{m.answer_text}</pre>

                {m.verification?.note ? (
                  <div className="chat-verify-note">{m.verification.note}</div>
                ) : null}

                {m.citations && m.citations.length > 0 ? (
                  <div className="citation-list">
                    <span className="citation-label">Provenance citations:</span>
                    {m.citations.map((c, idx) => (
                      <a
                        key={`${m.id}-${c.signal_id}-${idx}`}
                        href={c.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="citation-chip"
                        title={`${c.corridor_or_scope} · ${c.value ?? 'missing'} ${c.unit} · ${c.cadence}`}
                      >
                        <span className={`badge badge-tier-${c.tier}`}>{tierLabel(c.tier)}</span>
                        <span className="mono">{c.source_id}</span>
                        <span className="muted">{c.observed_at || 'n/a'}</span>
                        <span>↗</span>
                      </a>
                    ))}
                  </div>
                ) : null}

                <div className="chat-ts">{formatTimestamp(m.created_at)}</div>
              </div>
            </article>
          ))
        )}
      </div>

      {error ? <div className="error-note small">{error}</div> : null}

      <form
        className="chat-input-row"
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        <input
          type="text"
          className="chat-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder='Ask in English or Hinglish — e.g. "Brent crude rate kya hai?" or "conflicts dikhao"'
          disabled={loading}
          aria-label="Ask AI Query Assistant"
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()}>
          {loading ? 'Querying SQL…' : 'Ask'}
        </button>
      </form>
    </section>
  );
}
