// PRD v0.5 §20.9 prim: base = COLLECTED realized profit. Pure functions (the API reads realized FX + collections and the
// admin's rule / shares). Visibility (admin + read-only accountant only) is enforced by the API and a DB policy, not here.

export interface BonusBaseInput {
  /** realized profit at actual rates, project base currency (null = no movement yet) */
  realizedProfit: number | null;
  /** customer invoices (base currency, not cancelled) */
  invoicedRevenue: number;
  /** of which collected (paid / matched) */
  collectedRevenue: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** collected ÷ invoiced, clamped to 0..1 (nothing invoiced → 0). */
export function collectedRatio(i: Pick<BonusBaseInput, 'invoicedRevenue' | 'collectedRevenue'>): number {
  if (!(i.invoicedRevenue > 0)) return 0;
  return Math.max(0, Math.min(1, i.collectedRevenue / i.invoicedRevenue));
}

/** Bonus base: realized profit × collected ratio; a loss or nothing collected → 0 (a bonus is never negative). */
export function bonusBase(i: BonusBaseInput): number {
  if (i.realizedProfit == null || !(i.realizedProfit > 0)) return 0;
  return r2(i.realizedProfit * collectedRatio(i));
}

export interface BonusShareInput { userId: string; sharePct: number }

/** Validates a project's share table: each 0..100, no duplicates, total ≤ 100. Returns error messages (empty = ok). */
export function validateShares(shares: BonusShareInput[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const s of shares) {
    if (!(s.sharePct >= 0 && s.sharePct <= 100)) errs.push(`Pay %0–100 arasında olmalı (${s.sharePct})`);
    if (seen.has(s.userId)) errs.push('Aynı kişi iki kez girilmiş');
    seen.add(s.userId);
  }
  const total = shares.reduce((a, s) => a + (Number.isFinite(s.sharePct) ? s.sharePct : 0), 0);
  if (total > 100 + 1e-9) errs.push(`Payların toplamı %100'ü geçemez (%${r2(total)})`);
  return errs;
}

/** Entitlement of one person: base × rule rate × share %. Below the rule's minimum project profit → 0. */
export function bonusAmount(base: number, rule: { rate: number; minProjectProfit: number }, sharePct: number): number {
  if (!(base > 0) || base < rule.minProjectProfit) return 0;
  return r2(base * rule.rate * (sharePct / 100));
}

/** Why a project's bonus cannot be approved yet (plain Turkish, shown on the card). */
export function bonusBlockers(i: { base: number; sharesTotal: number; rule: { minProjectProfit: number } | null; realizedProfit: number | null; collectedRatio: number }): string[] {
  const out: string[] = [];
  if (!i.rule) out.push('Prim kuralı tanımlı değil');
  if (!(i.sharesTotal > 0)) out.push('Projede pay oranı girilmemiş');
  if (i.realizedProfit == null) out.push('Henüz gerçekleşen kâr yok');
  else if (!(i.realizedProfit > 0)) out.push('Gerçekleşen kâr yok veya zarar');
  if (!(i.collectedRatio > 0)) out.push('Tahsilat yok');
  if (i.rule && i.base > 0 && i.base < i.rule.minProjectProfit) out.push('Tahsil edilmiş kâr kuralın alt sınırının altında');
  return out;
}
