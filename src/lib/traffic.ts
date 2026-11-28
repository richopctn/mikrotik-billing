/** Parser nilai traffic RouterOS: counter byte dan rate bit/detik. */

export function parseCounter(value?: string | number | null): number {
  const text = String(value ?? '').trim();
  const match = /^(\d+(?:\.\d+)?)\s*([kKmMgG]?)$/.exec(text);
  if (!match) return 0;

  const multiplier =
    { k: 1_000, m: 1_000_000, g: 1_000_000_000 }[match[2].toLowerCase() as 'k' | 'm' | 'g'] ?? 1;
  const result = Number(match[1]) * multiplier;
  return Number.isFinite(result) && result > 0 ? result : 0;
}

/** Queue RouterOS menulis `upload/download`, mis. `440256/18821688`. */
export function parseQueuePair(value?: string | null): { upload: number; download: number } {
  const [upload = '0', download = '0'] = String(value ?? '').split('/');
  return { upload: parseCounter(upload), download: parseCounter(download) };
}

/** Hanya queue host (/32) yang bisa dipetakan ke pelanggan static IP. */
export function parseHostIp(target?: string | null): string | null {
  return /^(\d{1,3}(?:\.\d{1,3}){3})\/32$/.exec(String(target ?? '').trim())?.[1] ?? null;
}

/** Selisih counter byte per detik, dikonversi ke bit/detik. Counter reset → 0. */
export function deltaBps(
  currentBytes: number,
  previousBytes: number | undefined,
  seconds: number,
): number {
  if (previousBytes === undefined || seconds <= 0 || currentBytes < previousBytes) return 0;
  return Math.round(((currentBytes - previousBytes) / seconds) * 8);
}
