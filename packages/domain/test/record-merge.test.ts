// v0.6 kayıt birleştirme — pure rules: suggestion pairs over live records, field plan (survivor default, empty fields filled,
// sensitive fields never auto-filled), undo availability.
import { describe, expect, it } from 'vitest';
import { MERGE_FIELDS } from '@mice/shared';
import { existingDuplicatePairs, isEmptyValue, mergeUndoAvailable, pairKey, planMerge, repointedTotal, sameValue } from '../src/record-merge.js';

describe('existingDuplicatePairs (Olası mükerrerler)', () => {
  const companies = [
    { id: 'c1', name: 'Moda Sahil Otel A.Ş.', city: 'İstanbul', taxNo: '1234567890' },
    { id: 'c2', name: 'Kalamış Marina Hotel', city: 'İstanbul' },
    { id: 'c3', name: 'MODA SAHİL HOTEL', city: 'istanbul' },
    { id: 'c4', name: 'Başka Firma', taxNo: '1234567890' },
    { id: 'c5', name: 'Moda Sahil Otel', city: 'Ankara', taxNo: '9999999999' },
  ];

  it('finds same-name and same-tax-number pairs once each, exact first, with reasons', () => {
    const pairs = existingDuplicatePairs('company', companies);
    const keys = pairs.map((p) => pairKey(p.aId, p.bId));
    expect(keys).toContain(pairKey('c1', 'c3'));
    expect(keys).toContain(pairKey('c1', 'c4'));
    expect(new Set(keys).size).toBe(keys.length);
    const byTax = pairs.find((p) => pairKey(p.aId, p.bId) === pairKey('c1', 'c4'))!;
    expect(byTax.reasons).toEqual(['tax_no']);
    expect(byTax.confidence).toBe('exact');
    const byName = pairs.find((p) => pairKey(p.aId, p.bId) === pairKey('c1', 'c3'))!;
    expect(byName.reasons).toContain('same_name_city');
    // older record first
    expect(byName.aId).toBe('c1');
    // two different tax numbers are two legal entities — never a pair
    expect(keys).not.toContain(pairKey('c1', 'c5'));
    // exact pairs come first
    const firstProbable = pairs.findIndex((p) => p.confidence === 'probable');
    if (firstProbable >= 0) expect(pairs.slice(firstProbable).every((p) => p.confidence === 'probable')).toBe(true);
  });

  it('skips dismissed pairs ("ayrı kayıtlar") and honours the limit', () => {
    const dismissed = new Set([pairKey('c3', 'c1')]);
    const pairs = existingDuplicatePairs('company', companies, { dismissed });
    expect(pairs.map((p) => pairKey(p.aId, p.bId))).not.toContain(pairKey('c1', 'c3'));
    expect(existingDuplicatePairs('company', companies, { limit: 1 })).toHaveLength(1);
  });

  it('matches encrypted records through blind-index tokens only (no plain e-mail needed)', () => {
    const pairs = existingDuplicatePairs('company', [
      { id: 'a', name: 'Anadolu İlaç A.Ş.', blindKeys: ['e:tok1', 'd:dom'] },
      { id: 'b', name: 'Anadolu Ilac Grup', blindKeys: ['e:tok1'] },
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].reasons).toContain('email');
  });

  it('people: same e-mail token → exact; same name in another organisation → not a pair', () => {
    const pairs = existingDuplicatePairs('person', [
      { id: 'p1', name: 'Ayşe Yılmaz', org: 's1', blindKeys: ['e:x'] },
      { id: 'p2', name: 'Dr. Ayşe YILMAZ', org: 's2', blindKeys: ['e:x'] },
      { id: 'p3', name: 'Ayşe Yılmaz', org: 's3' },
    ]);
    expect(pairs.map((p) => pairKey(p.aId, p.bId))).toEqual([pairKey('p1', 'p2')]);
    expect(pairs[0].confidence).toBe('exact');
  });
});

describe('planMerge', () => {
  const sup = MERGE_FIELDS.supplier;
  const survivor = { name: 'Moda Sahil Otel', city: 'İstanbul', district: null, email: 'info@moda.example.com', phone: '', kinds: ['accommodation'], iban: null, taxNumber: '1234567890' };
  const merged = { name: 'MODA SAHİL HOTEL', city: 'Istanbul', district: 'Kadıköy', email: 'satis@moda.example.com', phone: '+902165550000', kinds: ['hall'], iban: 'TR330006100519786457841326', taxNumber: null };

  it('default: survivor value kept, empty survivor fields filled from the merged record', () => {
    const p = planMerge(sup, survivor, merged, { iban: 'survivor' });
    expect(p.values.name).toBe('Moda Sahil Otel');
    expect(p.values.email).toBe('info@moda.example.com');
    expect(p.values.district).toBe('Kadıköy');
    expect(p.values.phone).toBe('+902165550000');
    expect(p.source.district).toBe('merged');
    expect(p.changed.sort()).toEqual(['district', 'phone']);
    expect(p.missingSensitive).toEqual([]);
  });

  it('sensitive fields (IBAN / tax / invoice) are never auto-filled — a differing value needs an explicit choice', () => {
    const p = planMerge(sup, survivor, merged);
    expect(p.missingSensitive).toEqual(['iban']);
    expect(p.values.iban).toBeNull();
    // the survivor's own tax number stays (the merged record has none → nothing to choose)
    expect(p.values.taxNumber).toBe('1234567890');
    const chosen = planMerge(sup, survivor, merged, { iban: 'merged' });
    expect(chosen.missingSensitive).toEqual([]);
    expect(chosen.values.iban).toBe('TR330006100519786457841326');
    expect(chosen.changed).toContain('iban');
  });

  it('explicit choices: merged value, union for list fields; invalid choices reported', () => {
    const p = planMerge(sup, survivor, merged, { iban: 'survivor', name: 'merged', kinds: 'both', email: 'both', nope: 'merged' });
    expect(p.values.name).toBe('MODA SAHİL HOTEL');
    expect(p.values.kinds).toEqual(['accommodation', 'hall']);
    expect(p.invalidChoices.sort()).toEqual(['email', 'nope']);
  });

  it('customer: tax office / billing address are sensitive; contacts list fills an empty survivor list', () => {
    const p = planMerge(MERGE_FIELDS.customer, { name: 'A', contacts: [], billingAddress: 'X Cad.' }, { name: 'A2', contacts: [{ name: 'Selin' }], billingAddress: 'Y Sok.' });
    expect(p.values.contacts).toEqual([{ name: 'Selin' }]);
    expect(p.missingSensitive).toEqual(['billingAddress']);
  });

  it('helpers', () => {
    expect(isEmptyValue('  ')).toBe(true);
    expect(isEmptyValue([])).toBe(true);
    expect(isEmptyValue(0)).toBe(false);
    expect(sameValue(' a ', 'a')).toBe(true);
    expect(sameValue(null, '')).toBe(true);
  });
});

describe('undo availability', () => {
  it('only when nothing was repointed and not undone yet', () => {
    expect(mergeUndoAvailable({ repointedTotal: 0, undoneAt: null })).toEqual({ available: true, reason: null });
    expect(mergeUndoAvailable({ repointedTotal: 2, undoneAt: null })).toEqual({ available: false, reason: 'repointed' });
    expect(mergeUndoAvailable({ repointedTotal: 0, undoneAt: '2026-12-10T10:00:00Z' }).reason).toBe('undone');
    expect(mergeUndoAvailable({ repointedTotal: 0, undoneAt: null, survivorMerged: true }).reason).toBe('survivor_merged');
    expect(repointedTotal({ projects: 2, contacts: 1 })).toBe(3);
    expect(repointedTotal(null)).toBe(0);
  });
});
