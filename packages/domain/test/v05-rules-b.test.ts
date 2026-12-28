// PRD v0.5 kurallar B — pure rules: resmi tatiller + arife, prim tabanı, etkinlik sonrası zamanlama, harcama özeti sızıntısı,
// program uyarıları, yurt dışı vergi notu, IATA akışı.
import { describe, expect, it } from 'vitest';
import { CUSTOMER_SPEND_SUMMARY_KEYS, DEFAULT_RULES } from '@mice/shared';
import {
  addBusinessDays, addBusinessMinutes, businessMinutesBetween, isBusinessDay, isHalfDay,
} from '../src/business-time.js';
import { computeReligiousStarts, holidayCalendar, RELIGIOUS_TABLE, turkishPublicHolidays, withTurkishHolidays } from '../src/holidays.js';
import { bonusAmount, bonusBase, bonusBlockers, collectedRatio, validateShares } from '../src/bonus.js';
import {
  addMonthsIso, foreignTaxTreatment, leakedKeys, nextPeriodStart, postEventThanksDue, postEventThanksDueOn, programWarnings, recurringReminder,
  supplierTaxIdRequirement, ticketFlow, validSessionTimes,
} from '../src/event-scope.js';
import { withinBusinessHours } from '../src/team-control.js';

const base = DEFAULT_RULES.businessHours;
const cal = withTurkishHolidays(base, { enabled: true, years: [2025, 2026, 2027] });
const ist = (s: string) => new Date(`${s}:00+03:00`);

describe('resmi tatiller (§20.11, §23-14)', () => {
  it('2026: sabit günler + Ramazan / Kurban Bayramı (Diyanet tablosu) + arife ve 28 Ekim yarım gün', () => {
    const h = turkishPublicHolidays(2026);
    const d = (x: string) => h.find((y) => y.date === x);
    for (const x of ['2026-01-01', '2026-04-23', '2026-05-01', '2026-05-19', '2026-07-15', '2026-08-30', '2026-10-29']) expect(d(x)?.halfDay, x).toBe(false);
    expect(d('2026-10-28')).toMatchObject({ halfDay: true, source: 'fixed' });
    expect(d('2026-03-19')).toMatchObject({ halfDay: true, source: 'table', name: 'Ramazan Bayramı arifesi (öğleden sonra)' });
    expect(['2026-03-20', '2026-03-21', '2026-03-22'].every((x) => d(x) && !d(x)!.halfDay)).toBe(true);
    expect(d('2026-05-26')?.halfDay).toBe(true);
    expect(['2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30'].every((x) => d(x) && !d(x)!.halfDay)).toBe(true);
    expect(d('2026-05-31')).toBeUndefined();
    // 2025: Kurban 1. gün 6 Haziran; 2027: Ramazan 9 Mart
    expect(turkishPublicHolidays(2025).find((x) => x.date === '2025-06-06')?.name).toBe('Kurban Bayramı 1. gün');
    expect(turkishPublicHolidays(2027).find((x) => x.date === '2027-03-08')?.halfDay).toBe(true);
  });

  it('tablo dışındaki yıl Ümmü\'l-Kura ile hesaplanır ve "computed" işaretlenir; tablo yılları hesapla örtüşür', () => {
    for (const [y, t] of Object.entries(RELIGIOUS_TABLE)) expect(computeReligiousStarts(Number(y)), y).toEqual({ ramazan: t.ramazan, kurban: t.kurban });
    const h2029 = turkishPublicHolidays(2029);
    // 2 arife + 3 + 4 = 9, but Kurban arifesi 23.04.2029 falls on a national holiday → merged (full day wins)
    expect(h2029.filter((x) => x.source === 'computed').length).toBe(8);
    expect(h2029.find((x) => x.date === '2029-04-23')).toMatchObject({ halfDay: false, name: expect.stringContaining('Kurban Bayramı arifesi') });
    expect(h2029.find((x) => x.name === 'Ramazan Bayramı 1. gün')?.date).toBe('2029-02-14');
  });

  it('acentanın eklediği gün listede "agency"; resmi tatil kapalıysa yalnız acenta günleri', () => {
    expect(holidayCalendar(2026, ['2026-12-31', '2026-01-01'], true).filter((x) => x.source === 'agency').map((x) => x.date)).toEqual(['2026-12-31']);
    expect(holidayCalendar(2026, ['2026-12-31'], false).map((x) => x.date)).toEqual(['2026-12-31']);
  });

  it('iş zamanı: bayram iş günü değil, arife iş günü ama mesai 13:00\'te biter', () => {
    expect(isBusinessDay(2026, 3, 20, cal)).toBe(false);
    expect(isBusinessDay(2026, 3, 19, cal)).toBe(true);
    expect(isHalfDay('2026-03-19', cal)).toBe(true);
    // arife: 09:00–13:00 = 240 dk
    expect(businessMinutesBetween(ist('2026-03-19T08:00'), ist('2026-03-19T20:00'), cal)).toBe(240);
    expect(businessMinutesBetween(ist('2026-03-19T08:00'), ist('2026-03-19T20:00'), base)).toBe(540);
    // 28 Ekim 2026 Çarşamba 12:00 + 120 iş dakikası → 29 Ekim tatil → 30 Ekim 10:00
    expect(addBusinessMinutes(ist('2026-10-28T12:00'), 120, cal).toISOString()).toBe(ist('2026-10-30T10:00').toISOString());
    // 7 iş günü 27.10.2026 → 06.11.2026 (29 Ekim atlanır)
    expect(addBusinessDays(ist('2026-10-27T10:00'), 7, cal).toISOString().slice(0, 10)).toBe('2026-11-06');
    expect(withinBusinessHours(ist('2026-03-19T14:00'), cal)).toBe(false);
    expect(withinBusinessHours(ist('2026-03-19T12:00'), cal)).toBe(true);
    expect(withinBusinessHours(ist('2026-03-18T14:00'), cal)).toBe(true);
  });

  it('kapalıyken takvim aynen kalır (yalnız acentanın günleri)', () => {
    const off = withTurkishHolidays(base, { enabled: false });
    expect(off.autoHolidays).toBeUndefined();
    expect(isBusinessDay(2026, 10, 29, off)).toBe(true);
  });
});

describe('prim (§20.9)', () => {
  it('taban = gerçekleşen kâr × tahsilat oranı; zarar / tahsilatsız → 0', () => {
    expect(collectedRatio({ invoicedRevenue: 1000, collectedRevenue: 500 })).toBe(0.5);
    expect(collectedRatio({ invoicedRevenue: 0, collectedRevenue: 500 })).toBe(0);
    expect(collectedRatio({ invoicedRevenue: 100, collectedRevenue: 150 })).toBe(1);
    expect(bonusBase({ realizedProfit: 2000, invoicedRevenue: 10000, collectedRevenue: 5000 })).toBe(1000);
    expect(bonusBase({ realizedProfit: -200, invoicedRevenue: 1000, collectedRevenue: 1000 })).toBe(0);
    expect(bonusBase({ realizedProfit: null, invoicedRevenue: 1000, collectedRevenue: 1000 })).toBe(0);
    expect(bonusAmount(1000, { rate: 0.1, minProjectProfit: 0 }, 60)).toBe(60);
    expect(bonusAmount(1000, { rate: 0.1, minProjectProfit: 1500 }, 60)).toBe(0);
  });
  it('paylar: %0–100, tekrar yok, toplam ≤ %100; engeller düz Türkçe', () => {
    expect(validateShares([{ userId: 'a', sharePct: 60 }, { userId: 'b', sharePct: 40 }])).toEqual([]);
    expect(validateShares([{ userId: 'a', sharePct: 70 }, { userId: 'b', sharePct: 40 }])[0]).toContain('%100');
    expect(validateShares([{ userId: 'a', sharePct: 10 }, { userId: 'a', sharePct: 10 }])).toContain('Aynı kişi iki kez girilmiş');
    expect(bonusBlockers({ base: 0, sharesTotal: 0, rule: null, realizedProfit: null, collectedRatio: 0 }))
      .toEqual(['Prim kuralı tanımlı değil', 'Projede pay oranı girilmemiş', 'Henüz gerçekleşen kâr yok', 'Tahsilat yok']);
  });
});

describe('etkinlik sonrası (§20.10)', () => {
  it('teşekkür + anket bitiş + N gün; yalnız kazanılmış / kapanmış, bir kez', () => {
    expect(postEventThanksDueOn('2027-03-14', 1)).toBe('2027-03-15');
    expect(postEventThanksDueOn('2027-03-14', 0)).toBeNull();
    expect(postEventThanksDue({ endDate: '2027-03-14', delayDays: 1, today: '2027-03-14', alreadyCreated: false, outcome: 'won' })).toBe(false);
    expect(postEventThanksDue({ endDate: '2027-03-14', delayDays: 1, today: '2027-03-15', alreadyCreated: false, outcome: 'won' })).toBe(true);
    expect(postEventThanksDue({ endDate: '2027-03-14', delayDays: 1, today: '2027-03-15', alreadyCreated: true, outcome: 'won' })).toBe(false);
    expect(postEventThanksDue({ endDate: '2027-03-14', delayDays: 1, today: '2027-03-15', alreadyCreated: false, outcome: 'lost' })).toBe(false);
  });
  it('tekrar eden etkinlik: sonraki dönem, N ay önce hatırlatma, dönem başına bir kez', () => {
    expect(addMonthsIso('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsIso('2028-03-12', -4)).toBe('2027-11-12');
    expect(nextPeriodStart('2025-03-12', 12, '2027-03-20')).toBe('2028-03-12');
    expect(recurringReminder({ recurring: true, startDate: '2027-03-12', recurrenceMonths: 12, leadMonths: 4, today: '2027-11-12', remindedFor: null }))
      .toEqual({ nextStart: '2028-03-12', dueOn: '2027-11-12', due: true });
    expect(recurringReminder({ recurring: true, startDate: '2027-03-12', recurrenceMonths: 12, leadMonths: 4, today: '2027-11-12', remindedFor: '2028-03-12' })?.due).toBe(false);
    expect(recurringReminder({ recurring: false, startDate: '2027-03-12', recurrenceMonths: 12, leadMonths: 4, today: '2027-11-12', remindedFor: null })).toBeNull();
  });
  it('harcama özeti sızıntı testi: whitelist dışı veya alış / kâr / marj anahtarı yakalanır', () => {
    const ok = { projectCode: 'X', lines: [{ label: 'a', plannedSale: 1, realizedSale: 2 }], extras: [{ label: 'b', amount: 1 }] };
    expect(leakedKeys(ok, CUSTOMER_SPEND_SUMMARY_KEYS)).toEqual([]);
    expect(leakedKeys({ ...ok, costEur: 1 }, CUSTOMER_SPEND_SUMMARY_KEYS)).toEqual(['costEur']);
    expect(leakedKeys({ lines: [{ label: 'a', margin: 0.1 }] }, CUSTOMER_SPEND_SUMMARY_KEYS)).toEqual(['margin']);
    // a forbidden fragment is caught even if someone adds it to the whitelist by mistake
    expect(leakedKeys({ profit: 1 }, [...CUSTOMER_SPEND_SUMMARY_KEYS, 'profit'])).toEqual(['profit']);
  });
});

describe('program ve kapsam (§20.11)', () => {
  const people = [
    { id: 'p1', fullName: 'Ali', role: 'speaker', travelItemId: null, accommodationItemId: null },
    { id: 'p2', fullName: 'Ayşe', role: 'moderator', travelItemId: 'i1', accommodationItemId: null },
  ];
  it('uyarılar: salon çakışması, kişi çakışması, etkinlik dışı gün, lojistiği bağlı olmayan konuşmacı; iptal oturum sayılmaz', () => {
    const s = [
      { id: 's1', day: '2027-03-12', start: '09:00', end: '10:00', room: 'Salon A', personIds: ['p1'] },
      { id: 's2', day: '2027-03-12', start: '09:30', end: '10:30', room: 'salon a ', personIds: ['p1', 'p2'] },
      { id: 's3', day: '2027-03-20', start: '09:00', end: '10:00', room: null, personIds: [] },
      { id: 's4', day: '2027-03-12', start: '09:00', end: '10:00', room: 'Salon A', personIds: ['p1'], status: 'cancelled' },
    ];
    const w = programWarnings(s, people, { startDate: '2027-03-12', endDate: '2027-03-14' });
    expect(w.map((x) => x.code).sort()).toEqual(['PERSON_OVERLAP', 'ROOM_OVERLAP', 'SESSION_OUTSIDE_EVENT', 'SPEAKER_LOGISTICS_MISSING']);
    expect(programWarnings([s[0], { ...s[1], start: '10:00' }], people, { startDate: null, endDate: null }).map((x) => x.code)).toEqual(['SPEAKER_LOGISTICS_MISSING']);
    expect(validSessionTimes('09:00', '09:30')).toBe(true);
    expect(validSessionTimes('10:00', '09:30')).toBe(false);
    expect(validSessionTimes('9:00', '09:30')).toBe(false);
  });
  it('yurt dışı: VKN yerine yabancı vergi no; vergi notu kural tablosundan, doğrulanmamış', () => {
    expect(supplierTaxIdRequirement('TR')).toBe('tr_vkn');
    expect(supplierTaxIdRequirement('de')).toBe('foreign_tax_id');
    const r = DEFAULT_RULES.foreignServiceTaxRules;
    expect(foreignTaxTreatment(r, { supplierCountry: 'TR', eventCountry: 'TR', serviceKind: 'hall' })).toBeNull();
    expect(foreignTaxTreatment(r, { supplierCountry: 'DE', eventCountry: 'DE', serviceKind: 'hall' })).toMatchObject({ key: 'abroad_foreign_supplier', vatTreatment: 'not_applicable', verified: false });
    expect(foreignTaxTreatment(r, { supplierCountry: 'DE', eventCountry: 'TR', serviceKind: 'technical' })).toMatchObject({ key: 'domestic_foreign_supplier', vatTreatment: 'reverse_charge' });
    expect(foreignTaxTreatment(r, { supplierCountry: 'TR', eventCountry: 'GR', serviceKind: 'other' })).toMatchObject({ key: 'abroad_customer_package' });
    expect(r.every((x) => x.note.includes('[Doğrulanmalı — mali müşavir]'))).toBe(true);
  });
  it('IATA: sorulmadı → sor; IATA\'sız → iş ortağı kalemi; IATA\'lı → GDS Faz 3, şimdilik kalem', () => {
    expect(ticketFlow('unknown').mode).toBe('ask');
    expect(ticketFlow('non_iata').mode).toBe('partner_supplier');
    expect(ticketFlow('iata').note).toContain('Faz 3');
  });
});
