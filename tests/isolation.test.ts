import { describe, expect, it } from 'vitest';
import {
  ISOLATION_MARK,
  isRosUnknownParameterError,
  isolationFilterRules,
  isolationHostnames,
} from '../src/lib/isolation';

describe('isolation', () => {
  it('membuat hostname utama dan www', () => {
    expect(isolationHostnames('https://kaliwarunet.my.id/isolir.html')).toEqual([
      'kaliwarunet.my.id',
      'www.kaliwarunet.my.id',
    ]);
    expect(isolationHostnames('https://www.kaliwarunet.my.id/isolir.html')).toEqual([
      'kaliwarunet.my.id',
      'www.kaliwarunet.my.id',
    ]);
  });

  it('mendeteksi error parameter yang tidak didukung RouterOS 6', () => {
    expect(isRosUnknownParameterError(new Error('unknown parameter'))).toBe(true);
    expect(isRosUnknownParameterError('no such parameter')).toBe(true);
    expect(isRosUnknownParameterError(new Error('failure: already have such entry'))).toBe(false);
  });

  it('mengurutkan aturan isolir dengan drop di paling bawah', () => {
    const rules = isolationFilterRules('billing-expired', 'billing-isolir-allowed');
    expect(rules.map((rule) => rule.key)).toEqual([
      'ALLOW-PAGE',
      'ALLOW-DNS-UDP',
      'ALLOW-DNS-TCP',
      'DROP',
    ]);
    expect(rules[3].comment).toBe(`${ISOLATION_MARK}-DROP`);
    expect(rules[3].params).toContain('=action=drop');
    expect(rules[0].params).toContain('=dst-address-list=billing-isolir-allowed');
    expect(isolationFilterRules('billing-expired', 'billing-isolir-allowed', 8081)[0].params).toContain(
      '=dst-port=80,443,8081',
    );
  });
});
