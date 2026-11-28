import { describe, expect, it } from 'vitest';
import { formatRate } from '../src/services/router-import.service';

describe('formatRate', () => {
  it('menampilkan limit bps RouterOS dalam satuan singkat', () => {
    expect(formatRate('10000000/10000000')).toBe('10M/10M');
    expect(formatRate('15000000/11000000')).toBe('15M/11M');
  });

  it('menangani limit kecil dan tanpa limit', () => {
    expect(formatRate('1000/1000')).toBe('1K/1K');
    expect(formatRate('0/0')).toBe('0/0');
  });
});
