/**
 * MoRTH VAHAN commercial vehicle registration connector.
 * Respects access controls: VAHAN uses an interactive JSF portal with session/CAPTCHA controls,
 * so automated scraping is intentionally NOT attempted. Records honest status='blocked' and tier='missing'.
 */
export async function fetchVahanCvSales(sourceConfig, { fetchedAt = new Date() } = {}) {
  return {
    status: 'blocked',
    error_reason:
      'Interactive JSF dashboard protected by session tokens/CAPTCHA. Automated scraping deliberately skipped to respect access controls.',
    raw_payload: null,
    raw_ext: 'json',
    signals: [
      {
        id: 'missing_vahan_cv_sales',
        corridor_or_scope: 'All-India',
        origin: 'All-India',
        destination: 'All-India',
        signal_type: 'vehicle_sales',
        value: null,
        unit: 'vehicles',
        observed_at: fetchedAt.toISOString().slice(0, 10),
        cadence: 'monthly',
        tier: 'missing',
        confidence_note:
          'MoRTH VAHAN monthly MHCV/LCV registration volume is gated behind interactive session/CAPTCHA. Export monthly CSV manually or connect authorized partner API.',
        source_id: sourceConfig.id,
        source_url: sourceConfig.source_url,
        fetched_at: fetchedAt.toISOString(),
      },
    ],
  };
}
