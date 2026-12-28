import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DECISION_TITLE_KEYS_EN, decisionActionLabel, decisionSummary, projectAlertEn, staleInfoFromParams } from '../serverText';
import { setLang } from '../lang';
import { staleInfoText, staleReason } from '../../lib/format';

const apiSrc = path.resolve(__dirname, '../../../../api/src');
function walk(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
}

describe('server-built decision titles (titleKey + titleParams)', () => {
  it('every titleKey the API sends has an English template', () => {
    const keys = new Set<string>();
    for (const f of walk(apiSrc)) {
      const s = fs.readFileSync(f, 'utf8');
      for (const m of s.matchAll(/titleKey: '([a-z_.]+)'/g)) keys.add(m[1]!);
    }
    for (const t of ['spend_summary', 'post_event_thanks', 'recurring_event']) keys.add(`post.${t}`); // outboundCard: `post.${templateKey}`
    expect(keys.size).toBeGreaterThan(30);
    expect([...keys].filter((k) => !DECISION_TITLE_KEYS_EN.includes(k))).toEqual([]);
  });

  it('renders English by key, keeps the Turkish summary in Turkish', () => {
    const d = { summary: 'PRJ-1: Moda sözleşmesi temiz — imzaya onay', titleKey: 'contract.approve', titleParams: { code: 'PRJ-1', supplier: 'Moda' } };
    setLang('tr');
    expect(decisionSummary(d)).toBe(d.summary);
    setLang('en');
    expect(decisionSummary(d)).toBe('PRJ-1: Moda contract is clean — approve for signing');
    expect(decisionSummary({ summary: 'Serbest metin' })).toBe('Serbest metin');
    expect(decisionSummary({ summary: 'x', titleKey: 'unknown.key' })).toBe('x');
    expect(decisionActionLabel('Face ID ile onayla')).toBe('Approve with Face ID');
    expect(decisionActionLabel('12 odayı release et')).toBe('Release 12 rooms');
    expect(projectAlertEn({ code: 'OPTION_EXPIRING', message: 'x', params: { item: 'Otel', date: '2026-05-01' } })).toBe('Otel: supplier option 2026-05-01');
    setLang('tr');
  });
});

describe('staleness reason in both languages', () => {
  it('translates every trigger format', () => {
    setLang('en');
    expect(staleReason('quote değişti: accepted_option_no, status')).toBe('Customer quote changed (accepted option, status)');
    expect(staleReason('guest değişti: yeni kayıt')).toBe('Guest list changed (new record)');
    expect(staleReason('customer değişti')).toBe('Customer changed');
    expect(staleReason('program değişti (konuşmacı)')).toBe('Programme changed (speaker)');
    expect(staleReason('supplier_offer opsiyonu uzatıldı: 2026-05-01 → 2026-05-08')).toBe('Supplier offer: option extended (2026-05-01 → 2026-05-08)');
    expect(staleReason('project değişti: document_language, venue_name')).toBe('Project changed (document language, venue)');
    expect(staleInfoText(staleInfoFromParams({ staleKind: 'changed', entity: 'contract', fields: 'supplier_id,fields' })!)).toBe('Contract changed (supplier, contract fields)');
    setLang('tr');
    expect(staleReason('quote değişti: accepted_option_no, status')).toBe('Müşteri teklifi değişti (kabul edilen seçenek, durum)');
    expect(staleReason('program değişti (oturum)')).toBe('Program değişti (oturum)');
  });
});
