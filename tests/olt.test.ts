import { describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:./test-olt.db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(48);
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'ab'.repeat(32);

const {
  buildOltConnectionMap,
  classifyOptical,
  linkKey,
  listOltSources,
  matchCustomer,
  normalizeText,
  parseOnuTable,
  resolveOltSource,
} = await import('../src/services/olt.service');

const sampleHtml = `
<html><head><script>
var onutable=new Array(
'0/1/1:1','man sugeng','04:7e:23:b4:9c:30','Up','0101','9127','5','36.00','3.00','11.00','2.18','-21.25',4850,24,1,117,'2026-11-25 23:45:54','2026-11-25 23:29:00',
'0/1/2:4','pak rodz','aa:bb:cc:dd:ee:ff','Down','0101','9127','5','30.00','3.00','11.00','1.80','-29.10',100,3,0,10,'2026-11-20 10:00:00','2026-11-21 10:00:00'
);
</script></head></html>`;

describe('OLT EPON parser', () => {
  it('membaca Rx/Tx dan status dari array GoAhead', () => {
    const rows = parseOnuTable(sampleHtml);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: '0/1/1:1',
      name: 'man sugeng',
      mac: '04:7e:23:b4:9c:30',
      status: 'Up',
      txDbm: 2.18,
      rxDbm: -21.25,
    });
    expect(rows[1].rxDbm).toBe(-29.1);
  });

  it('menolak halaman yang bukan tabel ONU', () => {
    expect(() => parseOnuTable('<html>login</html>')).toThrow();
  });

  it('membaca `-inf` dan `--` sebagai nilai kosong, bukan 0 dBm', () => {
    const html = `
      var onutable=new Array(
      '0/1/1:2','damis','58:60:10:09:48:20','Up','4853','cce4','5','43.00','3.00','11.00','2.08','-inf',241820,1,0,593,'2026-01-20 14:15:41','2026-01-20 14:15:26',
      '0/1/1:8','bagong','14:ad:ca:49:55:c0','Down','0101','9127','5','--','--','--','--','--',0,0,0,999,'0000-00-00 00:00:00','0000-00-00 00:00:00'
      );`;
    const rows = parseOnuTable(html);
    expect(rows[0].rxDbm).toBeNull();
    expect(rows[0].txDbm).toBe(2.08);
    expect(rows[1].rxDbm).toBeNull();
    expect(rows[1].temperatureC).toBeNull();
  });
});

describe('Klasifikasi redaman', () => {
  it('memetakan level Rx dBm', () => {
    expect(classifyOptical(-18, true).level).toBe('bagus');
    expect(classifyOptical(-22.5, true).level).toBe('waspada');
    expect(classifyOptical(-25.5, true).level).toBe('lemah');
    expect(classifyOptical(-28, true).level).toBe('kritis');
    expect(classifyOptical(-28, false).level).toBe('offline');
    expect(classifyOptical(null, true).level).toBe('tidak-dibaca');
    expect(classifyOptical(null, false).level).toBe('offline');
  });
});

describe('Dua sumber OLT', () => {
  it('mengenali OLT utama dan Wora Wari', () => {
    expect(listOltSources().map((source) => source.id)).toEqual(['utama', 'wora-wari']);
    expect(resolveOltSource(undefined)).toBe('utama');
    expect(resolveOltSource('wora-wari')).toBe('wora-wari');
    expect(() => resolveOltSource('salah')).toThrow();
  });

  it('membedakan kunci hubungan manual tiap OLT', () => {
    expect(linkKey('utama', '0/1/1:1')).toBe('oltLink:utama:0/1/1:1');
    expect(linkKey('wora-wari', '0/1/1:1')).toBe('oltLink:wora-wari:0/1/1:1');
  });
});

describe('Sinkron status jalur OLT ke billing', () => {
  it('menggabungkan dua OLT dan mengutamakan ONU yang down', () => {
    const map = buildOltConnectionMap([
      {
        sourceId: 'utama',
        sourceName: 'OLT 1 · Utama',
        generatedAt: '2026-11-29T09:00:00.000Z',
        onus: [
          { id: '0/1/1:1', name: 'sugeng', online: true, rxDbm: -21.25, customer: { id: 1 } },
          { id: '0/1/1:2', name: 'damis', online: true, rxDbm: -18, customer: { id: 2 } },
        ],
      },
      {
        sourceId: 'wora-wari',
        sourceName: 'OLT 2 · Wora Wari',
        generatedAt: '2026-11-29T09:01:00.000Z',
        onus: [
          { id: '0/1/1:9', name: 'sugeng', online: false, rxDbm: null, customer: { id: 1 } },
        ],
      },
    ]);

    expect(map.size).toBe(2);
    expect(map.get(1)).toMatchObject({
      sourceId: 'wora-wari',
      online: false,
      rxDbm: null,
      detectedAt: '2026-11-29T09:01:00.000Z',
    });
    expect(map.get(2)).toMatchObject({ sourceId: 'utama', online: true, rxDbm: -18 });
  });
});

describe('Pencocokan pelanggan', () => {
  const customers = [
    { id: 1, code: 'sugeng-caruban', name: 'sugeng caruban', status: 'ACTIVE', ipAddress: '1.1.1.1', phone: null, planName: null },
    { id: 2, code: 'pak-rodz', name: 'pak rodz', status: 'ACTIVE', ipAddress: '1.1.1.2', phone: null, planName: null },
  ];

  it('normalisasi nama dan mencocokkan kata kunci', () => {
    expect(normalizeText('Pak  Rodz!')).toBe('pakrodz');
    const [onu] = parseOnuTable(sampleHtml);
    const result = matchCustomer(onu, customers);
    expect(result.best?.id).toBe(1);

    const result2 = matchCustomer(parseOnuTable(sampleHtml)[1], customers);
    expect(result2.best?.id).toBe(2);
  });
});
