export const ISOLATION_MARK = 'BILLING-ISOLIR';
export const DEFAULT_ISOLATION_URL = 'https://kaliwarunet.my.id/isolir.html';

/** RouterOS 6 menolak parameter address-list pada /ip/dns/static. */
export function isRosUnknownParameterError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unknown parameter|no such parameter/i.test(message);
}

export interface IsolationRule {
  key: string;
  comment: string;
  params: string[];
}

/** Ambil hostname tanpa www, lalu pasangkan dengan alias www-nya. */
export function isolationHostnames(url: string): string[] {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    hostname = 'kaliwarunet.my.id';
  }
  return Array.from(new Set([hostname, `www.${hostname}`]));
}

/**
 * Urutan akhir di router (atas ke bawah):
 * 1. izinkan halaman isolir
 * 2. izinkan DNS
 * 3. blokir semua traffic lain
 */
export function isolationFilterRules(
  expiredList: string,
  allowedList: string,
  redirectPort?: number,
): IsolationRule[] {
  return [
    {
      key: 'ALLOW-PAGE',
      comment: `${ISOLATION_MARK}-ALLOW-PAGE`,
      params: [
        '=chain=forward',
        `=src-address-list=${expiredList}`,
        `=dst-address-list=${allowedList}`,
        '=protocol=tcp',
        `=dst-port=80,443${redirectPort ? `,${redirectPort}` : ''}`,
        '=action=accept',
      ],
    },
    {
      key: 'ALLOW-DNS-UDP',
      comment: `${ISOLATION_MARK}-ALLOW-DNS-UDP`,
      params: [
        '=chain=forward',
        `=src-address-list=${expiredList}`,
        '=protocol=udp',
        '=dst-port=53',
        '=action=accept',
      ],
    },
    {
      key: 'ALLOW-DNS-TCP',
      comment: `${ISOLATION_MARK}-ALLOW-DNS-TCP`,
      params: [
        '=chain=forward',
        `=src-address-list=${expiredList}`,
        '=protocol=tcp',
        '=dst-port=53',
        '=action=accept',
      ],
    },
    {
      key: 'DROP',
      comment: `${ISOLATION_MARK}-DROP`,
      params: [
        '=chain=forward',
        `=src-address-list=${expiredList}`,
        '=action=drop',
      ],
    },
  ];
}
