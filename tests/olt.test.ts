import { describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:./test-olt.db';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(48);
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'ab'.repeat(32);

const { classifyOptical, matchCustomer, normalizeText, parseOnuTable } =
  await import('../src/services/olt.service');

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
});

describe('Klasifikasi redaman', () => {
  it('memetakan level Rx dBm', () => {
    expect(classifyOptical(-18, true).level).toBe('bagus');
    expect(classifyOptical(-22.5, true).level).toBe('waspada');
    expect(classifyOptical(-25.5, true).level).toBe('lemah');
    expect(classifyOptical(-28, true).level).toBe('kritis');
    expect(classifyOptical(-28, false).level).toBe('offline');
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
