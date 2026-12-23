function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CSV_COLUMNS = [
  'id',
  'corridor_or_scope',
  'origin',
  'destination',
  'signal_type',
  'value',
  'unit',
  'normalized_value',
  'normalized_unit',
  'observed_at',
  'cadence',
  'tier',
  'source_id',
  'source_url',
  'fetched_at',
  'conflict_group_id',
  'is_outlier',
  'confidence_note',
  'raw_snapshot_path',
];

export function signalsToCsv(rows) {
  const header = CSV_COLUMNS.join(',');
  const lines = rows.map((row) => CSV_COLUMNS.map((col) => escapeCsvCell(row[col])).join(','));
  return [header, ...lines].join('\r\n');
}
