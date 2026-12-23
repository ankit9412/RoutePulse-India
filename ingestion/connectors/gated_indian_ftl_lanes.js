/**
 * Tracks gated/paywalled Indian road-freight FTL lane-rate exchanges
 * (Freight Tiger, BlackBuck, TruckSuvidha, ICRA/CRISIL freight indices).
 * Emits explicit tier='missing' sentinels for each tracked corridor so the UI
 * and completeness metrics honestly expose the gap rather than fabricating ₹/trip rates.
 */
export async function fetchGatedIndianFtlLanes(
  sourceConfig,
  { corridors = [], fetchedAt = new Date() } = {}
) {
  const today = fetchedAt.toISOString().slice(0, 10);
  const signals = corridors.map((c) => ({
    id: `missing_ftl_${c.id.replace(/[^a-zA-Z0-9]/g, '_')}`,
    corridor_or_scope: c.id,
    origin: c.origin,
    destination: c.destination,
    signal_type: 'freight_rate',
    value: null,
    unit: 'INR/MT-km',
    observed_at: today,
    cadence: 'daily',
    tier: 'missing',
    confidence_note:
      'Commercial FTL lane-rate quote gated (Freight Tiger / BlackBuck / TruckSuvidha / CRISIL). Zero fabricated ₹/trip rates emitted; substitute upstream cost-push & weather proxy cues separately.',
    source_id: sourceConfig.id,
    source_url: sourceConfig.source_url,
    fetched_at: fetchedAt.toISOString(),
  }));

  return {
    status: 'blocked',
    error_reason:
      'Direct Indian FTL spot/contract ₹/trip lane rates require commercial subscriptions or partner API credentials. Explicitly tracked as missing coverage.',
    raw_payload: null,
    raw_ext: 'json',
    signals,
  };
}
