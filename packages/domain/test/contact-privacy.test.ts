import { describe, expect, it } from 'vitest';
import {
  blindIndexInputs, blindSearchInput, bulkAccessActive, contactVisibleUnmasked, isMaskedValue, maskEmail, maskPhone, revealAllowed,
} from '../src/contact-privacy.js';
import { DuplicateIndex } from '../src/import-dedup.js';

describe('K-1 masking', () => {
  it('e-mail: first letter + domain', () => {
    expect(maskEmail('ayse.yilmaz@firma.com.tr')).toBe('a***@firma.com.tr');
    expect(maskEmail(' Ali@Firma.COM ')).toBe('A***@firma.com');
    expect(maskEmail('bozuk')).toBe('***');
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail('')).toBeNull();
  });
  it('phone: TR keeps the first national digit and the last two', () => {
    expect(maskPhone('+905321234512')).toBe('+90 5** *** **12');
    expect(maskPhone('0532 123 45 12')).toBe('+90 5** *** **12');
    expect(maskPhone('(0216) 555 00 77')).toBe('+90 2** *** **77');
    expect(maskPhone('+44 20 7946 0958')).toBe('+44 ******** 58');
    expect(maskPhone('12')).toBe('***');
    expect(maskPhone(undefined)).toBeNull();
  });
  it('masked values are recognised (never written back)', () => {
    expect(isMaskedValue(maskEmail('a@b.com'))).toBe(true);
    expect(isMaskedValue(maskPhone('05321234567'))).toBe(true);
    expect(isMaskedValue('ayse@firma.com')).toBe(false);
    expect(isMaskedValue(null)).toBe(false);
  });
});

describe('K-1 blind-index normalization', () => {
  it('same address in different spellings → one input', () => {
    const a = blindIndexInputs({ emails: ['AYSE@Firma.com.tr'], phones: ['0532 123 45 67'] });
    const b = blindIndexInputs({ emails: ['mailto:ayse@firma.com.tr'], phones: ['+90 (532) 123-45-67'] });
    expect(a).toEqual(b);
    expect(a).toEqual([
      { kind: 'e', input: 'ayse@firma.com.tr' }, { kind: 'd', input: 'firma.com.tr' }, { kind: 'p', input: '+905321234567' },
    ]);
  });
  it('free-mail has no company-domain input; invalid values are skipped; duplicates collapse', () => {
    expect(blindIndexInputs({ emails: ['x@gmail.com', 'yok', 'X@GMAIL.com', null], phones: ['12', ''] })).toEqual([{ kind: 'e', input: 'x@gmail.com' }]);
    // Turkish dotted capital İ folds like the import normalizer
    expect(blindIndexInputs({ emails: ['İNFO@OTEL.COM'] })[0]).toEqual({ kind: 'e', input: 'info@otel.com' });
  });
  it('search text → exact e-mail / phone input, names fall through', () => {
    expect(blindSearchInput(' Ayse@Firma.com ')).toEqual({ kind: 'e', input: 'ayse@firma.com' });
    expect(blindSearchInput('0532 123 45 67')).toEqual({ kind: 'p', input: '+905321234567' });
    expect(blindSearchInput('Ayşe Yılmaz')).toBeNull();
    expect(blindSearchInput('')).toBeNull();
  });
  it('duplicate index matches blind tokens exactly like plain values', () => {
    const idx = new DuplicateIndex('company');
    idx.add({ id: 'c1', name: 'Anadolu İlaç A.Ş.', blindKeys: ['e:h1', 'd:h2', 'p:h3'] }, 'existing');
    const byMail = idx.candidates({ id: 'n1', name: 'Anadolu Ilaclari', blindKeys: ['e:h1'] });
    expect(byMail[0]).toMatchObject({ id: 'c1' });
    expect(byMail[0].reasons).toContain('email');
    const person = new DuplicateIndex('person');
    person.add({ id: 'p1', name: 'Ayşe Yılmaz', blindKeys: ['e:x1'] }, 'existing');
    expect(person.candidates({ id: 'p2', name: 'A. Yılmaz', blindKeys: ['e:x1'] })[0]).toMatchObject({ id: 'p1', confidence: 'exact' });
    expect(person.candidates({ id: 'p3', name: 'Zeynep Kaya', blindKeys: ['e:other'] })).toEqual([]);
  });
});

describe('K-1 who sees what', () => {
  const viewer = { isAdmin: false, customerIds: new Set(['c1']), supplierIds: new Set(['s1']) };
  it('admin sees everything; staff only their own projects’ records', () => {
    expect(contactVisibleUnmasked({ ...viewer, isAdmin: true }, { customerId: 'c9' })).toBe(true);
    expect(contactVisibleUnmasked(viewer, { customerId: 'c1' })).toBe(true);
    expect(contactVisibleUnmasked(viewer, { supplierId: 's1' })).toBe(true);
    expect(contactVisibleUnmasked(viewer, { customerId: 'c2' })).toBe(false);
    expect(contactVisibleUnmasked(viewer, {})).toBe(false);
  });
  it('bulk access grant expires', () => {
    const now = new Date('2026-12-09T10:00:00Z');
    expect(bulkAccessActive('2026-12-10T00:00:00Z', now)).toBe(true);
    expect(bulkAccessActive('2026-12-09T09:59:59Z', now)).toBe(false);
    expect(bulkAccessActive(null, now)).toBe(false);
  });
  it('daily reveal limit', () => {
    expect(revealAllowed(0, 20)).toEqual({ allowed: true, remaining: 19 });
    expect(revealAllowed(19, 20)).toEqual({ allowed: true, remaining: 0 });
    expect(revealAllowed(20, 20).allowed).toBe(false);
    expect(revealAllowed(0, 0).allowed).toBe(false);
  });
});
