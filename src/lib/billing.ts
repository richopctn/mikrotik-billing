const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date: Date | string, days: number): Date {
  return new Date(new Date(date).getTime() + days * DAY_MS);
}

/**
 * Periode baru selalu dimulai dari activeUntil lama kalau masih di depan.
 * Jadi pembayaran sebelum jatuh tempo tidak memotong masa aktif.
 */
export function computePeriod(
  currentActiveUntil: Date | null,
  now: Date,
  durationDays: number,
): { start: Date; end: Date } {
  const start =
    currentActiveUntil && currentActiveUntil.getTime() > now.getTime()
      ? new Date(currentActiveUntil)
      : new Date(now);
  return { start, end: addDays(start, durationDays) };
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}
