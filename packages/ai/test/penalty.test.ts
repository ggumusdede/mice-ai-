// PRD v0.5 §20.3 — free-text cancellation / attrition → structured schedule proposal (mock heuristic)
import { describe, expect, it } from 'vitest';
import { MockAiService, heuristicPenaltySchedule } from '../src/index.js';

describe('heuristicPenaltySchedule', () => {
  it('reads Turkish tiers and attrition', () => {
    const r = heuristicPenaltySchedule({
      cancellationTerms: 'Etkinliğe 30 gün ve öncesi iptallerde ücretsiz; 15-30 gün kala %50; 15 günden az kala %100 ceza uygulanır.',
      attritionTerms: "%10'a kadar oda düşüşü ücretsiz, aşan kısım için %100 ücret alınır.",
    });
    expect(r.schedule!.cancellation).toEqual([{ minDaysBefore: 30, pct: 0 }, { minDaysBefore: 15, pct: 0.5 }, { minDaysBefore: 0, pct: 1 }]);
    expect(r.schedule!.attrition).toEqual({ freePct: 0.1, penaltyPct: 1 });
    expect(r.confidence).toBeGreaterThan(0.6);
  });
  it('reads English and returns null for empty text', () => {
    const r = heuristicPenaltySchedule({ cancellationTerms: '60+ days: no charge. 30-59 days: 25%. Last 29 days 100%.' });
    expect(r.schedule!.cancellation).toEqual([{ minDaysBefore: 60, pct: 0 }, { minDaysBefore: 30, pct: 0.25 }, { minDaysBefore: 0, pct: 1 }]);
    expect(heuristicPenaltySchedule({ cancellationTerms: 'Detaylar sözleşmede.' }).schedule).toBeNull();
  });
  it('is exposed on the mock AiService as a document reading', async () => {
    const r = await new MockAiService().extractPenaltySchedule({ cancellationTerms: '30 gün öncesine kadar ücretsiz, sonrası %100' });
    expect(r.action).toBe('document_reading');
    expect(r.data!.cancellation[0]).toEqual({ minDaysBefore: 30, pct: 0 });
  });
});
