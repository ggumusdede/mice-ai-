// PRD v0.5 §20.3 — cancellation / attrition free text → structured penalty schedule (deterministic heuristic; the Claude
// implementation uses the same output shape via a JSON schema). The result is ALWAYS a proposal: the team verifies it before
// any penalty is calculated from it.
import type { PenaltySchedule, PenaltyTier } from '@mice/shared';
import { fold } from './text.js';

export interface PenaltyTextInput { cancellationTerms?: string | null; attritionTerms?: string | null }

const PCT = /(?:%\s*(\d{1,3}(?:[.,]\d+)?)|(\d{1,3}(?:[.,]\d+)?)\s*%)/;
const FREE = /(ucretsiz|cezasiz|ceza yok|ceza alinmaz|no charge|free of charge|without charge|kesinti yok|bedelsiz)/;
const num = (s: string) => Number(s.replace(',', '.'));
const ASCII: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const asc = (s: string) => fold(s).replace(/[çğıöşüâîû]/g, (c) => ASCII[c] ?? c);

function segments(text: string): string[] {
  return text.split(/[\n;•·|]+|(?<=[.!])\s+|,\s+(?=\d|%|son|last|less|more)/).map((s) => s.trim()).filter(Boolean);
}

/** One tier from a sentence like "15-30 gün kala %50", "30 gün ve öncesi ücretsiz", "son 7 gün %100", "less than 15 days 100%". */
function tierOf(raw: string): PenaltyTier | null {
  const s = asc(raw);
  const pm = s.match(PCT);
  let pct: number | null = pm ? num(pm[1] ?? pm[2]) / 100 : null;
  if (pct == null && FREE.test(s)) pct = 0;
  if (pct == null || pct < 0 || pct > 1) return null;
  const range = s.match(/(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*(?:gun|day)/);
  if (range) return { minDaysBefore: Math.min(Number(range[1]), Number(range[2])), pct };
  const d = s.match(/(\d{1,3})\s*\+?\s*(?:is\s*)?(?:gun|day)/) ?? s.match(/(?:son|last|within|less than|<)\s*(\d{1,3})/);
  if (!d) {
    if (/(etkinlik gunu|no.?show|gelmeme|ayni gun|same day)/.test(s)) return { minDaysBefore: 0, pct };
    return null;
  }
  const n = Number(d[1]);
  if (/(son\s*\d|last\s*\d|within|less than|<\s*\d|\d+\s*(?:gun|day)\w*\s*(?:den|dan)?\s*(?:az|kisa|icinde|kala ve sonra|sonra)|\d+\s*gunden az)/.test(s)) return { minDaysBefore: 0, pct };
  return { minDaysBefore: n, pct };
}

/** Attrition: "%10'a kadar düşüş ücretsiz, aşan kısım %100" → { freePct: 0.1, penaltyPct: 1 }. */
function attritionOf(text: string): PenaltySchedule['attrition'] {
  const s = asc(text);
  const all = [...s.matchAll(new RegExp(PCT.source, 'g'))].map((m) => num(m[1] ?? m[2]) / 100).filter((x) => x >= 0 && x <= 1);
  if (!all.length) return null;
  const freeM = s.match(/(?:%\s*(\d{1,3})|(\d{1,3})\s*%)[^.;\n]{0,40}?(serbest|ucretsiz|cezasiz|kadar|free|allowance|tolerans)/)
    ?? s.match(/(serbest|ucretsiz|tolerans|allowance|free)[^.;\n]{0,20}?(?:%\s*(\d{1,3})|(\d{1,3})\s*%)/);
  let freePct = 0;
  if (freeM) {
    const v = freeM.slice(1).find((x) => x && /^\d/.test(x));
    if (v) freePct = Number(v) / 100;
  }
  const rest = all.filter((x) => Math.abs(x - freePct) > 1e-9);
  const penaltyPct = rest.length ? rest[rest.length - 1] : freeM ? 1 : all[all.length - 1];
  return { freePct, penaltyPct };
}

export function heuristicPenaltySchedule(input: PenaltyTextInput): { schedule: PenaltySchedule | null; confidence: number } {
  const tiers: PenaltyTier[] = [];
  for (const seg of segments(input.cancellationTerms ?? '')) {
    const t = tierOf(seg);
    if (t && !tiers.some((x) => x.minDaysBefore === t.minDaysBefore)) tiers.push(t);
  }
  tiers.sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  const attrition = input.attritionTerms?.trim() ? attritionOf(input.attritionTerms) : null;
  if (!tiers.length && !attrition) return { schedule: null, confidence: 0 };
  // a schedule without a 0-day tier is incomplete (what happens in the last days?) → lower confidence
  let confidence = tiers.length >= 2 ? 0.75 : tiers.length === 1 ? 0.55 : 0.5;
  if (tiers.length && tiers[tiers.length - 1].minDaysBefore !== 0) confidence -= 0.15;
  return { schedule: { cancellation: tiers, attrition, note: null }, confidence: Math.max(0.1, confidence) };
}
