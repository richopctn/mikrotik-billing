import { describe, expect, it } from 'vitest';
import { deltaBps, parseCounter, parseHostIp, parseQueuePair } from '../src/lib/traffic';

describe('traffic parser', () => {
  it('membaca counter dan suffix RouterOS', () => {
    expect(parseCounter('9715701839')).toBe(9715701839);
    expect(parseCounter('1.5M')).toBe(1_500_000);
    expect(parseCounter('not a number')).toBe(0);
  });

  it('membaca pasangan upload/download dari queue', () => {
    expect(parseQueuePair('440256/18821688')).toEqual({
      upload: 440256,
      download: 18821688,
    });
    expect(parseQueuePair('1M/2M')).toEqual({ upload: 1_000_000, download: 2_000_000 });
  });

  it('hanya menerima target host /32', () => {
    expect(parseHostIp('192.168.44.15/32')).toBe('192.168.44.15');
    expect(parseHostIp('192.168.44.0/24')).toBeNull();
  });

  it('menghitung rate bit/detik dari selisih counter', () => {
    expect(deltaBps(2000, 1000, 2)).toBe(4000);
    expect(deltaBps(500, 1000, 2)).toBe(0);
    expect(deltaBps(2000, undefined, 2)).toBe(0);
  });
});
