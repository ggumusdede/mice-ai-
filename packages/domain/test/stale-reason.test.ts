import { describe, expect, it } from 'vitest';
import { parseStaleReason } from '../src/stale-reason.js';

describe('parseStaleReason — every format the DB staleness triggers write', () => {
  it('propagate_staleness: changed columns', () => {
    expect(parseStaleReason('quote değişti: accepted_option_no, status')).toEqual({ kind: 'changed', entity: 'quote', fields: ['accepted_option_no', 'status'] });
  });
  it('propagate_staleness on INSERT', () => {
    expect(parseStaleReason('guest değişti: yeni kayıt')).toEqual({ kind: 'new', entity: 'guest', fields: [] });
  });
  it('customer trigger (no colon)', () => {
    expect(parseStaleReason('customer değişti')).toEqual({ kind: 'changed', entity: 'customer', fields: [] });
  });
  it('program trigger', () => {
    expect(parseStaleReason('program değişti (oturum)')).toMatchObject({ kind: 'program', part: 'session' });
    expect(parseStaleReason('program değişti (konuşmacı)')).toMatchObject({ kind: 'program', part: 'person' });
  });
  it('supplier option extension', () => {
    expect(parseStaleReason('supplier_offer opsiyonu uzatıldı: 2026-05-01 → 2026-05-08')).toEqual({
      kind: 'option_extended', entity: 'supplier_offer', fields: ['option_until'], from: '2026-05-01', to: '2026-05-08' });
  });
  it('unknown / empty', () => {
    expect(parseStaleReason(null)).toBeNull();
    expect(parseStaleReason('başka bir şey')).toBeNull();
  });
});
