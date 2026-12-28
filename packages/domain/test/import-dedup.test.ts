import { describe, expect, it } from 'vitest';
import {
  DuplicateIndex, companyKey, describeCandidate, emailDomain, findImportDuplicates, nameSimilarity, normalizeEmail, normalizePhone,
  normalizeTaxNo, personKey, tcknChecksumOk, vknChecksumOk,
} from '../src/import-dedup.js';
import { importNaturalKey, isDedupEntity, matchHeaders, normalizeImportRow } from '../src/initial-import.js';

const opts = { today: '2026-12-06', windowMonths: 18 };

describe('v0.6 founding load — normalizers', () => {
  it('company key: Turkish case + legal-form suffixes + Otel / Hotel', () => {
    expect(companyKey('Moda Sahil Otel A.Ş.')).toBe('MODASAHIL');
    expect(companyKey('MODA SAHİL HOTEL')).toBe('MODASAHIL');
    expect(companyKey('moda sahil turizm ltd. şti.')).toBe('MODASAHIL');
    expect(companyKey('Ege Otomotiv San. ve Tic. A.Ş.')).toBe('EGEOTOMOTIV');
    expect(companyKey('Otel A.Ş.')).toBe('OTELAS'); // all noise → plain folded words
    expect(companyKey('Işık & Çağ Ltd')).toBe(companyKey('ISIK VE CAG'));
  });
  it('person key: titles dropped, order-insensitive, Turkish folding', () => {
    expect(personKey('Dr. Ayşe YILMAZ')).toBe(personKey('yılmaz, ayşe'));
    expect(personKey('Sn. İsmail Öztürk')).toBe('ISMAIL OZTURK');
  });
  it('e-mail: lower-case, mailto / display name stripped, invalid flagged; free-mail has no company domain', () => {
    expect(normalizeEmail(' Ayşe <AYSE.Yilmaz@Otel.COM.TR> ')).toEqual({ value: 'ayse.yilmaz@otel.com.tr', invalid: false });
    expect(normalizeEmail('mailto:INFO@ISTANBUL.COM').value).toBe('info@istanbul.com');
    expect(normalizeEmail('yok')).toEqual({ value: null, invalid: true });
    expect(normalizeEmail('')).toEqual({ value: null, invalid: false });
    expect(emailDomain('a@gmail.com')).toBeNull();
    expect(emailDomain('a@otel.com.tr')).toBe('otel.com.tr');
  });
  it('phone → E.164 with TR default', () => {
    for (const v of ['0532 123 45 67', '(0532) 123-4567', '+90 532 123 45 67', '0090 532 123 45 67', '905321234567', '5321234567', 5321234567]) {
      expect(normalizePhone(v).value, String(v)).toBe('+905321234567');
    }
    expect(normalizePhone('0216 555 00 00 dahili 123').value).toBe('+902165550000');
    expect(normalizePhone('444 1 234').value).toBe('+904441234');
    expect(normalizePhone('+44 20 7946 0958').value).toBe('+442079460958');
    expect(normalizePhone('0044 20 7946 0958').value).toBe('+442079460958');
    expect(normalizePhone('12345')).toEqual({ value: null, invalid: true });
    expect(normalizePhone(null)).toEqual({ value: null, invalid: false });
  });
  it('tax numbers: VKN / TCKN check digits', () => {
    expect(vknChecksumOk('1234567890')).toBe(true);
    expect(vknChecksumOk('1234567891')).toBe(false);
    expect(tcknChecksumOk('10000000146')).toBe(true);
    expect(tcknChecksumOk('10000000147')).toBe(false);
    expect(normalizeTaxNo('123-456-7890')).toMatchObject({ value: '1234567890', kind: 'vkn', checksumOk: true });
    expect(normalizeTaxNo('12 34')).toMatchObject({ value: null, invalid: true });
  });
  it('trigram similarity on the pg_trgm scale', () => {
    expect(nameSimilarity('MODASAHIL', 'MODASAHIL')).toBe(1);
    expect(nameSimilarity('KALAMISMARINA', 'KALAMISMARİNA'.replace('İ', 'I'))).toBe(1);
    expect(nameSimilarity('KALAMIS MARINA', 'KALAMIS MARINAA')).toBeGreaterThan(0.8);
    expect(nameSimilarity('MODASAHIL', 'BEYKOZKORU')).toBeLessThan(0.2);
  });
});

describe('v0.6 founding load — duplicate proposals', () => {
  it('companies: same VKN exact; different VKN never; same name + city exact; other city probable', () => {
    const existing = [
      { id: 'e1', name: 'Moda Sahil Otel A.Ş.', taxNo: '1112223334', city: 'İstanbul' },
      { id: 'e2', name: 'Hilton', city: 'Ankara' },
      { id: 'e3', name: 'Kalamış Marina Hotel', city: 'İstanbul', emails: ['satis@kalamis.example.com'] },
    ];
    const res = findImportDuplicates('company', [
      { id: 'r1', name: 'MODA SAHİL TURİZM', taxNo: '1112223334', city: 'istanbul' },
      { id: 'r2', name: 'Moda Sahil Otel', taxNo: '9998887776', city: 'İstanbul' },
      { id: 'r3', name: 'Hilton', city: 'İstanbul' },
      { id: 'r4', name: 'Hilton Otel', city: 'Ankara' },
      { id: 'r5', name: 'Kalamis Marinaa Hotel', city: 'İSTANBUL' },
      { id: 'r6', name: 'Beykoz Koru', city: 'İstanbul' },
    ], existing);
    expect(res.get('r1')![0]).toMatchObject({ id: 'e1', source: 'existing', confidence: 'exact', reasons: ['tax_no'] });
    expect(res.get('r2')?.some((c) => c.id === 'e1')).toBeFalsy(); // VKN differs → separate legal entity
    expect(res.get('r3')![0]).toMatchObject({ id: 'e2', confidence: 'probable' });
    expect(res.get('r3')![0].reasons).toContain('other_city');
    expect(res.get('r4')![0]).toMatchObject({ id: 'e2', confidence: 'exact', reasons: ['same_name_city'] });
    expect(res.get('r5')![0]).toMatchObject({ id: 'e3', confidence: 'probable', reasons: ['similar_name'] });
    expect(res.has('r6')).toBe(false);
  });

  it('in-file duplicates point to the EARLIER row (the first one is the primary)', () => {
    const res = findImportDuplicates('company', [
      { id: 'a', name: 'Anadolu İlaç A.Ş.' },
      { id: 'b', name: 'ANADOLU ILAC' },
      { id: 'c', name: 'Anadolu İlaç Sanayi ve Ticaret A.Ş.' },
    ], []);
    expect(res.has('a')).toBe(false);
    expect(res.get('b')![0]).toMatchObject({ id: 'a', source: 'staged', confidence: 'exact' });
    expect(res.get('c')!.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('similar name with a weaker score needs a second signal (phone / e-mail domain)', () => {
    const existing = [{ id: 'e', name: 'Boğaziçi Enerji', emails: ['info@bogazici-enerji.example.com'], phones: ['+902125550000'] }];
    expect(findImportDuplicates('company', [{ id: 'r', name: 'Boğaziçi Enerji Yatırım' }], existing).has('r')).toBe(false);
    const hit = findImportDuplicates('company', [{ id: 'r', name: 'Boğaziçi Enerji Yatırım', phones: ['+902125550000'] }], existing).get('r')!;
    expect(hit[0]).toMatchObject({ id: 'e', confidence: 'probable' });
    expect(hit[0].reasons).toEqual(expect.arrayContaining(['phone', 'similar_name']));
    expect(describeCandidate(hit[0])).toMatch(/aynı telefon, benzer ad \(benzerlik %\d+\)/);
  });

  it('persons: e-mail exact; same name + same org exact; switchboard phone alone is not a match', () => {
    const existing = [
      { id: 'p1', name: 'Ayşe Yılmaz', emails: ['ayse@moda.example.com'], org: 'S1', phones: ['+902165550000'] },
      { id: 'p2', name: 'Mehmet Kaya', org: 'S1', phones: ['+902165550000'] },
    ];
    const res = findImportDuplicates('person', [
      { id: 'r1', name: 'A. Yılmaz', emails: ['AYSE@moda.example.com'] },
      { id: 'r2', name: 'YILMAZ AYŞE', org: 'S1' },
      { id: 'r3', name: 'Zeynep Demir', org: 'S1', phones: ['+902165550000'] },
      { id: 'r4', name: 'Mehmet Kaya', org: 'S2' },
      { id: 'r5', name: 'Mehmet Kaya' },
    ], existing);
    expect(res.get('r1')![0]).toMatchObject({ id: 'p1', confidence: 'exact', reasons: ['email'] });
    expect(res.get('r2')![0]).toMatchObject({ id: 'p1', confidence: 'exact' });
    expect(res.has('r3')).toBe(false);
    expect(res.has('r4')).toBe(false); // namesake at another company
    expect(res.get('r5')![0]).toMatchObject({ id: 'p2', confidence: 'probable', reasons: ['same_name'] });
  });

  it('20.000 records stay fast (blocking) and find every planted duplicate', () => {
    const idx = new DuplicateIndex('company');
    const cities = ['İstanbul', 'Ankara', 'İzmir', 'Antalya', 'Muğla'];
    const t0 = Date.now();
    let found = 0;
    for (let i = 0; i < 20_000; i++) {
      const dup = i % 100 === 99; // every 100th row repeats row i-50 with a different spelling
      const n = dup ? i - 50 : i;
      const r = { id: `r${i}`, name: `${dup ? 'otel ' : ''}Firma ${n.toString(36).toUpperCase()} ${dup ? 'A.Ş.' : 'Turizm'}`, city: cities[n % 5] };
      const c = idx.candidates(r);
      if (dup && c[0]?.id === `r${n}`) found++;
      idx.add(r, 'staged');
    }
    expect(found).toBe(200);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });
});

describe('v0.6 founding load — templates', () => {
  it('contacts template: Turkish headers + aliases, normalized row, KVKK legal basis default', () => {
    const m = matchHeaders('contacts', ['Ad Soyad', 'Görev', 'Firma', 'E-posta', 'Cep', 'Kaynak']);
    expect(m.keys).toEqual(['full_name', 'job_title', 'organization', 'email', 'mobile', 'source']);
    expect(m.missing).toEqual([]);
    const r = normalizeImportRow('contacts', { full_name: 'Ayşe Yılmaz', email: 'AYSE@Otel.com', mobile: '0532 123 45 67', organization_type: 'tesis' }, opts);
    expect(r.data).toMatchObject({ fullName: 'Ayşe Yılmaz', email: 'ayse@otel.com', mobile: '+905321234567', organizationType: 'supplier', legalBasis: 'legitimate_interest' });
    expect(r.issues.map((i) => i.code)).toEqual(['LEGAL_BASIS_DEFAULT']);
    const bad = normalizeImportRow('contacts', { full_name: 'X Y', email: 'yok', phone: '12', legal_basis: 'bilmiyorum', organization_type: 'uzay' }, opts);
    expect(bad.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['INVALID_EMAIL', 'INVALID_PHONE', 'NO_CONTACT_INFO', 'UNKNOWN_LEGAL_BASIS', 'UNKNOWN_ORG_TYPE']));
    expect(normalizeImportRow('contacts', { email: 'a@b.com' }, opts).issues.map((i) => i.code)).toContain('REQUIRED');
    expect(importNaturalKey('contacts', r.data)).toBe('email:ayse@otel.com');
  });
  it('customers (= firma) template: company phone / e-mail / web site normalized; old headers keep their meaning', () => {
    expect(matchHeaders('customers', ['Müşteri adı', 'Telefon', 'Santral', 'Web']).keys).toEqual(['name', 'contact_phone', 'company_phone', 'website']);
    const r = normalizeImportRow('customers', { name: 'Anadolu İlaç A.Ş.', company_phone: '0216 000 00 00', company_email: 'INFO@anadolu.com', website: 'https://www.anadolu.com/' }, opts);
    expect(r.data).toMatchObject({ companyPhone: '+902160000000', companyEmail: 'info@anadolu.com', website: 'www.anadolu.com' });
  });
  it('dedup entities', () => {
    expect(isDedupEntity('contacts')).toBe(true);
    expect(isDedupEntity('projects')).toBe(false);
  });
});
