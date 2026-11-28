import { describe, expect, it } from 'vitest';
import { addDays, computePeriod, formatRupiah } from '../src/lib/billing';

describe('billing period', () => {
  const now = new Date('2026-01-10T00:00:00.000Z');

  it('menambah hari dengan benar', () => {
    expect(addDays(now, 30).toISOString()).toBe('2026-02-09T00:00:00.000Z');
  });

  it('mulai dari hari ini jika tidak ada masa aktif', () => {
    const period = computePeriod(null, now, 30);
    expect(period.start.toISOString()).toBe(now.toISOString());
    expect(period.end.toISOString()).toBe('2026-02-09T00:00:00.000Z');
  });

  it('menambah dari activeUntil jika masih berlaku', () => {
    const period = computePeriod(new Date('2026-02-01T00:00:00.000Z'), now, 30);
    expect(period.start.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-03-03T00:00:00.000Z');
  });

  it('tidak memotong masa aktif yang sudah lampau', () => {
    const period = computePeriod(new Date('2026-01-01T00:00:00.000Z'), now, 30);
    expect(period.start.toISOString()).toBe(now.toISOString());
  });

  it('format rupiah', () => {
    expect(formatRupiah(150000)).toContain('150.000');
  });
});
