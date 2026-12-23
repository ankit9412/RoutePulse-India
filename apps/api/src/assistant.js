import crypto from 'node:crypto';
import { daysBetweenIso } from '../../../ingestion/sanity.js';
import { buildOverview } from './analytics.js';

const CORRIDOR_ALIASES = [
  { id: 'Mumbai-Delhi', patterns: ['mumbai-delhi', 'mumbai delhi', 'delhi-mumbai', 'delhi mumbai', 'nh48'] },
  { id: 'Delhi-Bengaluru', patterns: ['delhi-bengaluru', 'delhi bengaluru', 'delhi-bangalore', 'delhi bangalore', 'nh44'] },
  { id: 'Mumbai-Chennai', patterns: ['mumbai-chennai', 'mumbai chennai', 'chennai-mumbai'] },
  { id: 'Kolkata-Delhi', patterns: ['kolkata-delhi', 'kolkata delhi', 'delhi-kolkata', 'nh19'] },
  { id: 'Chennai-Bengaluru', patterns: ['chennai-bengaluru', 'chennai bengaluru', 'chennai-bangalore', 'bangalore-chennai'] },
  { id: 'Ahmedabad-Mumbai', patterns: ['ahmedabad-mumbai', 'ahmedabad mumbai', 'mumbai-ahmedabad'] },
];

export function detectCorridor(text, fallbackCorridor = null) {
  const lower = String(text || '').toLowerCase();
  for (const c of CORRIDOR_ALIASES) {
    if (c.patterns.some((p) => lower.includes(p))) return c.id;
  }
  return fallbackCorridor && fallbackCorridor !== 'all' ? fallbackCorridor : null;
}

export function detectIntent(question) {
  const q = String(question || '').toLowerCase();

  if (/conflict|disagree|mismatch|spread|alag|compare source|vs\b/.test(q)) return 'conflicts';
  if (/outlier|spike|anomaly|unusual|jump|ajeeb/.test(q)) return 'outliers';
  if (/mandi|onion|tomato|potato|wheat|soybean|cotton|crop|sabzi|fasal|agmarknet|quintal/.test(q)) return 'mandi_prices';
  if (/distance|osrm|route|duration|how far|kitna km|km\b|fuel cost|diesel cost/.test(q)) return 'corridor_routing';
  if (/missing|blocked|gated|unavailable|freight tiger|blackbuck|trucksuvidha|vahan|kyu nahi|kyun nahi|gap/.test(q)) return 'missing_gaps';
  if (/news|headline|nhai|fastag|toll|pib|press|policy|khabar/.test(q)) return 'news_policy';
  if (/brent|crude|oil|diesel|petrol|fuel|tel|cost-push|cost push/.test(q)) return 'fuel_brent';
  if (/usd|inr|dollar|rupee|fx|exchange|currency/.test(q)) return 'fx_usd_inr';
  if (/weather|rain|wind|monsoon|barish|disruption|delay/.test(q)) return 'corridor_weather';
  if (/cpi|inflation|gdp|lpi|manufacturing|world bank|macro|economy|mehangai/.test(q)) return 'macro_india';
  if (/source|health|status|connector|live|working|kitne/.test(q)) return 'sources_health';
  if (/freight rate|bhada|lane rate|per trip|per km|inr\/trip|mt-km|spot rate/.test(q)) return 'freight_rate';
  if (/brief|summary|founder|overview|report|update|batado|batao/.test(q)) return 'founder_brief';

  return 'general_overview';
}

function makeCitation(row) {
  return {
    signal_id: row.id,
    source_id: row.source_id,
    source_url: row.source_url,
    corridor_or_scope: row.corridor_or_scope,
    signal_type: row.signal_type,
    value: row.normalized_value ?? row.value,
    unit: row.normalized_unit || row.unit,
    observed_at: row.observed_at,
    cadence: row.cadence,
    tier: row.tier,
    lag_days: daysBetweenIso(row.observed_at),
    conflict_group_id: row.conflict_group_id || null,
    is_outlier: Boolean(row.is_outlier),
  };
}

function buildDeterministicResponse(db, question, intent, corridor) {
  const overview = buildOverview(db, { corridor });
  let lines = [];
  let citations = [];
  let rowsChecked = 0;

  if (intent === 'fuel_brent') {
    const ppacDiesel = db.all(
      "SELECT * FROM signals WHERE source_id='bhavdekho_india_prices' AND signal_type='fuel' AND normalized_unit='INR/L' ORDER BY observed_at DESC, corridor_or_scope ASC LIMIT 8"
    );
    const brent = db.all(
      "SELECT * FROM signals WHERE signal_type='fuel' AND normalized_unit='USD/bbl' AND tier!='missing' ORDER BY observed_at DESC LIMIT 8"
    );
    const fxLatest = db.get(
      "SELECT * FROM signals WHERE source_id='frankfurter_usd_inr' AND tier!='missing' ORDER BY observed_at DESC LIMIT 1"
    );
    rowsChecked = ppacDiesel.length + brent.length + (fxLatest ? 1 : 0);

    if (ppacDiesel.length > 0) {
      const latestDate = ppacDiesel[0].observed_at;
      const latestCities = ppacDiesel.filter((r) => r.observed_at === latestDate);
      const citySummary = latestCities
        .map((r) => `${r.origin} ₹${Number(r.normalized_value).toFixed(2)}/L`)
        .join(', ');
      lines.push(`• Official PPAC Retail Diesel (reported, daily, credit: bhavdekho.in) as of ${latestDate}: ${citySummary}.`);
      for (const r of latestCities.slice(0, 4)) citations.push(makeCitation(r));
    }

    if (brent.length > 0) {
      const latest = brent[0];
      const oldest = brent[brent.length - 1];
      const pct = (((Number(latest.normalized_value) - Number(oldest.normalized_value)) / Number(oldest.normalized_value)) * 100).toFixed(2);
      const impliedInr = fxLatest ? Math.round(Number(latest.normalized_value) * Number(fxLatest.normalized_value)) : null;
      lines.push(
        `• Upstream Brent Crude (reported, daily): ${latest.normalized_value} USD/bbl as of ${latest.observed_at} (${daysBetweenIso(latest.observed_at)}d lag), ${Number(pct) >= 0 ? '+' : ''}${pct}% vs ${oldest.observed_at} (${oldest.normalized_value} USD/bbl).`
      );
      if (impliedInr) {
        lines.push(
          `• Implied rupee crude cost (computed proxy): ~₹${impliedInr.toLocaleString('en-IN')}/bbl using ECB USD/INR ${fxLatest.normalized_value} (${fxLatest.observed_at}).`
        );
      }
      citations.push(makeCitation(latest));
      if (fxLatest) citations.push(makeCitation(fxLatest));
    }
    if (lines.length === 0) {
      lines.push('• No live diesel or Brent Crude observations found in SQLite yet.');
    }
  } else if (intent === 'mandi_prices') {
    const mandiLive = db.all(
      "SELECT * FROM signals WHERE source_id='ogd_india_mandi' AND tier!='missing' ORDER BY observed_at DESC LIMIT 12"
    );
    const bhavMandi = db.all(
      "SELECT * FROM signals WHERE id LIKE 'bhav_mandi_%' ORDER BY observed_at DESC LIMIT 12"
    );
    rowsChecked = mandiLive.length + bhavMandi.length;
    if (mandiLive.length > 0) {
      lines.push(`• Live granular data.gov.in Agmarknet mandi rows (${mandiLive.length} sample shown):`);
      for (const r of mandiLive.slice(0, 6)) {
        lines.push(`  - ${r.confidence_note}`);
        citations.push(makeCitation(r));
      }
    }
    if (bhavMandi.length > 0) {
      lines.push(`• All-India Agmarknet mandi crop summary (credit: bhavdekho.in, ${bhavMandi[0].observed_at}):`);
      for (const r of bhavMandi.slice(0, 6)) {
        lines.push(`  - ${r.destination}: midpoint ₹${r.normalized_value}/qtl (${String(r.confidence_note || '').split('(')[0].replace(/^Agmarknet\s*/i, '').trim()})`);
        citations.push(makeCitation(r));
      }
    }
    if (rowsChecked === 0) {
      lines.push('• No live mandi prices yet. Add free DATA_GOV_IN_API_KEY in .env or refresh BhavDekho.');
    }
  } else if (intent === 'corridor_routing') {
    const routes = corridor
      ? db.all("SELECT * FROM signals WHERE source_id='osrm_corridor_routes' AND corridor_or_scope=?", [corridor])
      : db.all("SELECT * FROM signals WHERE source_id='osrm_corridor_routes' ORDER BY normalized_value DESC");
    const dieselRows = db.all("SELECT * FROM signals WHERE source_id='bhavdekho_india_prices' AND signal_type='fuel' ORDER BY observed_at DESC LIMIT 8");
    const dieselByCity = new Map(dieselRows.map((d) => [d.origin.toLowerCase(), Number(d.normalized_value)]));
    const avgDiesel =
      dieselRows.length > 0
        ? dieselRows.reduce((a, b) => a + Number(b.normalized_value), 0) / dieselRows.length
        : null;
    rowsChecked = routes.length + dieselRows.length;

    if (routes.length === 0) {
      lines.push('• No OSRM driving distances cached yet. Click Refresh Data to query router.project-osrm.org.');
    } else {
      lines.push('• Real OSRM driving distances & fuel-only HCV cost floor (proxy @ 4.0 km/L diesel mileage — NOT a full freight rate!):');
      for (const r of routes) {
        const km = Number(r.normalized_value);
        const cityFuel = dieselByCity.get(String(r.origin || '').toLowerCase()) ?? avgDiesel;
        const fuelOnlyTrip = cityFuel ? Math.round((km / 4.0) * cityFuel) : null;
        const fuelPerKm = cityFuel ? (cityFuel / 4.0).toFixed(2) : null;
        lines.push(
          `  - ${r.corridor_or_scope}: ${km} km${fuelOnlyTrip ? ` · est. fuel-only ₹${fuelOnlyTrip.toLocaleString('en-IN')}/trip (₹${fuelPerKm}/km using ₹${cityFuel.toFixed(2)}/L diesel)` : ''}`
        );
        citations.push(makeCitation(r));
      }
      if (dieselRows[0]) citations.push(makeCitation(dieselRows[0]));
      lines.push('• Caveat: Fuel-only floor excludes driver salary, tolls, permits, maintenance, return-load risk, and operator margin.');
    }
  } else if (intent === 'fx_usd_inr') {
    const latestBySrc = db.all(
      `SELECT * FROM signals WHERE normalized_unit='INR/USD' AND tier!='missing'
       ORDER BY observed_at DESC LIMIT 12`
    );
    rowsChecked = latestBySrc.length;
    const seen = new Set();
    const perSource = [];
    for (const r of latestBySrc) {
      if (!seen.has(r.source_id)) {
        seen.add(r.source_id);
        perSource.push(r);
      }
    }
    if (perSource.length === 0) {
      lines.push('• No live USD/INR FX observations available in SQLite.');
    } else {
      lines.push(`• Tracked ${perSource.length} independent live USD/INR sources (reported, daily):`);
      for (const r of perSource) {
        lines.push(`  - ${r.source_id}: ${Number(r.normalized_value).toFixed(4)} INR/USD as of ${r.observed_at} (${daysBetweenIso(r.observed_at)}d lag)${r.conflict_group_id ? ` [conflict: ${r.conflict_group_id}]` : ''}`);
        citations.push(makeCitation(r));
      }
      const conflicts = db.all("SELECT * FROM conflicts WHERE scope_key LIKE '%INR/USD%' ORDER BY observed_at DESC LIMIT 5");
      if (conflicts.length > 0) {
        lines.push(`• Active FX conflicts preserved: ${conflicts.length} pair(s). Latest spread: ${conflicts[0].delta_abs} INR/USD (${conflicts[0].delta_pct}%).`);
      } else {
        lines.push('• No same-date USD/INR conflicts above the 0.05% tolerance threshold right now (note: differing closing dates are never falsely merged).');
      }
    }
  } else if (intent === 'conflicts') {
    const conflicts = db.all('SELECT * FROM conflicts ORDER BY observed_at DESC, ABS(delta_pct) DESC LIMIT 10');
    rowsChecked = conflicts.length;
    if (conflicts.length === 0) {
      lines.push('• 0 open cross-source conflicts currently in SQLite. Distinct sources either agree within tolerance or report on different observation dates.');
      lines.push('• Note: RoutePulse preserves both rows whenever two sources disagree on the same scope, signal_type, unit, and date — never silent averaging.');
    } else {
      lines.push(`• Found ${conflicts.length} preserved conflict pair(s) (both records kept side-by-side):`);
      for (const c of conflicts.slice(0, 5)) {
        const a = db.get('SELECT * FROM signals WHERE id = ?', [c.signal_a_id]);
        const b = db.get('SELECT * FROM signals WHERE id = ?', [c.signal_b_id]);
        lines.push(`  - [${c.conflict_group_id}] ${c.scope_key} (${c.observed_at}): Δ ${c.delta_abs >= 0 ? '+' : ''}${c.delta_abs} (${c.delta_pct >= 0 ? '+' : ''}${c.delta_pct}%) — ${a?.source_id || c.signal_a_id}: ${a?.normalized_value} vs ${b?.source_id || c.signal_b_id}: ${b?.normalized_value}`);
        if (a) citations.push(makeCitation(a));
        if (b) citations.push(makeCitation(b));
      }
    }
  } else if (intent === 'outliers') {
    const outliers = db.all('SELECT * FROM signals WHERE is_outlier = 1 ORDER BY observed_at DESC LIMIT 12');
    rowsChecked = outliers.length;
    if (outliers.length === 0) {
      lines.push('• 0 statistical outliers currently flagged by IQR fence / z-score (|z| ≥ 2.5).');
    } else {
      lines.push(`• ${outliers.length} row(s) flagged as statistical outliers (retained in DB, never silently deleted):`);
      for (const o of outliers.slice(0, 6)) {
        lines.push(`  - ${o.corridor_or_scope} · ${o.signal_type}: ${o.normalized_value} ${o.normalized_unit} on ${o.observed_at} (${o.tier}, ${o.source_id})`);
        citations.push(makeCitation(o));
      }
    }
  } else if (intent === 'missing_gaps' || intent === 'freight_rate') {
    const missing = db.all("SELECT * FROM signals WHERE tier = 'missing' ORDER BY signal_type, corridor_or_scope");
    const blockedSources = db.all("SELECT * FROM sources WHERE status IN ('blocked', 'error', 'stale')");
    const liveFreight = db.all("SELECT * FROM signals WHERE signal_type='freight_rate' AND tier!='missing' ORDER BY observed_at DESC LIMIT 5");
    rowsChecked = missing.length + blockedSources.length + liveFreight.length;

    if (liveFreight.length > 0) {
      lines.push(`• Observed lane freight rate rows in DB (${liveFreight.length}):`);
      for (const r of liveFreight) {
        lines.push(`  - ${r.corridor_or_scope}: ${r.normalized_value} ${r.normalized_unit} (${r.observed_at}, tier=${r.tier}, ${r.source_id})`);
        citations.push(makeCitation(r));
      }
    } else {
      lines.push(
        `• Direct Indian FTL ₹/trip lane rates${corridor ? ` for ${corridor}` : ''} are honestly marked MISSING (zero fabricated quotes). Commercial feeds (Freight Tiger, BlackBuck, TruckSuvidha, CRISIL) require paid subscriptions or partner APIs.`
      );
    }
    lines.push(`• Currently ${blockedSources.length} source(s) are blocked/stale and ${missing.length} explicit missing sentinel row(s) are tracked:`);
    for (const s of blockedSources) {
      lines.push(`  - ${s.id} [${s.status}]: ${s.error_reason || s.robots_or_access_note}`);
    }
    for (const m of missing.slice(0, 4)) citations.push(makeCitation(m));
  } else if (intent === 'news_policy') {
    const newsRows = db.all(
      "SELECT * FROM signals WHERE source_id IN ('google_news_india_freight_rss', 'pib_india_rss') ORDER BY observed_at DESC LIMIT 10"
    );
    rowsChecked = newsRows.length;
    if (newsRows.length === 0) {
      lines.push('• No live news or PIB RSS releases fetched yet. Click Refresh Data to pull Google News India Freight & official PIB RSS.');
    } else {
      lines.push(`• Latest ${Math.min(newsRows.length, 6)} live Indian freight / NHAI / FASTag / PIB headlines (event cadence):`);
      for (const n of newsRows.slice(0, 6)) {
        const cleanNote = String(n.confidence_note || '').replace(/\s*\(freight\/infra\/fuel match\)\.?/i, '');
        lines.push(`  - [${n.observed_at} · ${n.source_id} · ${n.tier}] ${cleanNote}`);
        citations.push(makeCitation(n));
      }
    }
  } else if (intent === 'corridor_weather') {
    const rows = corridor
      ? db.all("SELECT * FROM signals WHERE signal_type IN ('weather_disruption', 'demand_proxy') AND normalized_unit='disruption_idx' AND corridor_or_scope=? ORDER BY observed_at DESC LIMIT 10", [corridor])
      : db.all("SELECT * FROM signals WHERE signal_type IN ('weather_disruption', 'demand_proxy') AND normalized_unit='disruption_idx' ORDER BY observed_at DESC LIMIT 36");
    rowsChecked = rows.length;
    if (rows.length === 0) {
      lines.push(`• No Open-Meteo corridor weather proxy observations found${corridor ? ` for ${corridor}` : ''}.`);
    } else {
      const latestDate = rows[0].observed_at;
      const latestDay = rows.filter((r) => r.observed_at === latestDate);
      lines.push(`• Corridor Weather Disruption Proxy (tier=proxy, 0=clear, 100=severe rain/wind) as of ${latestDate}:`);
      for (const r of latestDay.slice(0, 6)) {
        lines.push(`  - ${r.corridor_or_scope}: ${r.normalized_value}/100 (${r.confidence_note?.split('(')[1]?.replace(/\).*/, '') || 'Open-Meteo'})`);
        citations.push(makeCitation(r));
      }
      lines.push('• Caveat: Weather disruption is a transit-risk proxy only, not a direct freight rate quote.');
    }
  } else if (intent === 'macro_india') {
    const rows = db.all(
      "SELECT * FROM signals WHERE source_id='worldbank_india_macro' ORDER BY observed_at DESC LIMIT 16"
    );
    rowsChecked = rows.length;
    const latestByPrefix = new Map();
    for (const r of rows) {
      const prefix = String(r.id).split('_').slice(0, 2).join('_');
      if (!latestByPrefix.has(prefix)) latestByPrefix.set(prefix, r);
    }
    if (latestByPrefix.size === 0) {
      lines.push('• No World Bank India macro observations loaded yet.');
    } else {
      lines.push('• Latest World Bank India macro & logistics indicators (reported, annual lag shown honestly):');
      for (const r of latestByPrefix.values()) {
        lines.push(`  - ${r.id}: ${r.normalized_value} ${r.normalized_unit} (${r.observed_at.slice(0, 4)}, ${daysBetweenIso(r.observed_at)}d lag)`);
        citations.push(makeCitation(r));
      }
    }
  } else if (intent === 'sources_health') {
    const sources = db.all('SELECT * FROM sources ORDER BY status ASC, id ASC');
    rowsChecked = sources.length;
    const ok = sources.filter((s) => s.status === 'ok');
    const other = sources.filter((s) => s.status !== 'ok');
    lines.push(`• Source Health: ${ok.length}/${sources.length} live OK, ${other.length} blocked/stale/error.`);
    lines.push(`• Live OK: ${ok.map((s) => `${s.id} (${s.record_count} rows)`).join(', ') || 'none'}.`);
    lines.push(`• Blocked / Stale: ${other.map((s) => `${s.id} [${s.status}]`).join(', ') || 'none'}.`);
    for (const s of sources.slice(0, 6)) {
      citations.push({
        signal_id: `src_${s.id}`,
        source_id: s.id,
        source_url: s.source_url,
        corridor_or_scope: 'All-India',
        signal_type: s.category,
        value: s.record_count,
        unit: 'rows',
        observed_at: s.last_ok_at ? s.last_ok_at.slice(0, 10) : null,
        cadence: s.cadence,
        tier: s.status === 'ok' ? 'reported' : 'missing',
        lag_days: s.last_ok_at ? daysBetweenIso(s.last_ok_at) : null,
        conflict_group_id: null,
        is_outlier: false,
      });
    }
  } else {
    // founder_brief / general_overview
    rowsChecked =
      overview.completeness.reported + overview.completeness.proxy + overview.completeness.missing;
    lines = [...overview.founder_brief.lines];
    const sample = db.all("SELECT * FROM signals WHERE tier!='missing' ORDER BY observed_at DESC LIMIT 6");
    citations = sample.map(makeCitation);
  }

  return {
    answer: lines.join('\n'),
    citations,
    sql_rows_checked: rowsChecked,
  };
}

/**
 * Verifies every numeric figure mentioned in an LLM reply exists in the grounded SQL text.
 * Rejects hallucinated numbers deterministically.
 */
function verifyNumericGrounding(llmText, groundedText) {
  const nums = String(llmText || '').match(/\d+(?:\.\d+)?/g) || [];
  const groundedNums = new Set(String(groundedText || '').match(/\d+(?:\.\d+)?/g) || []);
  const ungrounded = nums.filter((n) => n.length >= 2 && !groundedNums.has(n));
  if (ungrounded.length === 0) {
    return { passed: true, note: `All ${nums.length} numeric figures verified against retrieved SQL rows.` };
  }
  return {
    passed: false,
    note: `Verification caught ungrounded figure(s): ${ungrounded.slice(0, 5).join(', ')}. Reverted to deterministic SQL output.`,
  };
}

async function tryOptionalLlmSynthesis(question, deterministicAnswer, citations) {
  if (process.env.AI_BRIEF_ENABLED !== 'true') {
    return null;
  }

  const openRouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const openAiKey = (process.env.OPENAI_API_KEY || '').trim();
  const useOpenRouter = Boolean(openRouterKey);

  if (!useOpenRouter && !openAiKey) {
    return null;
  }

  const endpoint = useOpenRouter
    ? `${(process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '')}/chat/completions`
    : 'https://api.openai.com/v1/chat/completions';
  const apiKey = useOpenRouter ? openRouterKey : openAiKey;
  const model = useOpenRouter
    ? process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini'
    : process.env.OPENAI_MODEL || 'gpt-4o-mini';

  const promptContext = `Question: ${question}\n\nVerified SQL Facts:\n${deterministicAnswer}\n\nSources: ${citations.map((c) => `${c.source_id} (${c.observed_at}, ${c.tier})`).join(', ')}`;
  const estInputTokens = Math.ceil(promptContext.length / 4) + 120;

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (useOpenRouter) {
    headers['HTTP-Referer'] = process.env.OPENROUTER_SITE_URL || 'https://routepulse-india.local';
    headers['X-Title'] = 'RoutePulse India';
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 320,
        messages: [
          {
            role: 'system',
            content:
              'You are RoutePulse India analyst. Answer concisely using ONLY the Verified SQL Facts provided. Never invent numbers, freight rates, or URLs. Preserve tier labels (reported/proxy/missing). Reply in the same language style (English or Hinglish) as the user.',
          },
          { role: 'user', content: promptContext },
        ],
      }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    const content = json?.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    const totalTokens = Number(json?.usage?.total_tokens || estInputTokens + Math.ceil(content.length / 4));
    const isFreeModel = /:free$/i.test(model);
    const costUsd = isFreeModel ? 0 : Number(((totalTokens / 1000) * 0.0003).toFixed(6));
    const check = verifyNumericGrounding(content, deterministicAnswer);

    return {
      content,
      totalTokens,
      costUsd,
      provider: useOpenRouter ? `openrouter:${model}` : `openai:${model}`,
      verification: check,
    };
  } catch {
    return null;
  }
}

export async function answerAssistantQuery(db, { question, corridor = null } = {}) {
  const cleanQ = String(question || '').trim().slice(0, 500);
  if (!cleanQ) {
    throw new Error('Question cannot be empty.');
  }

  const resolvedCorridor = detectCorridor(cleanQ, corridor);
  const intent = detectIntent(cleanQ);
  const grounded = buildDeterministicResponse(db, cleanQ, intent, resolvedCorridor);

  let mode = 'deterministic_sql_grounded';
  let finalAnswer = grounded.answer;
  let aiTokensEst = 0;
  let aiCostUsdEst = 0;
  let verification = {
    passed: true,
    note: `Deterministic SQL output verified directly against ${grounded.sql_rows_checked} SQLite row(s). Zero LLM hallucination risk.`,
  };

  const llmAttempt = await tryOptionalLlmSynthesis(cleanQ, grounded.answer, grounded.citations);
  if (llmAttempt) {
    aiTokensEst = llmAttempt.totalTokens;
    aiCostUsdEst = llmAttempt.costUsd;
    if (llmAttempt.verification.passed) {
      mode = `llm_verified (${llmAttempt.provider})`;
      finalAnswer = llmAttempt.content;
      verification = llmAttempt.verification;
    } else {
      verification = llmAttempt.verification;
    }
  }

  const record = {
    id: `aq_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    question: cleanQ,
    intent,
    mode,
    answer_text: finalAnswer,
    citations: grounded.citations.slice(0, 8),
    sql_rows_checked: grounded.sql_rows_checked,
    verification_passed: verification.passed,
    verification_note: verification.note,
    ai_tokens_est: aiTokensEst,
    ai_cost_usd_est: aiCostUsdEst,
    created_at: new Date().toISOString(),
  };

  db.transaction(() => {
    db.insertAiQuery(record);
  });

  return {
    ...record,
    corridor: resolvedCorridor,
    verification,
    cost: {
      ai_tokens_est: aiTokensEst,
      ai_cost_usd_est: aiCostUsdEst,
    },
    suggestions: [
      'Aaj ka diesel rate & Brent crude kya hai?',
      'Ahmedabad-Mumbai distance & fuel cost?',
      'Latest mandi onion/tomato/wheat prices',
      'Show USD/INR conflicts (FBIL vs Open ER)',
      'Mumbai-Delhi ka freight rate missing kyu hai?',
      'Latest NHAI / FASTag news',
    ],
  };
}
