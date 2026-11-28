function formatRatePart(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return value;
  const units: Array<[number, string]> = [
    [1_000_000_000, 'G'],
    [1_000_000, 'M'],
    [1_000, 'K'],
  ];
  for (const [divisor, label] of units) {
    if (amount >= divisor && amount % divisor === 0) return `${amount / divisor}${label}`;
  }
  return String(amount);
}

/** Ubah limit bps RouterOS (mis. 10000000/10000000) jadi 10M/10M. */
export function formatRate(limit: string): string {
  const [rx, tx] = limit.split('/');
  if (!tx) return limit;
  return `${formatRatePart(rx)}/${formatRatePart(tx)}`;
}
