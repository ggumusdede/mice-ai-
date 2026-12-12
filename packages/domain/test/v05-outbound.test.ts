// v0.5-C: §20.11 yabancı banka bilgisi + etkinlik yerel saati, §20.8 uyum kuralı → saha ekstrası, haftalık liste yardımcıları.
import { describe, expect, it } from 'vitest';
import {
  addIsoDays, bankingSchemeFor, eventSlotInAgencyTime, eventTimezone, eventToday, fieldExtraCompliance, isValidTimeZone, mondayOfIsoDay,
  supplierAccreditationGaps, supplierBankingCheck, validateAccountNumber, validateBic, validateIban, wallTime, zoneDifferenceLabel, zoneDifferenceMinutes,
} from '../src/index.js';

describe('§20.11 yabancı banka bilgisi', () => {
  it('IBAN: checksum + per-country length; non-IBAN countries refused with a hint', () => {
    expect(validateIban('DE89 3704 0044 0532 0130 00')).toMatchObject({ ok: true, normalized: 'DE89370400440532013000' });
    expect(validateIban('GB82 WEST 1234 5698 7654 32').ok).toBe(true);
    expect(validateIban('AE07 0331 2345 6789 0123 456').ok).toBe(true);
    expect(validateIban('DE89 3704 0044 0532 0130 0')).toMatchObject({ ok: false, reason: 'DE IBAN 22 karakter olmalı' });
    expect(validateIban('US12 3456 7890 1234 5678').reason).toMatch(/IBAN kullanılmıyor/);
    expect(validateIban('TR330006100519786457841326').ok).toBe(true);
  });
  it('BIC / account number formats; scheme by country', () => {
    expect(validateBic('deutdeff')).toEqual({ ok: true, normalized: 'DEUTDEFF' });
    expect(validateBic('DEUTDEFF500').ok).toBe(true);
    expect(validateBic('DEUT-DEFF').ok).toBe(false);
    expect(validateBic('DEUTDEF').ok).toBe(false);
    expect(validateAccountNumber('0001 2345 6789').normalized).toBe('000123456789');
    expect(validateAccountNumber('12').ok).toBe(false);
    expect(bankingSchemeFor('TR')).toBe('iban');
    expect(bankingSchemeFor('DE')).toBe('iban');
    expect(bankingSchemeFor('AE')).toBe('iban');
    expect(bankingSchemeFor('US')).toBe('swift');
    expect(bankingSchemeFor(null)).toBe('iban');
  });
  it('payment readiness: IBAN country needs IBAN (foreign: SWIFT recommended); SWIFT country needs the full set — or any valid IBAN', () => {
    expect(supplierBankingCheck({ country: 'TR' }, validateIban)).toMatchObject({ scheme: 'iban', missing: ['IBAN'], paymentReady: false });
    const de = supplierBankingCheck({ country: 'DE', iban: 'DE89370400440532013000' }, validateIban);
    expect(de).toMatchObject({ paymentReady: true, missing: [] });
    expect(de.warnings).toEqual(['SWIFT/BIC önerilir (yurt dışı havale)', 'Alıcı (hesap sahibi) adı önerilir']);
    const us = supplierBankingCheck({ country: 'US', swiftBic: 'CHASUS33', accountNumber: '123456789', bankName: 'Chase' }, validateIban);
    expect(us).toMatchObject({ scheme: 'swift', missing: ['banka adresi', 'alıcı (hesap sahibi) adı'], paymentReady: false });
    expect(supplierBankingCheck({ country: 'US', iban: 'GB82WEST12345698765432' }, validateIban).paymentReady).toBe(true);
    // accreditation: a US supplier is not asked for an IBAN, but for its SWIFT details
    const gaps = supplierAccreditationGaps({ country: 'US', foreignTaxId: '12-3', swiftBic: 'CHASUS33' });
    expect(gaps).not.toContain('Eksik: IBAN');
    expect(gaps).toContain('Eksik: hesap numarası');
  });
});

describe('§20.11 etkinlik yerel saati', () => {
  it('zone: project → country default → Europe/Istanbul; validation', () => {
    expect(eventTimezone({ eventCountry: 'DE' })).toEqual({ tz: 'Europe/Berlin', source: 'country' });
    expect(eventTimezone({ eventCountry: 'DE', eventTimezone: 'Europe/Paris' })).toEqual({ tz: 'Europe/Paris', source: 'project' });
    expect(eventTimezone({ eventCountry: 'ZZ' })).toEqual({ tz: 'Europe/Istanbul', source: 'fallback' });
    expect(eventTimezone({ eventCountry: 'TR', eventTimezone: 'Mars/Olympus' }).tz).toBe('Europe/Istanbul');
    expect(isValidTimeZone('Asia/Dubai')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('Europe/Berlin; DROP')).toBe(false);
  });
  it('difference and dual clock (DST aware)', () => {
    const winter = new Date('2027-01-15T12:00:00Z');
    const summer = new Date('2027-07-15T12:00:00Z');
    expect(zoneDifferenceMinutes('Asia/Dubai', 'Europe/Istanbul', winter)).toBe(60);
    expect(zoneDifferenceMinutes('Europe/Berlin', 'Europe/Istanbul', winter)).toBe(-120);
    expect(zoneDifferenceMinutes('Europe/Berlin', 'Europe/Istanbul', summer)).toBe(-60);
    expect(zoneDifferenceLabel(-120)).toBe('−2 sa');
    expect(zoneDifferenceLabel(330)).toBe('+5 sa 30 dk');
    expect(zoneDifferenceLabel(0)).toBeNull();
    expect(wallTime(winter, 'Asia/Dubai')).toBe('16:00');
    expect(eventSlotInAgencyTime('2027-03-12', '09:00', 'Asia/Dubai', 'Europe/Istanbul')).toEqual({ day: '2027-03-12', time: '08:00', dayShift: 0 });
    expect(eventSlotInAgencyTime('2027-03-12', '22:00', 'America/New_York', 'Europe/Istanbul')).toEqual({ day: '2027-03-13', time: '06:00', dayShift: 1 });
    expect(eventSlotInAgencyTime('2027-03-12', '01:00', 'Asia/Tokyo', 'Europe/Istanbul')).toEqual({ day: '2027-03-11', time: '19:00', dayShift: -1 });
  });
  it('field panel "today" is the event-local date', () => {
    const at = new Date('2027-03-11T21:30:00Z'); // 00:30 in İstanbul (12th), 16:30 in New York (11th), 01:30 in Dubai (12th)
    expect(eventToday(at, 'Europe/Istanbul')).toBe('2027-03-12');
    expect(eventToday(at, 'America/New_York')).toBe('2027-03-11');
    expect(eventToday(at, 'Asia/Dubai')).toBe('2027-03-12');
  });
});

describe('§20.8 müşteri uyum kuralları → saha ekstrası', () => {
  const rules = [
    { id: 'k', type: 'forbidden_keyword' as const, keyword: 'Alkol', text: 'Alkol yok' },
    { id: 'p', type: 'max_per_person' as const, amount: 200, currency: 'EUR' as const, text: 'Kişi başı 200 EUR' },
    { id: 'n', type: 'note' as const, text: 'Refakatçi yok' },
  ];
  const base = { rules, pax: 100, committedBase: 18_000, toRuleCurrency: (a: number) => a, defaultEnforcement: 'warn' as const };
  it('forbidden keyword (Turkish-insensitive) and per-person limit including the accepted quote; notes do not fire', () => {
    const r = fieldExtraCompliance({ ...base, description: 'ALKOLLÜ içecek', extrasBase: 2_500 });
    expect(r.blocked).toBe(false);
    expect(r.violations.map((v) => v.ruleId)).toEqual(['k', 'p']);
    expect(r.violations[1].message).toMatch(/Kişi başı harcama 205 EUR olur — müşteri limiti 200 EUR/);
    expect(fieldExtraCompliance({ ...base, description: 'Su', extrasBase: 1_000 }).violations).toEqual([]);
  });
  it('block only when the rule (or the agency default) says so; unconvertible currency is skipped', () => {
    const blockRule = [{ ...rules[0], enforcement: 'block' as const }];
    expect(fieldExtraCompliance({ ...base, rules: blockRule, description: 'alkol', extrasBase: 0 }).blocked).toBe(true);
    expect(fieldExtraCompliance({ ...base, rules: [rules[0]], description: 'alkol', extrasBase: 0, defaultEnforcement: 'block' }).blocked).toBe(true);
    expect(fieldExtraCompliance({ ...base, rules: [{ ...rules[0], enforcement: 'warn' as const }], description: 'alkol', extrasBase: 0, defaultEnforcement: 'block' }).blocked).toBe(false);
    expect(fieldExtraCompliance({ ...base, description: 'x', extrasBase: 9e9, toRuleCurrency: () => null }).violations).toEqual([]);
  });
  it('week helpers', () => {
    expect(mondayOfIsoDay('2026-11-20')).toBe('2026-11-16');
    expect(mondayOfIsoDay('2026-11-16')).toBe('2026-11-16');
    expect(mondayOfIsoDay('2026-11-22')).toBe('2026-11-16');
    expect(addIsoDays('2026-11-16', 6)).toBe('2026-11-22');
  });
});
