import React, { useState } from 'react';

export default function SubmissionBriefModal({ overview, onClose }) {
  const [copied, setCopied] = useState(false);
  if (!overview?.founder_brief) return null;

  const { lines, text, verification } = overview.founder_brief;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Founder brief and AI verification">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div className="drawer-eyebrow">Submission Readiness · Deterministic SQL Brief</div>
            <h3 className="drawer-title">5-Line Founder Update &amp; AI Cost Check</h3>
          </div>
          <button type="button" className="icon-close" onClick={onClose} aria-label="Close modal">×</button>
        </div>

        <div className="modal-body">
          <div className="brief-box">
            {lines.map((line, idx) => (
              <p key={idx} className="brief-line">{line}</p>
            ))}
          </div>

          <div className="verify-grid">
            <div className="verify-stat">
              <span>Computation Mode</span>
              <strong className="mono">{verification.mode}</strong>
            </div>
            <div className="verify-stat">
              <span>DB Rows Checked</span>
              <strong className="mono">{verification.checked_against_db_rows}</strong>
            </div>
            <div className="verify-stat">
              <span>Est. AI Tokens (Runs)</span>
              <strong className="mono">{verification.ai_tokens_est}</strong>
            </div>
            <div className="verify-stat">
              <span>Est. AI Cost (USD)</span>
              <strong className="mono">${Number(verification.ai_cost_usd_est).toFixed(4)}</strong>
            </div>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={handleCopy}>
              {copied ? 'Copied to clipboard ✓' : 'Copy 5-Line Update'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    </div>
  );
}
